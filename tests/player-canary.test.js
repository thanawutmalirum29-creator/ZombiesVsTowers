import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { localPlayerCanary, CANARY_TIME, CANARY_END } from './helpers/player-canary-env.mjs';
import { PLAYER_CANARY_SCOPE, PLAYER_CANARY_ORIGIN, readPlayerCanaryConfig } from '../server/playerBattleAccess.js';
import { BATTLE_VERIFICATION } from '../server/battleMetadata.js';

const command = (revision, extra = {}) => ({ expectedRevision: revision, idempotencyKey: crypto.randomUUID(), ...extra });
const checkpoint = (battle, commands = []) => ({ battleId: battle.battleId, rulesetVersion: battle.rulesetVersion,
  ownershipEpoch: battle.ownershipEpoch, sequence: battle.checkpoint.sequence + 1,
  fromTick: battle.checkpoint.tick, toTick: battle.checkpoint.tick + 120, commands });
const success = result => { assert.equal(result.status, 200, result.text); return result.value; };
const count = async (env, table, playerId) => (await env.db.prepare('SELECT COUNT(*) AS n FROM ' + table + ' WHERE player_id=?').bind(playerId).first()).n;

test('source remains disabled; exact UTC window and a single qualified beta identity fail closed', async () => {
  const raw = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
  assert.equal(BATTLE_VERIFICATION.available, false);
  for (const vars of [raw.vars, raw.env.staging.vars, raw.env.development.vars]) {
    assert.equal(vars.BATTLES_ENABLED, 'false'); assert.equal(vars.LEADERBOARD_ENABLED, 'false');
    assert.equal(vars.PLAYER_BATTLE_CANARY_ENABLED ?? 'false', 'false');
    assert.equal(vars.PLAYER_BATTLE_CANARY_IDENTITIES ?? '', '');
    assert.equal(vars.PLAYER_BATTLE_CANARY_START_AT ?? '', ''); assert.equal(vars.PLAYER_BATTLE_CANARY_END_AT ?? '', '');
  }
  const valid = { PLAYER_BATTLE_CANARY_ENABLED: 'true', PLAYER_BATTLE_CANARY_IDENTITIES: 'github:900000001',
    ALLOWED_IDENTITIES: 'github:900000001', PLAYER_BATTLE_CANARY_START_AT: '2026-12-11T00:00:00Z', PLAYER_BATTLE_CANARY_END_AT: '2026-12-14T00:00:00Z' };
  assert.equal(readPlayerCanaryConfig(valid).configured, true);
  for (const change of [
    { PLAYER_BATTLE_CANARY_IDENTITIES: 'github:900000001,github:900000002' },
    { PLAYER_BATTLE_CANARY_IDENTITIES: 'owner-name' }, { PLAYER_BATTLE_CANARY_IDENTITIES: 'google:900000001' },
    { ALLOWED_IDENTITIES: '' }, { PLAYER_BATTLE_CANARY_START_AT: '2026-12-11T07:00:00+07:00' },
    { PLAYER_BATTLE_CANARY_START_AT: '2026-02-30T00:00:00Z' }, { PLAYER_BATTLE_CANARY_END_AT: '2026-12-14T00:00:01Z' },
    { PLAYER_BATTLE_CANARY_END_AT: '2026-12-11T00:00:00Z' },
  ]) assert.equal(readPlayerCanaryConfig({ ...valid, ...change }).configured, false, JSON.stringify(change));
});

