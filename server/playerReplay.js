import { ApiError, requireValue } from './errors.js';
import { assertBattleReplayCompatible, BATTLE_LIMITS } from './battleMetadata.js';
import { canonical } from './security.js';
import { PLAYER_REPLAY, SYNTHETIC_OWNER, version, validVersion, exact, integer, identifier, invalid,
  encode, readBounded, limit, safeTree } from './playerReplayProtocol.js';
import { assertAccount, assertSession, assertPrepared, SESSION_DELTA_KEYS } from './playerReplaySchema.js';
import { validRewardBoost } from '../scr/shared/rewardedBattleEffects.js';

const inputKeys = ['protocol', 'rulesetVersion', 'mathVersion', 'kernelHash', 'kernelSnapshotVersion', 'requestId',
  'action', 'playerId', 'battleId', 'playerRevision', 'priorRevision', 'ownershipEpoch', 'intentHash', 'now', 'account'];
const responseKeys = ['protocol', 'rulesetVersion', 'mathVersion', 'kernelHash', 'kernelSnapshotVersion', 'requestId',
  'action', 'playerId', 'battleId', 'playerRevision', 'priorRevision', 'ownershipEpoch', 'inputDigest'];
const failures = Object.freeze({
  GAME_RULE_REJECTED: [409, 'สถานะบัญชีไม่อนุญาตให้เริ่มหรือจบรอบนี้ กรุณาตรวจสถานะล่าสุด'],
  BATTLE_TOO_FAST: [429, 'ช่วงการต่อสู้เร็วกว่าเวลาจริง กรุณารอแล้วส่งรายการเดิม'],
  BATTLE_RULESET_CHANGED: [409, 'กติกาการต่อสู้เปลี่ยนแล้ว กรุณาถอนกำลังเพื่อเก็บผลที่ยืนยันแล้ว'],
  BATTLE_CHECKPOINT_CONFLICT: [409, 'ลำดับช่วงต่อสู้เปลี่ยนแล้ว กรุณากู้คืนสถานะล่าสุด'],
  STALE_BATTLE_CHECKPOINT: [409, 'ข้อมูลรอบการต่อสู้เปลี่ยนแล้ว กรุณากู้คืน'],
  BATTLE_EXPIRED: [409, 'การเชื่อมต่อรอบนี้หมดอายุ ข้อมูลบัญชียังอยู่'],
  BATTLE_STATE_LIMIT: [409, 'ข้อมูลรอบนี้เกินขีดจำกัด กรุณาถอนกำลัง'],
  BATTLE_SNAPSHOT_TOO_LARGE: [413, 'ข้อมูลตั้งต้นของรอบเกินขีดจำกัด'],
  INVALID_BATTLE_OPTIONS: [400, 'ข้อมูลเริ่มเวฟไม่ถูกต้อง'],
  INVALID_BATTLE_CHECKPOINT: [400, 'ข้อมูลช่วงคำสั่งการต่อสู้ไม่ถูกต้อง'],
  INVALID_BATTLE_TICK: [400, 'คำสั่งอยู่นอกช่วงการต่อสู้'],
  INVALID_BATTLE_COMMAND: [400, 'ไม่รู้จักคำสั่งการต่อสู้'],
  INVALID_BATTLE_TARGET: [400, 'เป้าหมายต่อสู้ไม่ถูกต้อง'],
  INVALID_BATTLE_SPEED: [400, 'ความเร็วการต่อสู้ไม่ถูกต้อง'],
  BATTLE_SPEED_NOT_UNLOCKED: [400, 'ยังไม่ได้ปลดล็อกความเร็วนี้'],
  UNORDERED_BATTLE_COMMANDS: [400, 'ลำดับคำสั่งการต่อสู้ไม่ถูกต้อง'],
});

