import { BattleRepository } from './battleRepository.js';
import { battleAvailability, prepareVerifiedBattle, advanceVerifiedBattle, verifiedBattleView, assertBattleReplayCompatible } from './battle.js';
import { createGameService } from '../scr/systems/gameService.js';
import { CHALLENGES } from '../scr/data/challenges.js';
import { onlyKeys, canonical, sha256 } from './security.js';
import { json, ApiError, requireValue } from './errors.js';
import { enforcePolicy } from './config.js';
import { publicClientState } from './statePrivacy.js';

const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(value);
function clientState(playerId, record, now) {
  const service = createGameService({ initialState: record.state, playerId, authoritative: true, now: () => now });
  return { playerId, revision: record.revision, state: publicClientState(service.clientState()), serverTime: now };
}
function stripState(result) { if (!result) return null; const { state, ...value } = result; return value; }
async function response(repository, auth, receipt, hash, now, replayed, includeKernel) {
  requireValue(receipt.intent_hash === hash, 'IDEMPOTENCY_CONFLICT', 'รหัสรายการนี้ใช้กับคำสั่งอื่นแล้ว', 409);
  const saved = JSON.parse(receipt.result_json);
  const state = clientState(auth.player_id, await repository.state(auth.player_id), now);
  const battle = saved.battleId ? await repository.battle(auth.player_id, saved.battleId) : null;
  return { ...state, transactionId: receipt.id, transactionRevision: receipt.result_revision, replayed,
    ...(battle ? { battle: verifiedBattleView(battle, { includeKernel }) } : {}),
    result: saved.result ? { ...saved.result, state: state.state } : null };
}
function mutationBody(action, body) {
  const common = ['expectedRevision', 'idempotencyKey'];
  const fields = {
    start: ['options'], checkpoint: ['checkpoint'], resume: ['battleId'], abandon: ['battleId'],
    'challenge-start': ['challengeId'], 'challenge-exit': [],
  };
  requireValue(Object.hasOwn(fields, action), 'UNKNOWN_BATTLE_ACTION', 'ไม่พบคำสั่งต่อสู้', 404);
  onlyKeys(body, [...common, ...fields[action]]);
  requireValue(Number.isSafeInteger(body.expectedRevision) && body.expectedRevision >= 0, 'REVISION_REQUIRED', 'ต้องระบุเวอร์ชันบัญชี');
  requireValue(typeof body.idempotencyKey === 'string' && /^[A-Za-z0-9_-]{16,96}$/.test(body.idempotencyKey), 'IDEMPOTENCY_REQUIRED', 'รหัสรายการไม่ถูกต้อง');
  if (['resume', 'abandon'].includes(action)) requireValue(id(body.battleId), 'INVALID_BATTLE_ID', 'รหัสการต่อสู้ไม่ถูกต้อง');
  if (action === 'checkpoint') requireValue(body.checkpoint && typeof body.checkpoint === 'object' && !Array.isArray(body.checkpoint) && id(body.checkpoint.battleId), 'INVALID_BATTLE_CHECKPOINT', 'ข้อมูลช่วงการต่อสู้ไม่ถูกต้อง');
  if (action === 'challenge-start') requireValue(typeof body.challengeId === 'string' && Object.hasOwn(CHALLENGES, body.challengeId), 'INVALID_CHALLENGE', 'ไม่พบภารกิจ');
}

/** Internal transaction coordinator. Public requests must pass battleRoute's
 * availability/auth/CSRF/policy guards. Tests exercise this against real local
 * D1 with server-created accounts; no testing bypass is exposed in the Worker. */
