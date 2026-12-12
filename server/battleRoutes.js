import { BattleRepository } from './battleRepository.js';
import { battleAvailability, verifiedBattleView, assertBattleReplayCompatible } from './battleMetadata.js';
import { createReplayInput, callPlayerReplay } from './playerReplay.js';
import { createGameService } from '../scr/systems/gameService.js';
import { CHALLENGES } from '../scr/data/challenges.js';
import { onlyKeys, canonical, sha256 } from './security.js';
import { json, ApiError, requireValue } from './errors.js';
import { enforcePolicy } from './config.js';
import { publicClientState } from './statePrivacy.js';
import { PLAYER_CANARY_SCOPE, assertPlayerCanaryWindow, canaryClosed } from './playerBattleAccess.js';
import { battleReleaseClosed } from './battleReleasePolicy.js';
import { resourcePolicy } from './resourcePolicy.js';
import { prepareRewardBoost } from './rewardedBoosts.js';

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
    ...(saved.releaseScope === PLAYER_CANARY_SCOPE ? { releaseScope: PLAYER_CANARY_SCOPE, economy: 'staging-persistent' } : {}),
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
async function executeBattleActionOnce(action, body, { repository: base, auth, now, clock, replayBinding, config = {}, settings = {}, battleAccess = null, rankingsAllowed = false, battlePolicy = null }) {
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
    requireValue(!battleAccess, 'BATTLE_CANARY_CAMPAIGN_ONLY', 'สิทธิ์ทดสอบ Staging รอบนี้เปิดเฉพาะเวฟแคมเปญปกติ', 403);
    const service = createGameService({ initialState: record.state, playerId: auth.player_id, authoritative: true, now: () => now });
    let result;
    try { result = action === 'challenge-start' ? await service.api.startChallenge(body.challengeId) : await service.api.exitChallenge(); }
    catch (error) { throw new ApiError('GAME_RULE_REJECTED', error.message, 409); }
    const committed = await base.commit({ auth, expectedRevision: record.revision, key: body.idempotencyKey, intentHash: hash,
      command: 'battle:' + action, result: { result: stripState(result) }, nextState: service.exportState(), beforeState: record.state, now, battlePolicy });
    return response(repository, auth, committed.receipt, hash, now, committed.replayed, false);
  }
  if (!['resume', 'abandon'].includes(action)) await repository.budget(auth, now, battlePolicy);
  const previous = action === 'start' ? null : await repository.battle(auth.player_id, body.battleId || body.checkpoint?.battleId);
  if (action !== 'start') {
    requireValue(previous, 'BATTLE_NOT_FOUND', 'ไม่พบการต่อสู้นี้', 404);
    requireValue(previous.status === 'active', 'BATTLE_CLOSED', 'รอบนี้สิ้นสุดแล้ว', 409);
    requireValue(previous.playerRevision === record.revision, 'BATTLE_ACCOUNT_CONFLICT', 'สถานะบัญชีไม่ตรงกับรอบที่บันทึก กรุณาติดต่อผู้ดูแล', 409);
  } else requireValue(!(await repository.active(auth.player_id)), 'BATTLE_ACTIVE', 'มีรอบที่ยังไม่จบ กรุณากู้คืนรอบเดิม', 409);
  const canary = action === 'start' ? battleAccess?.scope === PLAYER_CANARY_SCOPE : previous?.releaseScope === PLAYER_CANARY_SCOPE;
  const canaryAccess = canary && action !== 'abandon' ? battleAccess : null;
  if (action !== 'abandon' && (canary || battleAccess)) {
    requireValue(canary, 'BATTLE_SCOPE_CONFLICT', 'รอบเดิมไม่ได้อยู่ในขอบเขตทดสอบนี้ กรุณาถอนกำลังก่อนเริ่มรอบใหม่', 409);
    assertPlayerCanaryWindow(canaryAccess, now);
    requireValue(config.environment === 'staging' && config.playerReplayMode === 'durable-object',
      'BATTLE_CANARY_CLOSED', canaryClosed().message, 403);
    requireValue(!record.state.challenge && (!previous || previous.mode === 'campaign') && body.options?.practice !== true,
      'BATTLE_CANARY_CAMPAIGN_ONLY', 'สิทธิ์ทดสอบ Staging รอบนี้เปิดเฉพาะเวฟแคมเปญปกติ', 403);
  }
  let prepared;
  const context = { playerId: auth.player_id, ownerSessionId: auth.tokenHash, playerRevision: record.revision, now };
  // Only a server-ledger read can authorize a boost. The command's options
  // continue to reject grant/effect fields supplied by the browser.
  if (action === 'start' && body.options?.practice === true && !record.state.challenge) {
    const rewardBoost = await prepareRewardBoost(repository, auth.player_id, 'practice', now);
    if (rewardBoost) context.rewardBoost = rewardBoost;
  }
  if (action === 'start' || action === 'checkpoint') {
    const mode = config.playerReplayMode || 'direct';
    requireValue(['direct', 'durable-object'].includes(mode), 'PLAYER_REPLAY_UNAVAILABLE', 'ยังไม่ได้ตั้งค่าตัวตรวจต่อสู้', 503);
    if (mode === 'durable-object') {
      requireValue(config.environment === 'staging' && typeof clock === 'function', 'PLAYER_REPLAY_UNAVAILABLE', 'ตัวตรวจต่อสู้แยกยังไม่เปิดในสภาพแวดล้อมนี้', 503);
      const document = await createReplayInput(action, body, record, previous, auth, now, hash, context.rewardBoost);
      const reservationTime = clock();
      requireValue(Number.isSafeInteger(reservationTime) && reservationTime >= now, 'INVALID_SERVER_TIME', 'เวลาเซิร์ฟเวอร์ไม่ถูกต้อง', 503);
      await repository.reserveReplayAttempt({ auth, expectedRevision: record.revision, previous, now: reservationTime, canaryAccess, battlePolicy });
      prepared = await callPlayerReplay(replayBinding, document);
      // The genuine owner hash never left this process. A helper cannot select
      // a session, player, ownership epoch or a new lease via response fields.
      prepared.session = { ...prepared.session, ownerSessionId: auth.tokenHash };
    } else {
      if (battlePolicy) {
        const reservationTime = clock ? clock() : now;
        requireValue(Number.isSafeInteger(reservationTime) && reservationTime >= now, 'INVALID_SERVER_TIME', 'เวลาเซิร์ฟเวอร์ไม่ถูกต้อง', 503);
        await repository.reserveReplayAttempt({ auth, expectedRevision: record.revision, previous, now: reservationTime, battlePolicy });
      }
      const { prepareVerifiedBattle, advanceVerifiedBattle } = await import('./battle.js');
      prepared = action === 'start' ? await prepareVerifiedBattle({ ...context, account: record.state, options: body.options })
        : await advanceVerifiedBattle(previous, body.checkpoint, { ...context, account: record.state });
    }
  }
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
  if (canary) {
    requireValue(prepared.session.mode === 'campaign', 'BATTLE_CANARY_CAMPAIGN_ONLY', 'ขอบเขตทดสอบรองรับเฉพาะแคมเปญ', 403);
    // The helper never receives or grants release authorization. Preserve the
    // front-owned D1 marker across checkpoint/resume/abandon and future gates.
    prepared.session = { ...prepared.session, releaseScope: PLAYER_CANARY_SCOPE };
  }
  // Fixed `now` belongs to replay. It cannot authorize a commit after waiting.
  // Production always supplies its real clock; direct-core fixtures may keep
  // their explicit fixed time. DO mode requires a clock function above.
  const commitTime = clock ? clock() : now;
  requireValue(Number.isSafeInteger(commitTime) && commitTime >= now, 'INVALID_SERVER_TIME', 'เวลาเซิร์ฟเวอร์ไม่ถูกต้อง', 503);
  if (rankingsAllowed === true && !canary && prepared.result && prepared.session.summary.outcome === 'clear' && prepared.session.mode === 'campaign')
    rankings.push({ category: 'campaign', score: prepared.result.completedWave });
  if (rankingsAllowed === true && !canary && prepared.result?.challengeCleared?.success) {
    const clear = prepared.result.challengeCleared;
    rankings.push({ category: 'challenge:' + clear.id + ':' + clear.level, score: clear.score,
      details: { challengeLevel: clear.level, elapsedSeconds: clear.elapsedSeconds } });
  }
  const savedResult = { battleId: prepared.session.battleId, result: stripState(prepared.result),
    ...(canary ? { releaseScope: PLAYER_CANARY_SCOPE, economy: 'staging-persistent' } : {}) };
  const committed = await repository.commitBattle({ auth, expectedRevision: record.revision, key: body.idempotencyKey,
    intentHash: hash, command: 'battle:' + action, session: prepared.session, previous, nextState: prepared.nextState,
    beforeState: record.state, result: savedResult, now: commitTime, rankings, canaryAccess,
    rankingsAllowed: rankingsAllowed === true && !canary, battlePolicy });
  return response(repository, auth, committed.receipt, hash, commitTime, committed.replayed, action === 'start' || action === 'resume');
}

