// Owner-only staging measurements. These records are never player_state,
// transactions, analytics economy or leaderboard entries.
import { createGameService } from '../scr/systems/gameService.js';
import { TOWER_TYPES, MAX_TOWER_LEVEL } from '../scr/data/towerTypes.js';
import { prepareVerifiedBattle, advanceVerifiedBattle, BATTLE_VERIFICATION } from './battle.js';
import { Repository, activeSessionSql, activeSessionArgs, dayOf } from './repository.js';
import { onlyKeys, sha256, canonical } from './security.js';
import { requireValue, json } from './errors.js';

const upper = ['diamond_cannon_evo1', 'pomegranate_storm', 'sentinel', 'pomegranate_storm', 'pomegranate_storm',
  'pomegranate_storm', 'executioner', 'healer', 'pomegranate_storm', 'sharpshooter2_evo1'];
export const VERIFICATION_SCENARIOS = Object.freeze({
  starter: { wave: 1, types: ['normal', 'normal', 'normal'], level: 1, seed: 104729 },
  mixed_50: { wave: 50, types: upper, seed: 130363 },
  mixed_140: { wave: 140, types: upper, seed: 155921 },
  mixed_1010: { wave: 1010, types: upper, seed: 196613 },
  elemental_140: { wave: 140, types: ['glacial_core', 'chrono_rift', 'inferno_wall', 'barrier_relay', 'pulse_relay', 'healer',
    'diamond_cannon_evo1', 'pomegranate_storm', 'pomegranate_storm', 'sharpshooter2_evo1'], seed: 216091 },
  challenge_speedrun: { wave: 20, challenge: 'speedrun', types: upper, seed: 262147 },
});
export async function verificationStart(scenario, playerId, ownerSessionId, now) {
  const fixture = VERIFICATION_SCENARIOS[scenario];
  requireValue(fixture, 'INVALID_SCENARIO', 'ไม่พบชุดตรวจสอบ');
  let service = createGameService({ playerId, authoritative: true, now: () => now, makeId: () => 'fixture-page-owner' });
  await service.api.getState();
  let account = service.exportState();
  if (fixture.challenge) {
    account.campaign.challenge_progress[fixture.challenge] = fixture.wave - 1;
    for (const type of fixture.types) account.campaign.tower_inventory[type] = 10;
    service = createGameService({ playerId, authoritative: true, initialState: account, now: () => now });
    await service.api.startChallenge(fixture.challenge); account = service.exportState();
  }
  const row = account.challenge || account.campaign;
  row.wave = row.best_wave = row.run_best_wave = fixture.wave;
  row.placed_towers = fixture.types.map((type, slotIndex) => ({ id: 'fixture-tower-' + slotIndex, slotIndex, type,
    level: fixture.level || TOWER_TYPES[type].maxLevel || MAX_TOWER_LEVEL, totalInvest: 0, creditInvest: 0, modules: {} }));
  // Reproducible non-economic staging fixture only. Production starts use
  // independent crypto.getRandomValues draws and expose no loot/module seed.
  let fixtureRandom = (fixture.seed ^ 0x12345678) >>> 0;
  const rewardRandom = () => { fixtureRandom = (Math.imul(fixtureRandom, 1664525) + 1013904223) >>> 0; return fixtureRandom / 4294967296; };
  return prepareVerifiedBattle({ account, playerId, ownerSessionId, playerRevision: 0, now,
    battleId: 'verification-' + scenario, randomWords: [fixture.seed], rewardRandom });
}
function measurements(started, rows) {
  return { wallMs: performance.now() - started, cpuMs: null,
    cpuSource: 'Read actual CPU from Cloudflare invocation metrics; wallMs is not CPU.',
    rowsRead: rows.reduce((sum, meta) => sum + (meta.rows_read || 0), 0),
    rowsWritten: rows.reduce((sum, meta) => sum + (meta.rows_written || 0), 0),
    storageScope: 'Isolated staging verification record only; not the production reward transaction cost.' };
}
export async function battleVerificationRoute(request, path, body, context) {
  if (!path.startsWith('/api/admin/battle-verification')) return null;
  const { auth, config, repository: base, now } = context;
  requireValue(config.environment === 'staging' && auth.isAdmin === true, 'NOT_FOUND', 'ไม่พบรายการนี้', 404);
  if (path === '/api/admin/battle-verification' && request.method === 'GET') return json({
    scenarios: Object.keys(VERIFICATION_SCENARIOS), ticks: [30, 60, 120], release: BATTLE_VERIFICATION,
    scope: 'Dedicated staging records; no player rewards or ranking writes', serverTime: now });
  requireValue(request.method === 'POST', 'METHOD_NOT_ALLOWED', 'ใช้ POST', 405);
  const action = path.slice('/api/admin/battle-verification/'.length);
  requireValue(['start', 'step'].includes(action), 'NOT_FOUND', 'ไม่พบรายการนี้', 404);
  onlyKeys(body, action === 'start' ? ['scenario', 'idempotencyKey'] : ['runId', 'sequence', 'ticks', 'idempotencyKey']);
  requireValue(typeof body.idempotencyKey === 'string' && /^[A-Za-z0-9_-]{16,96}$/.test(body.idempotencyKey), 'IDEMPOTENCY_REQUIRED', 'รหัสรายการไม่ถูกต้อง');
  const rows = [], repository = new Repository(base.db, meta => { rows.push(meta); base.observe(meta); });
  const started = performance.now(), intent = await sha256(canonical(body));
  const budgetKey = 'verification:' + dayOf(now);
  const count = await repository.first('SELECT count FROM quota_counters WHERE key=?', budgetKey);
  const budgetAvailable = (count?.count || 0) < 500;
  let run, prepared, sequence, runId;
  if (action === 'start') {
    requireValue(typeof body.scenario === 'string' && Object.hasOwn(VERIFICATION_SCENARIOS, body.scenario), 'INVALID_SCENARIO', 'ไม่พบชุดตรวจสอบ');
    run = await repository.first('SELECT * FROM battle_verification_runs WHERE id=? AND owner_player_id=?', body.idempotencyKey, auth.player_id);
    if (run) { requireValue(run.last_intent === intent, 'IDEMPOTENCY_CONFLICT', 'รหัสรายการใช้แล้ว', 409); return json({ ...JSON.parse(run.last_result_json), replayed: true, measurements: measurements(started, rows) }); }
    requireValue(budgetAvailable, 'VERIFICATION_BUDGET', 'จำนวนตรวจสอบวันนี้ถึงขีดจำกัด', 429);
    const runs = await repository.first('SELECT COUNT(*) AS total FROM battle_verification_runs WHERE owner_player_id=? AND created_at>?', auth.player_id, now - 86400000);
    requireValue(runs.total < 12, 'VERIFICATION_BUDGET', 'สร้างชุดตรวจสอบได้ไม่เกิน 12 รอบต่อวัน', 429);
    prepared = await verificationStart(body.scenario, auth.player_id, auth.tokenHash, now);
    sequence = 0; runId = body.idempotencyKey;
  } else {
    requireValue(typeof body.runId === 'string' && /^[A-Za-z0-9_-]{16,96}$/.test(body.runId) && Number.isSafeInteger(body.sequence) && body.sequence >= 1 && [30, 60, 120].includes(body.ticks), 'INVALID_VERIFICATION_STEP', 'ช่วงตรวจสอบไม่ถูกต้อง');
    run = await repository.first('SELECT * FROM battle_verification_runs WHERE id=? AND owner_player_id=? AND expires_at>?', body.runId, auth.player_id, now);
    requireValue(run, 'NOT_FOUND', 'ไม่พบชุดตรวจสอบ', 404);
    if (run.last_key === body.idempotencyKey) { requireValue(run.last_intent === intent, 'IDEMPOTENCY_CONFLICT', 'รหัสรายการใช้แล้ว', 409); return json({ ...JSON.parse(run.last_result_json), replayed: true, measurements: measurements(started, rows) }); }
    requireValue(budgetAvailable, 'VERIFICATION_BUDGET', 'จำนวนตรวจสอบวันนี้ถึงขีดจำกัด', 429);
    requireValue(run.sequence + 1 === body.sequence, 'VERIFICATION_CONFLICT', 'ลำดับตรวจสอบเปลี่ยนแล้ว', 409);
    const saved = JSON.parse(run.state_json), session = saved.session;
    requireValue(session.status === 'active', 'VERIFICATION_COMPLETED', 'ชุดตรวจสอบจบแล้ว', 409);
    prepared = await advanceVerifiedBattle(session, { battleId: session.battleId, rulesetVersion: session.rulesetVersion,
      ownershipEpoch: session.ownershipEpoch, sequence: session.checkpoint.sequence + 1,
      fromTick: session.checkpoint.tick, toTick: session.checkpoint.tick + body.ticks, commands: [] },
    { playerId: auth.player_id, ownerSessionId: auth.tokenHash, account: saved.nextState,
      now: session.createdAt + body.sequence * 2000 });
    sequence = body.sequence; runId = run.id;
  }
  const result = { runId, scenario: body.scenario || run.scenario, sequence, summary: prepared.session.summary,
    kernelHash: prepared.session.kernelHash, checkpointBytes: new TextEncoder().encode(JSON.stringify(prepared.session.kernel)).length,
    replayed: false, serverTime: now };
  const marker = crypto.randomUUID();
  const statements = [repository.statement(`INSERT INTO quota_counters(key,count,last_event,expires_at) SELECT ?,1,?,? WHERE ${activeSessionSql}
    ON CONFLICT(key) DO UPDATE SET count=count+1,last_event=excluded.last_event WHERE count<500`, budgetKey, marker, now + 172800000, ...activeSessionArgs(auth, now))];
  const allowed = `EXISTS(SELECT 1 FROM quota_counters WHERE key=? AND last_event=?) AND ${activeSessionSql}`;
  if (action === 'start') statements.push(repository.statement(`INSERT INTO battle_verification_runs(id,owner_player_id,scenario,sequence,state_json,last_key,last_intent,last_result_json,created_at,updated_at,expires_at)
    SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ${allowed} AND (SELECT COUNT(*) FROM battle_verification_runs WHERE owner_player_id=? AND created_at>?)<12`,
  runId, auth.player_id, result.scenario, sequence, JSON.stringify(prepared), body.idempotencyKey, intent, JSON.stringify(result),
  now, now, now + 86400000, budgetKey, marker, ...activeSessionArgs(auth, now), auth.player_id, now - 86400000));
  else statements.push(repository.statement(`UPDATE battle_verification_runs SET sequence=?,state_json=?,last_key=?,last_intent=?,last_result_json=?,updated_at=?
    WHERE id=? AND owner_player_id=? AND sequence=? AND ${allowed}`, sequence, JSON.stringify(prepared), body.idempotencyKey, intent,
  JSON.stringify(result), now, runId, auth.player_id, run.sequence, budgetKey, marker, ...activeSessionArgs(auth, now)));
  const committed = await repository.batch(statements);
  requireValue(committed[1].meta.changes === 1, 'VERIFICATION_CONFLICT', 'ชุดตรวจสอบเปลี่ยนแล้วหรือโควตาหมด', 409);
  return json({ ...result, measurements: measurements(started, rows) });
}
