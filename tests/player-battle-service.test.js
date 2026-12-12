import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/index.js';
import { createPlayerBattleService } from '../server/playerBattleService.js';
import { getConfig } from '../server/config.js';
import { dispatchPlayerBattle, PLAYER_BATTLE_SERVICE } from '../server/playerBattleDispatch.js';
import { localPlayerCanary, CANARY_TIME } from './helpers/player-canary-env.mjs';
import { PLAYER_CANARY_ORIGIN } from '../server/playerBattleAccess.js';

const command = (revision, extra = {}) => ({ expectedRevision: revision, idempotencyKey: crypto.randomUUID(), ...extra });
const checkpoint = battle => ({ battleId: battle.battleId, rulesetVersion: battle.rulesetVersion,
  ownershipEpoch: battle.ownershipEpoch, sequence: battle.checkpoint.sequence + 1,
  fromTick: battle.checkpoint.tick, toTick: battle.checkpoint.tick + 120, commands: [] });
const success = result => { assert.equal(result.status, 200, result.text); return result.value; };
const count = async (env, table, player) => (await env.db.prepare('SELECT COUNT(*) AS n FROM ' + table + ' WHERE player_id=?').bind(player).first()).n;
const runtime = { ENVIRONMENT: 'staging', APP_ORIGIN: PLAYER_CANARY_ORIGIN, ONLINE_ENABLED: 'true',
  PLAYER_BATTLE_EXECUTION_MODE: 'durable-object',
  DB: { prepare() { throw Error('Front transport must not access D1'); } } };
function request(path = '/api/battles/start', { playerId = 'player-transport-test', ...options } = {}) {
  return new Request(PLAYER_CANARY_ORIGIN + path, { method: 'POST', body: '{}',
    headers: { Origin: PLAYER_CANARY_ORIGIN, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json',
      Cookie: '__Host-tvz_session=' + 's'.repeat(43), 'X-Player-ID': playerId, 'X-CSRF-Token': 'test-only-csrf' }, ...options });
}

test('front dispatch is database-free, uses bounded private shards, preserves auth and never follows redirects', async () => {
  const names = new Set(), wires = [], config = getConfig(runtime);
  const binding = { idFromName: name => { names.add(name); return name; }, get: () => ({ async fetch(wire) {
    wires.push(wire); return Response.json({ ok: true });
  } }) };
  const app = createApp();
  assert.equal((await app.fetch(request(), { ...runtime, PLAYER_BATTLE_SERVICE: binding })).status, 200);
  assert.equal(wires[0].headers.get('Cookie'), '__Host-tvz_session=' + 's'.repeat(43));
  assert.equal(wires[0].headers.get('X-CSRF-Token'), 'test-only-csrf');
  assert.equal(wires[0].url, PLAYER_CANARY_ORIGIN + '/api/battles/start');
  assert.equal(wires[0].redirect, 'manual');
  for (let i = 0; i < 128; i++) await dispatchPlayerBattle(request('/api/battles/start', { playerId: crypto.randomUUID() }), config, binding);
  assert.ok(names.size <= PLAYER_BATTLE_SERVICE.shards);
  assert.ok([...names].every(name => /^player-battles:[0-9]+$/.test(name)));
  const before = wires.length;
  for (const invalid of [request('/api/admin'), request('/api/auth/session'),
    request('/api/battles/active'), request('/api/battles/start', { headers: { Origin: 'https://other.example' } })])
    await assert.rejects(dispatchPlayerBattle(invalid, config, binding));
  assert.equal(wires.length, before);
  for (const response of [Response.redirect('https://other.example', 302),
    new Response('{}', { status: 302, headers: { 'Content-Type': 'application/json', Location: 'https://other.example' } }),
    new Response('<html>error</html>', { status: 503 })]) {
    const redirected = { idFromName: x => x, get: () => ({ fetch: async () => response }) };
    await assert.rejects(dispatchPlayerBattle(request(), config, redirected), error => error.code === 'PLAYER_BATTLE_SERVICE_UNAVAILABLE');
  }
});

test('private service admits only exact player battle routes and repeats origin checks before database work', async () => {
  const service = createPlayerBattleService();
  assert.equal((await service.fetch(request('/api/admin'), runtime)).status, 404);
  assert.equal((await service.fetch(request('/api/auth/session'), runtime)).status, 404);
  assert.equal((await service.fetch(request('/api/battles/active'), runtime)).status, 405);
  assert.equal((await service.fetch(request('/api/battles/start', { headers: { Origin: 'https://other.example' } }), runtime)).status, 403);
  assert.equal((await service.fetch(request(), { ...runtime, PLAYER_BATTLE_EXECUTION_MODE: 'direct' })).status, 503);
});

test('private dispatch timeout is uncertain and aborts once without retrying the route', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0, aborted = false;
  const binding = { idFromName: x => x, get: () => ({ fetch(wire) {
    calls++; wire.signal.addEventListener('abort', () => { aborted = true; });
    return new Promise(() => {});
  } }) };
  const pending = dispatchPlayerBattle(request(), getConfig(runtime), binding);
  t.mock.timers.tick(PLAYER_BATTLE_SERVICE.deadlineMs + 1);
  await assert.rejects(pending, error => error.code === 'PLAYER_BATTLE_SERVICE_TIMEOUT' && error.status === 503);
  assert.equal(calls, 1); assert.equal(aborted, true);
});