test('actual public HTTP session advertises only its qualified scope; all public readiness remains false', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary(); t.after(env.close);
  const owner = await env.seed(), other = await env.seed({ subject: '900000002' }), sameIdOtherProvider = await env.seed({ provider: 'google' });
  const session = success(await owner.request('/api/auth/session'));
  assert.equal(session.battleAccess.scope, PLAYER_CANARY_SCOPE); assert.equal(session.battleAccess.canStart, true);
  assert.equal(session.battleAccess.economy, 'staging-persistent'); assert.equal(session.battleAccess.leaderboard, false);
  assert.equal(JSON.stringify(session.battleAccess).includes('900000001'), false);
  for (const player of [other, sameIdOtherProvider]) {
    assert.equal(success(await player.request('/api/auth/session')).battleAccess.canStart, false);
    assert.equal((await player.action('start', command(0, { options: {} }), { headers: { 'X-Canary': 'true', 'X-Admin-ID': owner.id } })).status, 503);
    assert.equal((await player.record()).revision, 0);
  }
  const status = success(await owner.request('/api/status')), config = success(await owner.request('/api/config'));
  assert.equal(status.endpoints.battles, false); assert.equal(status.endpoints.leaderboard, false);
  assert.equal(config.features.battles, false); assert.equal(config.features.leaderboard, false);
  assert.equal(config.battleVerification.available, false);
  assert.equal(config.playerBattleCanary, undefined);
  assert.equal((await owner.request('/api/leaderboard')).status, 503);
  assert.equal((await owner.request('/api/admin')).status, 404);
  assert.equal((await env.stats()).calls, 0);
});

test('ordinary auth, exact staging origin, DO mode and campaign-only restrictions reject before helper dispatch', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary(); t.after(env.close); const owner = await env.seed();
  for (const headers of [{ Cookie: '' }, { 'X-CSRF-Token': 'wrong' }, { 'X-Player-ID': 'wrong' }, { Origin: 'https://evil.example' }]) {
    const result = await owner.action('start', command(0, { options: {} }), { headers });
    assert.ok([401, 403, 409].includes(result.status));
  }
  for (const override of [
    { PLAYER_BATTLE_CANARY_ENABLED: 'false' }, { BETA_ONLY: 'false' }, { REGISTRATION_OPEN: 'true' },
    { ENVIRONMENT: 'production' }, { APP_ORIGIN: 'https://zombiesvstowers.thanawutmalirum29.workers.dev' },
    { PLAYER_REPLAY_MODE: 'direct' }, { PLAYER_REPLAY_MISSING: true },
    { PLAYER_BATTLE_CANARY_START_AT: '2026-12-12T00:00:00Z' },
    { PLAYER_BATTLE_CANARY_END_AT: '2026-12-11T12:00:00Z' },
  ]) {
    await env.control({ env: override });
    const result = await owner.action('start', command(0, { options: {} }));
    assert.ok([403, 503].includes(result.status), JSON.stringify(override) + ': ' + result.text);
    await env.control({ env: { PLAYER_BATTLE_CANARY_ENABLED: 'true', BETA_ONLY: 'true', REGISTRATION_OPEN: 'false', ENVIRONMENT: 'staging',
      APP_ORIGIN: PLAYER_CANARY_ORIGIN, PLAYER_REPLAY_MODE: 'durable-object', PLAYER_REPLAY_MISSING: false,
      PLAYER_BATTLE_CANARY_START_AT: new Date(CANARY_TIME - 60000).toISOString(), PLAYER_BATTLE_CANARY_END_AT: new Date(CANARY_END).toISOString() } });
  }
  assert.equal((await owner.action('start', command(0, { options: { practice: true, practiceStage: 1 } }))).value.error.code, 'BATTLE_CANARY_CAMPAIGN_ONLY');
  assert.equal((await owner.action('challenge-start', command(0, { challengeId: 'speedrun' }))).status, 503);
  assert.equal((await owner.action('start', command(0, { options: {}, releaseScope: PLAYER_CANARY_SCOPE }))).status, 400);
  assert.equal((await owner.action('start', command(0, { options: {} }), { origin: 'https://alternate-stage.example' })).status, 403);
  assert.equal((await env.stats()).calls, 0); assert.equal((await owner.record()).revision, 0);
  assert.equal(await count(env, 'transactions', owner.id), 0);
});