export function responseBinding(input, inputDigest) {
  return { ...version(), requestId: input.requestId, action: input.action, playerId: input.playerId,
    battleId: input.battleId, playerRevision: input.playerRevision, priorRevision: input.priorRevision,
    ownershipEpoch: input.ownershipEpoch, inputDigest };
}
function validateCheckpoint(command, session) {
  invalid(exact(command, ['battleId', 'rulesetVersion', 'ownershipEpoch', 'sequence', 'fromTick', 'toTick', 'commands'])
    && command.battleId === session.battleId && command.rulesetVersion === session.rulesetVersion
    && command.ownershipEpoch === session.ownershipEpoch && integer(command.sequence, 1)
    && command.sequence === session.checkpoint.sequence + 1 && command.fromTick === session.checkpoint.tick
    && integer(command.toTick, command.fromTick + 1, command.fromTick + BATTLE_LIMITS.ticksPerCheckpoint)
    && Array.isArray(command.commands) && command.commands.length <= BATTLE_LIMITS.commandsPerCheckpoint);
  limit(command, BATTLE_LIMITS.checkpointBytes);
  let lastTick = command.fromTick;
  for (const value of command.commands) {
    invalid(integer(value?.tick, command.fromTick + 1, command.toTick) && value.tick >= lastTick); lastTick = value.tick;
    if (value.kind === 'focus') invalid(exact(value, ['tick', 'kind', 'group', 'ordinal']) && integer(value.group, 0, 127) && integer(value.ordinal, 0, 4095));
    else if (['clear_focus', 'retreat'].includes(value.kind)) invalid(exact(value, ['tick', 'kind']));
    else if (value.kind === 'target') invalid(exact(value, ['tick', 'kind', 'slot', 'mode', 'priority']) && integer(value.slot, 0, 9)
      && ['nearest', 'maxHpLow', 'maxHpHigh', 'bossFirst', 'hpPercentLow'].includes(value.mode) && ['air', 'ground'].includes(value.priority));
    else if (value.kind === 'speed') invalid(exact(value, ['tick', 'kind', 'speed'])
      && (value.speed === 1 || (value.speed === 2 && session.snapshot.prestigeLevel >= 1)
        || (value.speed === 3 && session.mode === 'practice' && validRewardBoost(session.snapshot.rewardBoost)
          && session.snapshot.rewardBoost.offerId === 'speed_x3_5m' && session.summary.rewardBoostRemainingUnits > 0)));
    else invalid(false);
  }
}
export function assertInput(input) {
  invalid(exact(input, [...inputKeys, ...(input.action === 'start' ? ['options'] : ['session', 'checkpoint'])],
    input.action === 'start' ? ['rewardBoost'] : [])
    && validVersion(input) && ['start', 'checkpoint'].includes(input.action) && identifier(input.requestId)
    && identifier(input.playerId) && identifier(input.battleId) && integer(input.playerRevision)
    && integer(input.ownershipEpoch, 1) && integer(input.now) && /^[A-Za-z0-9_-]{43}$/.test(input.intentHash));
  assertAccount(input.account, input.playerId);
  if (input.action === 'start') {
    invalid(input.priorRevision === null && input.ownershipEpoch === 1 && exact(input.options, [], ['practice', 'practiceStage', 'generation'])
      && (input.options.practice === undefined || typeof input.options.practice === 'boolean')
      && (input.options.practiceStage === undefined || integer(input.options.practiceStage, 1))
      && (input.options.generation === undefined || integer(input.options.generation)));
    invalid(input.rewardBoost === undefined || (input.options.practice === true && input.account.challenge === null
      && validRewardBoost(input.rewardBoost)));
  } else {
    assertSession(input.session, input);
    invalid(input.priorRevision === input.session.revision && input.ownershipEpoch === input.session.ownershipEpoch
      && input.session.status === 'active' && input.now < input.session.expiresAt);
    validateCheckpoint(input.checkpoint, input.session);
  }
  return input;
}
export async function createReplayInput(action, body, record, previous, auth, now, intentHash, rewardBoost = null) {
  if (previous) {
    requireValue(previous.playerId === auth.player_id, 'BATTLE_NOT_FOUND', 'ไม่พบการต่อสู้นี้', 404);
    requireValue(previous.ownerSessionId === auth.tokenHash, 'BATTLE_OTHER_DEVICE', 'การต่อสู้นี้อยู่ในอุปกรณ์อื่น กรุณากู้คืนก่อน', 409);
    assertBattleReplayCompatible(previous);
    requireValue(now < previous.expiresAt, 'BATTLE_EXPIRED', 'การเชื่อมต่อรอบนี้หมดอายุ ข้อมูลบัญชียังอยู่', 409);
  }
  const input = { ...version(), requestId: crypto.randomUUID(), action, playerId: auth.player_id,
    battleId: previous?.battleId || crypto.randomUUID(), playerRevision: record.revision, priorRevision: previous?.revision ?? null,
    ownershipEpoch: previous?.ownershipEpoch ?? 1, intentHash, now, account: record.state };
  if (previous) {
    // Release authorization belongs to the front. It is persisted for reward
    // and ranking policy, never sent to the helper as a grant or echoed proof.
    const { ownerSessionId, releaseScope, ...ownerless } = previous;
    input.session = ownerless; input.checkpoint = body.checkpoint;
    requireValue(input.checkpoint.rulesetVersion === previous.rulesetVersion && input.checkpoint.ownershipEpoch === previous.ownershipEpoch,
      'STALE_BATTLE_CHECKPOINT', 'ข้อมูลรอบการต่อสู้เปลี่ยนแล้ว กรุณากู้คืน', 409);
    requireValue(input.checkpoint.sequence === previous.checkpoint.sequence + 1 && input.checkpoint.fromTick === previous.checkpoint.tick,
      'BATTLE_CHECKPOINT_CONFLICT', 'ลำดับช่วงต่อสู้เปลี่ยนแล้ว กรุณากู้คืนสถานะล่าสุด', 409);
    try { validateCheckpoint(input.checkpoint, input.session); }
    catch { throw new ApiError('INVALID_BATTLE_CHECKPOINT', 'ข้อมูลช่วงคำสั่งการต่อสู้ไม่ถูกต้อง', 400); }
  } else {
    input.options = body.options === undefined ? {} : body.options;
    requireValue(exact(input.options, [], ['practice', 'practiceStage', 'generation'])
      && (input.options.practice === undefined || typeof input.options.practice === 'boolean')
      && (input.options.practiceStage === undefined || integer(input.options.practiceStage, 1))
      && (input.options.generation === undefined || integer(input.options.generation)),
    'INVALID_BATTLE_OPTIONS', 'ข้อมูลเริ่มเวฟไม่ถูกต้อง', 400);
    // The caller selected this from the authenticated server reward ledger.
    // Browser options never carry a grant, receipt, clock or combat modifier.
    if (rewardBoost != null) input.rewardBoost = structuredClone(rewardBoost);
  }
  // This is a private server-to-server document, never a browser request.
  assertInput(input); const encoded = await encode(input);
  return { input, ...encoded };
}
export function compactPrepared(prepared, input) {
  invalid(prepared.duplicate !== true);
  const { ownerSessionId, ...session } = prepared.session;
  const { state, ...result } = prepared.result || {};
  return {
    ...(input.action === 'start' ? { session } : { delta: Object.fromEntries([...SESSION_DELTA_KEYS, 'closedAt']
      .filter(key => Object.hasOwn(session, key)).map(key => [key, session[key]])) }),
    nextState: prepared.nextState, result: input.action === 'start' ? { kind: 'start' } : prepared.result ? result : null,
    duplicate: false,
  };
}
export async function expandProposal(proposal, input) {
  invalid(exact(proposal, [input.action === 'start' ? 'session' : 'delta', 'nextState', 'result', 'duplicate']) && proposal.duplicate === false);
  let session = proposal.session;
  if (input.action === 'checkpoint') {
    invalid(exact(proposal.delta, SESSION_DELTA_KEYS, ['closedAt']));
    session = { ...input.session, ...proposal.delta };
  }
  const prepared = { session, nextState: proposal.nextState, result: proposal.result, duplicate: false };
  await assertPrepared(prepared, input);
  return prepared;
}
export function safeReplayFailure(error) {
  return Object.hasOwn(failures, error?.code) ? error.code : 'PLAYER_REPLAY_UNAVAILABLE';
}
function throwReplayFailure(code) {
  const [status, message] = failures[code] || [503, 'ตัวตรวจการต่อสู้ไม่พร้อม กรุณาลองรายการเดิมภายหลังหรือถอนกำลัง'];
  throw new ApiError(Object.hasOwn(failures, code) ? code : 'PLAYER_REPLAY_UNAVAILABLE', message, status);
}