test('real private full-route DO authenticates and settles one campaign with durable exact retries', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary({ env: { PLAYER_BATTLE_EXECUTION_MODE: 'durable-object' } }); t.after(env.close);
  const owner = await env.seed(), startBody = command(0, { options: {} });
  await env.control({ mode: 'response-loss' });
  assert.equal((await owner.action('start', startBody)).status, 503);
  await env.control({ mode: null });
  assert.equal(success(await owner.action('start', startBody)).replayed, true);
  let terminal, lastBody, now = CANARY_TIME;
  for (let i = 0; i < 80; i++) {
    const battle = await owner.battle(); if (battle.status !== 'active') break;
    const before = await owner.record(); await env.control({ now: now += 2000 });
    lastBody = command(before.revision, { checkpoint: checkpoint(battle) });
    const pair = await Promise.all([owner.action('checkpoint', lastBody), owner.action('checkpoint', lastBody)]);
    terminal = success(pair[0]); success(pair[1]);
    assert.equal(pair.filter(result => result.value.replayed === false).length, 1);
  }
  const after = await owner.record(), battle = await owner.battle();
  assert.equal(battle.summary.outcome, 'clear'); assert.equal(after.state.campaign.wave, 2);
  assert.equal(after.state.campaign.total_zombies_killed, 3);
  assert.equal(after.state.campaign.money, owner.state.campaign.money + terminal.result.waveLoot.money);
  assert.equal(await count(env, 'transactions', owner.id), after.revision);
  assert.equal(await count(env, 'battle_sessions', owner.id), 1);
  assert.equal(await count(env, 'leaderboard', owner.id), 0, 'canary keeps its existing no-ranking scope');
  assert.equal(success(await owner.action('checkpoint', lastBody)).replayed, true);
  assert.deepEqual(await owner.record(), after);
  const stats = await env.stats();
  assert.ok(stats.serviceCalls > 1); assert.equal(stats.serviceNames.length, 1);
  assert.ok(stats.serviceRows.some(metric => metric.rowsRead > 0 && metric.rowsWritten > 0));
  assert.ok(stats.frontMetrics.every(metric => metric.rowsRead === 0 && metric.rowsWritten === 0), 'all auth/config/replay/D1 work ran in the private service');
});

test('full-route DO cannot bypass session, CSRF, account, scope or body validation', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary({ env: { PLAYER_BATTLE_EXECUTION_MODE: 'durable-object' } }); t.after(env.close);
  const owner = await env.seed(), other = await env.seed({ subject: '900000002' });
  for (const headers of [{ Cookie: '' }, { 'X-CSRF-Token': 'wrong' }, { 'X-Player-ID': other.id }, { Origin: 'https://other.example' },
    { Cookie: '', 'X-Internal-Battle-Service': 'true' }]) {
    const denied = await owner.action('start', command(0, { options: {} }), { headers });
    assert.ok([401, 403, 409].includes(denied.status), denied.text);
  }
  assert.equal((await other.action('start', command(0, { options: {} }))).status, 503);
  assert.equal((await owner.action('start', command(0, { options: {}, rewardMoney: 999999 }))).status, 400);
  assert.equal((await owner.request('/api/leaderboard')).status, 503);
  assert.equal((await owner.request('/api/admin')).status, 404);
  assert.equal((await owner.record()).revision, 0);
  assert.equal(await count(env, 'transactions', owner.id), 0);
  await env.db.prepare('UPDATE sessions SET revoked_at=? WHERE token_hash=?').bind(CANARY_TIME, owner.tokenHash).run();
  assert.equal((await owner.action('start', command(0, { options: {} }))).status, 401);
  assert.equal(await count(env, 'battle_sessions', owner.id), 0);
});

test('unavailable full-route binding fails without direct replay or account mutation', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary({ env: { PLAYER_BATTLE_EXECUTION_MODE: 'durable-object' } }); t.after(env.close);
  const owner = await env.seed(), before = await owner.record();
  await env.control({ mode: 'battle-service-loss' });
  assert.equal((await owner.action('start', command(0, { options: {} }))).value.error.code, 'PLAYER_BATTLE_SERVICE_UNAVAILABLE');
  await env.control({ mode: null, env: { PLAYER_BATTLE_SERVICE_MISSING: true } });
  assert.equal((await owner.action('start', command(0, { options: {} }))).value.error.code, 'PLAYER_BATTLE_SERVICE_UNAVAILABLE');
  assert.deepEqual(await owner.record(), before); assert.equal(await count(env, 'transactions', owner.id), 0);
  assert.equal(await count(env, 'battle_sessions', owner.id), 0);
  const stats = await env.stats(); assert.equal(stats.calls, 0); assert.equal(stats.serviceRows.length, 0);
});

test('revocation and canary changes during private replay prevent reward commit inside the full service', { timeout: 90000 }, async t => {
  for (const mode of ['revoke', 'settings-revision', 'expire-window']) await t.test(mode, async () => {
    const env = await localPlayerCanary({ env: { PLAYER_BATTLE_EXECUTION_MODE: 'durable-object' } }); t.after(env.close);
    const owner = await env.seed(); success(await owner.action('start', command(0, { options: {} })));
    const before = await owner.record(), battle = await owner.battle();
    await env.control({ now: CANARY_TIME + 2000, mode });
    const result = await owner.action('checkpoint', command(before.revision, { checkpoint: checkpoint(battle) }));
    assert.ok([401, 403].includes(result.status), mode + ': ' + result.text);
    assert.deepEqual(await owner.record(), before); assert.deepEqual(await owner.battle(), battle);
    assert.equal(await count(env, 'transactions', owner.id), 1); assert.equal(await count(env, 'leaderboard', owner.id), 0);
  });
});