test('public HTTP campaign settles actual D1 rewards once, scopes receipts, and never writes rankings', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary(); t.after(env.close); const owner = await env.seed();
  const startBody = command(0, { options: {} }), start = success(await owner.action('start', startBody));
  assert.equal(start.releaseScope, PLAYER_CANARY_SCOPE); assert.equal(start.economy, 'staging-persistent');
  assert.equal((await owner.battle()).releaseScope, PLAYER_CANARY_SCOPE);
  assert.equal(JSON.stringify((await env.stats()).lastWire).includes('releaseScope'), false);
  assert.equal(success(await owner.action('start', startBody)).replayed, true);
  let lastBody, terminal, now = CANARY_TIME;
  for (let n = 0; n < 80; n++) {
    const battle = await owner.battle(), before = await owner.record();
    if (battle.status === 'completed') break;
    await env.control({ now: now += 2000, mode: 'response-loss' });
    lastBody = command(before.revision, { checkpoint: checkpoint(battle) });
    assert.equal((await owner.action('checkpoint', lastBody)).status, 503);
    await env.control({ mode: null });
    const calls = (await env.stats()).calls;
    terminal = success(await owner.action('checkpoint', lastBody));
    assert.equal(terminal.replayed, true); assert.equal((await env.stats()).calls, calls);
    assert.equal((await owner.battle()).releaseScope, PLAYER_CANARY_SCOPE);
  }
  const after = await owner.record(), battle = await owner.battle();
  assert.equal(battle.summary.outcome, 'clear'); assert.equal(after.state.campaign.wave, 2);
  assert.equal(after.state.campaign.total_zombies_killed, 3);
  assert.ok(after.state.campaign.money > owner.state.campaign.money);
  assert.equal(after.state.campaign.money, 100 + terminal.result.waveLoot.money);
  assert.equal(await count(env, 'leaderboard', owner.id), 0);
  const receipt = await env.db.prepare('SELECT result_json FROM transactions WHERE player_id=? AND idempotency_key=?').bind(owner.id, lastBody.idempotencyKey).first();
  assert.equal(JSON.parse(receipt.result_json).releaseScope, PLAYER_CANARY_SCOPE);
  await env.control({ env: { PLAYER_BATTLE_CANARY_ENABLED: 'false', PLAYER_BATTLE_CANARY_IDENTITIES: '' }, now: CANARY_END + 1 });
  const calls = (await env.stats()).calls;
  assert.equal(success(await owner.action('checkpoint', lastBody)).replayed, true);
  assert.equal((await env.stats()).calls, calls); assert.deepEqual(await owner.record(), after);
  assert.equal((await owner.action('start', command(after.revision, { options: {} }))).status, 503);
  assert.equal((await owner.action('checkpoint', { ...lastBody, checkpoint: { ...lastBody.checkpoint, toTick: lastBody.checkpoint.toTick + 1 } })).value.error.code, 'IDEMPOTENCY_CONFLICT');
});

test('identity/settings changes before reservation prevent helper work; changes during wait prevent reward commit', { timeout: 90000 }, async t => {
  for (const mode of ['before-reserve-identity', 'before-reserve-settings', 'remove-identity', 'settings-revision', 'registration-open', 'maintenance', 'revoke', 'expire-window']) {
    const env = await localPlayerCanary(); t.after(env.close); const owner = await env.seed();
    const start = success(await owner.action('start', command(0, { options: {} })));
    const before = await owner.record(), battle = await owner.battle(), calls = (await env.stats()).calls;
    await env.control({ now: CANARY_TIME + 2000, mode });
    const result = await owner.action('checkpoint', command(start.revision, { checkpoint: checkpoint(battle) }));
    assert.ok([401, 403].includes(result.status), mode + ': ' + result.text);
    assert.deepEqual(await owner.record(), before, mode + ': no wallet/state/revision commit');
    assert.equal(await count(env, 'transactions', owner.id), 1);
    assert.equal(await count(env, 'leaderboard', owner.id), 0);
    if (mode.startsWith('before-reserve-')) assert.equal((await env.stats()).calls, calls);
  }
});