/** One private call, bounded through response streaming and validation. No
 * fallback to expensive replay and no automatic retry after any failure. */
export async function callPlayerReplay(namespace, document, { deadlineMs = PLAYER_REPLAY.deadlineMs } = {}) {
  invalid(namespace && typeof namespace.idFromName === 'function' && typeof namespace.get === 'function', 'PLAYER_REPLAY_UNAVAILABLE');
  const { input, bytes, digest: inputDigest } = document;
  const controller = new AbortController(), started = performance.now();
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => {
    controller.abort(); reject(new ApiError('PLAYER_REPLAY_TIMEOUT', 'ตัวตรวจการต่อสู้ใช้เวลานาน ยังไม่บันทึกรายการนี้ กรุณาลองรายการเดิม', 503));
  }, Math.min(PLAYER_REPLAY.deadlineMs, deadlineMs)); });
  try {
    return await Promise.race([timeout, (async () => {
      const stub = namespace.get(namespace.idFromName('player:' + input.playerId));
      const response = await stub.fetch(new Request('https://player-replay.internal/replay', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: bytes,
        redirect: 'manual', signal: controller.signal,
      }));
      invalid(response && [200, 409, 422, 503].includes(response.status));
      const { value } = await readBounded(response, { signal: controller.signal });
      invalid(exact(value, [...responseKeys, response.status === 200 ? 'proposal' : 'error']));
      const expected = responseBinding(input, inputDigest);
      invalid(Object.keys(expected).every(key => value[key] === expected[key]));
      if (response.status !== 200) { invalid(exact(value.error, ['code']) && typeof value.error.code === 'string'); throwReplayFailure(value.error.code); }
      const prepared = await expandProposal(value.proposal, input);
      invalid(!controller.signal.aborted && performance.now() - started < Math.min(PLAYER_REPLAY.deadlineMs, deadlineMs), 'PLAYER_REPLAY_TIMEOUT');
      if (input.action === 'start') prepared.result = { wave: prepared.session.snapshot.wave,
        encounterId: prepared.session.snapshot.encounterId, enemies: prepared.session.snapshot.enemies,
        challengeSession: prepared.session.snapshot.challengeSession };
      return prepared;
    })()]);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError('PLAYER_REPLAY_UNAVAILABLE', 'ตัวตรวจการต่อสู้ไม่พร้อม กรุณาลองรายการเดิมภายหลังหรือถอนกำลัง', 503);
  } finally { clearTimeout(timer); controller.abort(); }
}