export async function executeBattleAction(action, body, context) {
  try { return await executeBattleActionOnce(action, body, context); }
  catch (error) {
    // A concurrent same-key winner can commit between the first receipt read
    // and the active-battle/budget/reservation checks. Recover that receipt,
    // without retrying computation or masking auth/intent/provider failures.
    if (!['BATTLE_ACTIVE', 'BATTLE_CLOSED', 'BATTLE_ACCOUNT_CONFLICT', 'BATTLE_CONFLICT',
      'REVISION_CONFLICT', 'BATTLE_BUDGET', 'PLAYER_REPLAY_BUDGET', 'RATE_LIMITED', 'BATTLE_CANARY_CLOSED', 'BATTLE_RELEASE_CHANGED'].includes(error.code)) throw error;
    const repository = new BattleRepository(context.repository);
    const prior = await repository.receipt(context.auth.player_id, body.idempotencyKey);
    if (!prior) throw error;
    const currentTime = context.clock ? context.clock() : context.now;
    requireValue(Number.isSafeInteger(currentTime) && currentTime >= context.now, 'INVALID_SERVER_TIME', 'เวลาเซิร์ฟเวอร์ไม่ถูกต้อง', 503);
    requireValue(await repository.readSession(context.auth.tokenHash, currentTime), 'SESSION_EXPIRED', 'เซสชันหมดอายุหรือถูกเพิกถอน', 401);
    const hash = await sha256(canonical({ action, ...body }));
    return response(repository, context.auth, prior, hash, currentTime, true, action === 'start' || action === 'resume');
  }
}