test('scope closure and maintenance preserve committed receipts and owned abandon without replay or ranking', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary(); t.after(env.close); const owner = await env.seed();
  const started = success(await owner.action('start', command(0, { options: {} }))), battle = await owner.battle();
  await env.control({ env: { PLAYER_BATTLE_CANARY_ENABLED: 'false', PLAYER_BATTLE_CANARY_IDENTITIES: '' } });
  const calls = (await env.stats()).calls, before = await owner.record();
  const denied = await owner.action('checkpoint', command(started.revision, { checkpoint: checkpoint(battle) }));
  assert.equal(denied.value.error.code, 'BATTLE_CANARY_CLOSED');
  assert.equal((await owner.action('resume', command(started.revision, { battleId: battle.battleId }))).value.error.code, 'BATTLE_CANARY_CLOSED');
  await env.db.prepare("UPDATE game_configuration SET revision=revision+1,value_json=json_set(value_json,'$.maintenance',json('true')) WHERE id=1").run();
  const body = command(before.revision, { battleId: battle.battleId }), abandoned = success(await owner.action('abandon', body));
  assert.equal(abandoned.battle.status, 'completed'); assert.equal(abandoned.battle.summary.outcome, 'retreated');
  assert.equal(success(await owner.action('abandon', body)).replayed, true);
  assert.equal((await env.stats()).calls, calls);
  const after = await owner.record();
  for (const field of ['money', 'diamonds', 'total_money_earned', 'total_zombies_killed', 'wave', 'best_wave'])
    assert.equal(after.state.campaign[field], before.state.campaign[field], field);
  assert.equal((await owner.battle()).releaseScope, PLAYER_CANARY_SCOPE); assert.equal(await count(env, 'leaderboard', owner.id), 0);
});

test('concurrent same-key public starts recover one scoped result and environment revocation is per-request', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary(); t.after(env.close); const owner = await env.seed();
  await env.control({ mode: 'pair' }); const body = command(0, { options: {} });
  const outcomes = await Promise.all([owner.action('start', body), owner.action('start', body)]);
  const values = outcomes.map(success); assert.equal(values[0].battle.battleId, values[1].battle.battleId);
  assert.equal(await count(env, 'transactions', owner.id), 1); assert.equal((await owner.record()).revision, 1);
  await env.control({ mode: 'environment-close', now: CANARY_TIME + 2000 });
  const b = await owner.battle(), cp = command(1, { checkpoint: checkpoint(b) });
  success(await owner.action('checkpoint', cp));
  // An in-flight request retains its captured deployment environment. The
  // unchanged DB session/identity/settings permit that already authorized commit.
  assert.equal((await owner.record()).revision, 2);
  assert.equal(success(await owner.request('/api/auth/session')).battleAccess.canStart, false);
  assert.equal(success(await owner.action('checkpoint', cp)).replayed, true);
  assert.equal((await owner.action('checkpoint', command(2, { checkpoint: checkpoint(await owner.battle()) }))).value.error.code, 'BATTLE_CANARY_CLOSED');
  assert.equal(await count(env, 'leaderboard', owner.id), 0);
});

test('an existing challenge account receives no campaign canary simulation or reward mutation', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary(); t.after(env.close); const owner = await env.seed({ challenge: 'speedrun' });
  const before = await owner.record();
  const denied = await owner.action('start', command(before.revision, { options: {} }));
  assert.equal(denied.value.error.code, 'BATTLE_CANARY_CAMPAIGN_ONLY');
  assert.deepEqual(await owner.record(), before); assert.equal((await env.stats()).calls, 0);
});