export async function executeBattleAction(action, body, { repository: base, auth, now, config = {}, settings = {} }) {
  mutationBody(action, body);
  const repository = new BattleRepository(base);
  const hash = await sha256(canonical({ action, ...body }));
  const prior = await repository.receipt(auth.player_id, body.idempotencyKey);
  if (prior) return response(repository, auth, prior, hash, now, true, action === 'start' || action === 'resume');
  enforcePolicy(config, settings, ['resume', 'abandon'].includes(action) ? 'recover' : 'battle');
  const record = await repository.state(auth.player_id);
  if (record.revision !== body.expectedRevision) {
    const raced = await repository.receipt(auth.player_id, body.idempotencyKey);
    if (raced) return response(repository, auth, raced, hash, now, true, action === 'start' || action === 'resume');
    throw new ApiError('REVISION_CONFLICT', 'บัญชีเปลี่ยนจากอีกหน้าจอ กรุณากู้คืนรอบล่าสุด', 409);
  }
  if (action.startsWith('challenge-')) {
    const service = createGameService({ initialState: record.state, playerId: auth.player_id, authoritative: true, now: () => now });
    let result;
    try { result = action === 'challenge-start' ? await service.api.startChallenge(body.challengeId) : await service.api.exitChallenge(); }
    catch (error) { throw new ApiError('GAME_RULE_REJECTED', error.message, 409); }
    const committed = await base.commit({ auth, expectedRevision: record.revision, key: body.idempotencyKey, intentHash: hash,
      command: 'battle:' + action, result: { result: stripState(result) }, nextState: service.exportState(), beforeState: record.state, now });
    return response(repository, auth, committed.receipt, hash, now, committed.replayed, false);
  }
  if (!['resume', 'abandon'].includes(action)) await repository.budget(auth, now);
  const previous = action === 'start' ? null : await repository.battle(auth.player_id, body.battleId || body.checkpoint?.battleId);
  if (action !== 'start') {
    requireValue(previous, 'BATTLE_NOT_FOUND', 'ไม่พบการต่อสู้นี้', 404);
    requireValue(previous.status === 'active', 'BATTLE_CLOSED', 'รอบนี้สิ้นสุดแล้ว', 409);
    requireValue(previous.playerRevision === record.revision, 'BATTLE_ACCOUNT_CONFLICT', 'สถานะบัญชีไม่ตรงกับรอบที่บันทึก กรุณาติดต่อผู้ดูแล', 409);
  } else requireValue(!(await repository.active(auth.player_id)), 'BATTLE_ACTIVE', 'มีรอบที่ยังไม่จบ กรุณากู้คืนรอบเดิม', 409);
  let prepared;
  const context = { playerId: auth.player_id, ownerSessionId: auth.tokenHash, playerRevision: record.revision, now };
  if (action === 'start') prepared = await prepareVerifiedBattle({ ...context, account: record.state, options: body.options });
  else if (action === 'checkpoint') prepared = await advanceVerifiedBattle(previous, body.checkpoint, { ...context, account: record.state });
  else if (action === 'resume') {
    assertBattleReplayCompatible(previous);
    requireValue(now < previous.expiresAt, 'BATTLE_EXPIRED', 'รอบนี้หมดอายุ กรุณาถอนกำลังเพื่อเก็บผลที่ยืนยันแล้ว', 409);
    prepared = { session: { ...previous, ownerSessionId: auth.tokenHash, ownershipEpoch: previous.ownershipEpoch + 1,
      revision: previous.revision + 1, updatedAt: now }, nextState: record.state, result: null };
  } else {
    // Explicit recovery discards unacknowledged predictions; it never accepts
    // a client loss, kill count, tower HP or reward. Earlier verified kills stay.
    const service = createGameService({ initialState: record.state, playerId: auth.player_id, authoritative: true, now: () => now });
    const result = await service.api.failWave(previous.snapshot.encounterId);
    prepared = { session: { ...previous, ownerSessionId: auth.tokenHash, ownershipEpoch: previous.ownershipEpoch + 1,
      revision: previous.revision + 1, status: 'completed', closedAt: now, updatedAt: now,
      summary: { ...previous.summary, outcome: 'retreated' } }, nextState: service.exportState(), result };
  }
  const rankings = [];
  requireValue(!prepared.duplicate, 'BATTLE_CHECKPOINT_ALREADY_APPLIED', 'ช่วงนี้ยืนยันแล้ว กรุณากู้คืนรายการเดิม', 409);
  if (prepared.result && prepared.session.summary.outcome === 'clear' && prepared.session.mode === 'campaign')
    rankings.push({ category: 'campaign', score: prepared.result.completedWave });
  if (prepared.result?.challengeCleared?.success) {
    const clear = prepared.result.challengeCleared;
    rankings.push({ category: 'challenge:' + clear.id + ':' + clear.level, score: clear.score,
      details: { challengeLevel: clear.level, elapsedSeconds: clear.elapsedSeconds } });
  }
  const savedResult = { battleId: prepared.session.battleId, result: stripState(prepared.result) };
  const committed = await repository.commitBattle({ auth, expectedRevision: record.revision, key: body.idempotencyKey,
    intentHash: hash, command: 'battle:' + action, session: prepared.session, previous, nextState: prepared.nextState,
    beforeState: record.state, result: savedResult, now, rankings });
  return response(repository, auth, committed.receipt, hash, now, committed.replayed, action === 'start' || action === 'resume');
}

export async function battleRoute(request, pathname, body, context) {
  if (!pathname.startsWith('/api/battles/') && pathname !== '/api/leaderboard') return null;
  const { repository, auth, config, settings, now } = context;
  const availability = battleAvailability(config, settings);
  if (pathname === '/api/battles/active' && request.method === 'GET') {
    const battle = await new BattleRepository(repository).active(auth.player_id);
    return json({ battle: battle ? verifiedBattleView(battle) : null, serverTime: now });
  }
  if (pathname === '/api/leaderboard') {
    requireValue(request.method === 'GET', 'METHOD_NOT_ALLOWED', 'ใช้ GET สำหรับอันดับ', 405);
    requireValue(availability.leaderboard, 'LEADERBOARD_DISABLED', 'อันดับออนไลน์ยังไม่เปิด', 503);
    const category = new URL(request.url).searchParams.get('category') || 'campaign';
    requireValue(category === 'campaign' || /^challenge:[a-z_]+:[1-9][0-9]{0,8}$/.test(category), 'INVALID_CATEGORY', 'หมวดอันดับไม่ถูกต้อง');
    return json({ ...await new BattleRepository(repository).rankings(category, auth.player_id), serverTime: now });
  }
  const action = pathname.slice('/api/battles/'.length);
  requireValue(request.method === 'POST', 'METHOD_NOT_ALLOWED', 'ใช้ POST สำหรับคำสั่งต่อสู้', 405);
  // A recorded request's receipt and explicit abandon remain recoverable when
  // an operator closes the launch gate; they cannot start or simulate a wave.
  const receipt = body?.idempotencyKey ? await repository.receipt(auth.player_id, body.idempotencyKey) : null;
  const compatibilityTarget = action === 'resume' ? body?.battleId : action === 'checkpoint' ? body?.checkpoint?.battleId : null;
  if (!receipt && !availability.available && id(compatibilityTarget)) {
    // Read-only compatibility remains informative while launch is closed.
    // A definite stale-version response lets the owner abandon an old pending
    // command without pretending that a network failure was never committed.
    const previous = await new BattleRepository(repository).battle(auth.player_id, compatibilityTarget);
    if (previous) { mutationBody(action, body); assertBattleReplayCompatible(previous); }
  }
  if (!receipt && action !== 'abandon') requireValue(availability.available, 'BATTLE_VERIFICATION_UNAVAILABLE', availability.message, 503);
  return json(await executeBattleAction(action, body, context));
}