export async function battleRoute(request, pathname, body, context) {
  if (!pathname.startsWith('/api/battles/') && pathname !== '/api/leaderboard') return null;
  const { repository, auth, config, settings, now, battleAccess } = context;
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
  const canaryAction = ['start', 'checkpoint', 'resume'].includes(action) && battleAccess?.scope === PLAYER_CANARY_SCOPE;
  const permitted = availability.available || canaryAction;
  // The coordinator already checks the matching receipt before policy/replay.
  // Only a closed launch gate needs an early lookup here to allow recovery.
  // Keep the closed-gate race check below; never cache a receipt miss.
  const receipt = !permitted && body?.idempotencyKey ? await repository.receipt(auth.player_id, body.idempotencyKey) : null;
  const compatibilityTarget = action === 'resume' ? body?.battleId : action === 'checkpoint' ? body?.checkpoint?.battleId : null;
  let canaryClosedRecord = false, publicClosedRecord = false;
  if (!receipt && !permitted && id(compatibilityTarget)) {
    // Read-only compatibility remains informative while launch is closed.
    // A definite stale-version response lets the owner abandon an old pending
    // command without pretending that a network failure was never committed.
    const previous = await new BattleRepository(repository).battle(auth.player_id, compatibilityTarget);
    if (previous) {
      mutationBody(action, body); assertBattleReplayCompatible(previous);
      canaryClosedRecord = previous.releaseScope === PLAYER_CANARY_SCOPE;
      publicClosedRecord = !previous.releaseScope;
    }
  }
  if (!receipt && action !== 'abandon' && !permitted) {
    // Closing a release scope must not hide a matching receipt that committed
    // during the preceding reads. It does not authorize fresh computation.
    const raced = typeof body?.idempotencyKey === 'string' && /^[A-Za-z0-9_-]{16,96}$/.test(body.idempotencyKey)
      ? await repository.receipt(auth.player_id, body.idempotencyKey) : null;
    if (raced) {
      mutationBody(action, body);
      const fresh = context.clock ? context.clock() : now;
      requireValue(Number.isSafeInteger(fresh) && fresh >= now, 'INVALID_SERVER_TIME', 'เวลาเซิร์ฟเวอร์ไม่ถูกต้อง', 503);
      requireValue(await repository.readSession(auth.tokenHash, fresh), 'SESSION_EXPIRED', 'เซสชันหมดอายุหรือถูกเพิกถอน', 401);
      return json(await response(new BattleRepository(repository), auth, raced,
        await sha256(canonical({ action, ...body })), fresh, true, action === 'start' || action === 'resume'));
    }
    if (canaryClosedRecord) throw canaryClosed();
    if (publicClosedRecord) throw battleReleaseClosed();
    throw new ApiError('BATTLE_VERIFICATION_UNAVAILABLE', availability.message, 503);
  }
  // Ranking writes need their own server-derived launch permission, not merely
  // a verified victory. Request bodies and canary scopes cannot grant it.
  const battlePolicy = availability.available && action !== 'abandon'
    ? { settingsRevision: settings.revision, rankingsAllowed: availability.leaderboard === true,
      resourcePolicy: resourcePolicy(settings) } : null;
  return json(await executeBattleAction(action, body, { ...context, rankingsAllowed: availability.leaderboard === true, battlePolicy }));
}