test('repository defensively discards accidental ranking proposals for a persisted canary round', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary(); t.after(env.close); const owner = await env.seed();
  success(await owner.action('start', command(0, { options: {} })));
  const { Repository } = await import('../server/repository.js'), { BattleRepository } = await import('../server/battleRepository.js');
  const base = new Repository(env.db), repository = new BattleRepository(base), settings = await base.settings();
  const before = await owner.record(), previous = await owner.battle(), now = CANARY_TIME + 2000;
  await repository.commitBattle({ auth: { player_id: owner.id, tokenHash: owner.tokenHash },
    expectedRevision: before.revision, key: crypto.randomUUID(), intentHash: 'test-only-repository-defense', command: 'battle:checkpoint',
    previous, session: { ...previous, revision: previous.revision + 1, updatedAt: now },
    beforeState: before.state, nextState: before.state, result: { battleId: previous.battleId, releaseScope: PLAYER_CANARY_SCOPE }, now,
    rankings: [{ category: 'campaign', score: 999999 }], rankingsAllowed: true,
    canaryAccess: { scope: PLAYER_CANARY_SCOPE, startsAt: CANARY_TIME - 60000, expiresAt: CANARY_END,
      identity: { provider: 'github', subject: '900000001' }, settingsRevision: settings.revision } });
  assert.equal((await owner.record()).revision, 2);
  assert.equal(await count(env, 'leaderboard', owner.id), 0);
});

test('an open database registration switch disables the session capability and public start before dispatch', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary(); t.after(env.close); const owner = await env.seed();
  await env.db.prepare("UPDATE game_configuration SET value_json=json_set(value_json,'$.registrationOpen',json('true')) WHERE id=1").run();
  assert.equal(success(await owner.request('/api/auth/session')).battleAccess.canStart, false);
  assert.equal((await owner.action('start', command(0, { options: {} }))).status, 503);
  assert.equal((await env.stats()).calls, 0); assert.equal((await owner.record()).revision, 0);
  assert.equal(success(await owner.request('/api/status')).registrationOpen, false, 'public environment registration remains closed too');
});

test('ordinary coordinator and repository also default-deny ranking writes without explicit server permission', { timeout: 90000 }, async t => {
  // Internal authority fixture only: public battle availability remains false.
  // This verifies the two independent defaults below the HTTP launch gate.
  const { localPlayerReplay, REPLAY_TIME } = await import('./helpers/player-replay-env.mjs');
  const env = await localPlayerReplay(); t.after(env.close); const player = await env.seed();
  success(await player.action('start', command(0, { options: {} })));
  let now = REPLAY_TIME;
  for (let n = 0; n < 80; n++) {
    const battle = (await player.battle()).session; if (battle.status === 'completed') break;
    await env.setTime(now += 2000);
    success(await player.action('checkpoint', command((await player.record()).revision, { checkpoint: checkpoint(battle) })));
  }
  assert.equal((await player.battle()).session.summary.outcome, 'clear');
  assert.equal(await count(env, 'leaderboard', player.id), 0, 'coordinator has no implicit rank permission');
  success(await player.action('start', command((await player.record()).revision, { options: {} })));
  const { Repository } = await import('../server/repository.js'), { BattleRepository } = await import('../server/battleRepository.js');
  const repository = new BattleRepository(new Repository(env.db)), previous = (await player.battle()).session, record = await player.record();
  await repository.commitBattle({ auth: { player_id: player.id, tokenHash: player.tokenHash }, expectedRevision: record.revision,
    key: crypto.randomUUID(), intentHash: 'test-only-default-rank-denial', command: 'battle:checkpoint', previous,
    session: { ...previous, revision: previous.revision + 1, updatedAt: now }, nextState: record.state, beforeState: record.state,
    result: { battleId: previous.battleId }, now, rankings: [{ category: 'campaign', score: 999999 }] });
  assert.equal(await count(env, 'leaderboard', player.id), 0, 'repository defaults deny even when proposals are supplied');
});

test('private canary telemetry has fixed bounded fields, full-request D1 counts, no secrets, and cannot break commits', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary(); t.after(env.close); const owner = await env.seed(), other = await env.seed({ subject: '900000002' });
  success(await owner.request('/api/auth/session')); success(await owner.request('/api/config'));
  await other.action('start', command(0, { options: {} }));
  assert.equal((await env.stats()).telemetry.length, 0);
  const started = success(await owner.action('start', command(0, { options: {} }), { headers: { 'CF-Ray': '0123456789abcdef-SIN' } }));
  const first = (await env.stats()).telemetry[0];
  assert.deepEqual(Object.keys(first).sort(), ['cfRay', 'environment', 'kind', 'latencyMs', 'route', 'rowsRead', 'rowsWritten', 'scope', 'status'].sort());
  assert.equal(first.kind, 'player_canary_d1_v1'); assert.equal(first.scope, PLAYER_CANARY_SCOPE);
  assert.equal(first.route, '/api/battles/start'); assert.equal(first.status, 200);
  assert.ok(first.rowsRead > 0 && first.rowsWritten > 0 && first.latencyMs >= 0);
  for (const secret of [owner.id, owner.token, owner.tokenHash, owner.csrf, '900000001'])
    assert.equal(JSON.stringify(first).includes(secret), false);
  await env.control({ now: CANARY_TIME + 2000 });
  success(await owner.action('resume', command(started.revision, { battleId: started.battle.battleId }), { headers: { 'CF-Ray': 'not-a-ray-private-value' } }));
  assert.equal(Object.hasOwn((await env.stats()).telemetry[1], 'cfRay'), false);
  await env.control({ mode: 'telemetry-failure' });
  success(await owner.action('resume', command(2, { battleId: started.battle.battleId })));
  assert.equal((await owner.record()).revision, 3, 'logger failure cannot turn a committed response into an error');
  await env.control({ mode: null, env: { PLAYER_BATTLE_CANARY_ENABLED: 'false' } });
  success(await owner.action('abandon', command(3, { battleId: started.battle.battleId })));
  assert.equal((await env.stats()).telemetry.length, 2, 'closed-scope recovery intentionally emits no new canary telemetry');
});

test('permitted public battle actions read the receipt once on the uncontended path and preserve closed-scope recovery', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary(); t.after(env.close); const owner = await env.seed();
  async function once(action, body) {
    const before = (await env.stats()).receiptQueries;
    const result = success(await owner.action(action, body));
    assert.equal((await env.stats()).receiptQueries - before, 1, action + ': only the coordinator reads the receipt');
    return result;
  }
  const body = command(0, { options: {} }), started = await once('start', body);
  const calls = (await env.stats()).calls;
  assert.equal((await once('start', body)).replayed, true);
  assert.equal((await env.stats()).calls, calls);
  await env.control({ now: CANARY_TIME + 2000 });
  const cp = command(started.revision, { checkpoint: checkpoint(await owner.battle()) });
  const progressed = await once('checkpoint', cp);
  const resume = command(progressed.revision, { battleId: started.battle.battleId });
  const resumed = await once('resume', resume);
  assert.equal(resumed.revision, 3);
  const before = await owner.record(), helperCalls = (await env.stats()).calls;
  await env.control({ env: { PLAYER_BATTLE_CANARY_ENABLED: 'false' } });
  assert.equal(success(await owner.action('resume', resume)).replayed, true);
  assert.equal((await owner.action('checkpoint', command(3, { checkpoint: checkpoint(await owner.battle()) }))).value.error.code, 'BATTLE_CANARY_CLOSED');
  assert.deepEqual(await owner.record(), before);
  assert.equal((await env.stats()).calls, helperCalls);
  assert.equal(await count(env, 'transactions', owner.id), 3);
  assert.equal(await count(env, 'leaderboard', owner.id), 0);
});
