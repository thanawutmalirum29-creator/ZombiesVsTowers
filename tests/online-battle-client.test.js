import test from 'node:test';
import assert from 'node:assert/strict';
import { OnlineTransport } from '../scr/services/onlineTransport.js';
import { OnlineBattleClient } from '../scr/services/onlineBattleClient.js';
import { Repository } from '../server/repository.js';
import { BattleRepository } from '../server/battleRepository.js';
import { executeBattleAction } from '../server/battleRoutes.js';
import { battleVerificationRoute } from '../server/battleVerification.js';
import { createGameService } from '../scr/systems/gameService.js';
import { createOnlineEnv } from './helpers/online-env.mjs';
import { errorResponse } from '../server/errors.js';

const storage = () => {
  const data = new Map([['tvz_local_player', '{"legacy":"must remain untouched"}'], ['tvz_fullsave', 'original-local-save']]);
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
};
test('client predicts the shared kernel, survives a committed lost response, and never touches Legacy saves', { timeout: 90000 }, async t => {
  const env = await createOnlineEnv(); t.after(() => env.close());
  const account = await env.seedAccount(), rows = [], repository = new Repository(env.db, row => rows.push(row));
  const service = createGameService({ initialState: account.state, playerId: account.id, authoritative: true });
  for (let i = 0; i < 3; i++) await service.api.placeTower('normal', i);
  await env.db.prepare('UPDATE player_state SET state_json=? WHERE player_id=?').bind(JSON.stringify(service.exportState()), account.id).run();
  const auth = { player_id: account.id, tokenHash: account.tokenHash }, calls = [], costs = [], saved = storage();
  let now = env.now, dropNext = false;
  const fetcher = async (path, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null; calls.push({ path, body });
    try {
      if (path === '/api/state') {
        const record = await repository.state(account.id);
        const projection = createGameService({ initialState: record.state, playerId: account.id, authoritative: true });
        return Response.json({ state: projection.clientState(), revision: record.revision, playerId: account.id });
      }
      if (path === '/api/battles/active') return Response.json({ battle: await new BattleRepository(repository).active(account.id) });
      if (!path.startsWith('/api/battles/')) throw Error('Unexpected route');
      const first = rows.length;
      const payload = await executeBattleAction(path.slice('/api/battles/'.length), body, { repository, auth, now });
      const observed = rows.slice(first);
      costs.push({ action: path.split('/').at(-1), replayed: payload.replayed,
        read: observed.reduce((n, r) => n + (r.rows_read || 0), 0), written: observed.reduce((n, r) => n + (r.rows_written || 0), 0) });
      if (dropNext) { dropNext = false; throw new TypeError('Synthetic response loss after atomic D1 commit'); }
      return Response.json(payload);
    } catch (error) { if (error instanceof TypeError) throw error; return errorResponse(error); }
  };
  const transport = new OnlineTransport({ fetcher, storage: saved });
  transport.mode = 'online'; transport.config = { features: { battles: true } };
  transport.session = { player: { id: account.id }, csrfToken: 'test-csrf-only' };
  const client = new OnlineBattleClient(transport);
  await client.start({});
  now += 2000; dropNext = true;
  for (let i = 0; i < 120; i++) client.step();
  await assert.rejects(client.inFlight, error => error.code === 'NETWORK_ERROR');
  assert.equal(client.blocked, true);
  const firstRequest = calls.find(call => call.path === '/api/battles/checkpoint');
  assert.ok(await client.readPending());
  const engineBefore = client.kernel.summary();
  await client.retry();
  const checkpoints = calls.filter(call => call.path === '/api/battles/checkpoint');
  assert.equal(checkpoints.length, 2); assert.deepEqual(checkpoints[1].body, firstRequest.body, 'retry preserves exact key, revision and commands');
  assert.deepEqual(client.kernel.summary(), engineBefore); assert.equal(client.blocked, false);
  assert.equal(await client.readPending(), null);
  for (let i = 0; client.active && i < 60; i++) {
    now += 2000;
    for (let tick = 0; tick < 120 && !client.inFlight && client.active; tick++) client.step();
    if (client.inFlight) await client.inFlight;
  }
  const result = await client.settle();
  assert.equal(result.completedWave, 1); assert.equal(transport.state.wave, 2);
  assert.equal(saved.data.get('tvz_local_player'), '{"legacy":"must remain untouched"}');
  assert.equal(saved.data.get('tvz_fullsave'), 'original-local-save');
  assert.equal([...saved.data.keys()].some(key => key.startsWith('tvz_online_battle_pending:')), false);
  assert.equal(calls.some(call => /kill|heartbeat/.test(call.path)), false, 'zero per-kill or heartbeat requests');
  t.diagnostic(JSON.stringify({ scope: 'local real D1 full reward transaction path, including test recovery reads',
    observations: rows.length, rowsRead: rows.reduce((n, r) => n + (r.rows_read || 0), 0), rowsWritten: rows.reduce((n, r) => n + (r.rows_written || 0), 0),
    costs, checkpointRequests: calls.filter(call => call.path === '/api/battles/checkpoint').length }));
});

test('staging verification harness rejects production and stale DB admin role, and writes no account rewards', { timeout: 60000 }, async t => {
  const env = await createOnlineEnv(); t.after(() => env.close());
  const account = await env.seedAccount(), repository = new Repository(env.db);
  const auth = { player_id: account.id, tokenHash: account.tokenHash, isAdmin: true };
  const original = await repository.state(account.id);
  const request = new Request('https://game.example/api/admin/battle-verification/start', { method: 'POST' });
  const body = { scenario: 'starter', idempotencyKey: crypto.randomUUID() };
  await assert.rejects(battleVerificationRoute(request, '/api/admin/battle-verification/start', body,
    { repository, auth, config: { environment: 'production' }, now: env.now }), error => error.status === 404);
  await assert.rejects(battleVerificationRoute(request, '/api/admin/battle-verification/start', body,
    { repository, auth: { ...auth, isAdmin: false, role: 'admin' }, config: { environment: 'staging' }, now: env.now }), error => error.status === 404);
  const context = { repository, auth, config: { environment: 'staging' }, now: env.now };
  const start = await (await battleVerificationRoute(request, '/api/admin/battle-verification/start', body, context)).json();
  assert.equal(start.measurements.cpuMs, null);
  const stepBody = { runId: start.runId, sequence: 1, ticks: 120, idempotencyKey: crypto.randomUUID() };
  const step = await (await battleVerificationRoute(request, '/api/admin/battle-verification/step', stepBody, context)).json();
  assert.equal(step.summary.tick, 120); assert.ok(step.measurements.rowsWritten > 0);
  const replay = await (await battleVerificationRoute(request, '/api/admin/battle-verification/step', stepBody, context)).json();
  assert.equal(replay.replayed, true);
  await env.db.prepare("UPDATE quota_counters SET count=500 WHERE key LIKE 'verification:%'").run();
  assert.equal((await (await battleVerificationRoute(request, '/api/admin/battle-verification/step', stepBody, context)).json()).replayed, true,
    'an already committed result remains recoverable at the quota cap');
  assert.deepEqual(await repository.state(account.id), original);
  for (const table of ['transactions', 'leaderboard', 'battle_sessions']) {
    const count = await env.db.prepare('SELECT COUNT(*) AS n FROM ' + table).first(); assert.equal(count.n, 0, table);
  }
  await assert.rejects(battleVerificationRoute(request, '/api/admin/battle-verification/step', { ...stepBody, kills: 999 }, context));
});

test('staging verification run cap is enforced atomically across concurrent starts', { timeout: 60000 }, async t => {
  const env = await createOnlineEnv(); t.after(() => env.close()); const account = await env.seedAccount();
  const repository = new Repository(env.db), auth = { player_id: account.id, tokenHash: account.tokenHash, isAdmin: true };
  await env.db.prepare(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<11)
    INSERT INTO battle_verification_runs(id,owner_player_id,scenario,state_json,last_key,last_intent,last_result_json,created_at,updated_at,expires_at)
    SELECT 'old-verification-'||x,?,'starter','{}','old-key-'||x,'old-intent','{}',?,?,? FROM n`)
    .bind(account.id, env.now, env.now, env.now + 86400000).run();
  const request = new Request('https://game.example/api/admin/battle-verification/start', { method: 'POST' });
  const results = await Promise.allSettled(Array.from({ length: 5 }, () => battleVerificationRoute(request,
    '/api/admin/battle-verification/start', { scenario: 'starter', idempotencyKey: crypto.randomUUID() },
    { repository, auth, config: { environment: 'staging' }, now: env.now })));
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM battle_verification_runs WHERE owner_player_id=?').bind(account.id).first()).n, 12);
});

test('queued and in-flight battle commands cannot cross accounts or erase another account journal', async () => {
  const saved = storage(); let requests = 0, release;
  const transport = new OnlineTransport({ storage: saved, fetcher: async () => {
    requests++; return new Promise(resolve => { release = resolve; });
  } });
  const session = id => ({ player: { id }, csrfToken: 'test-token' });
  transport.mode = 'online'; transport.session = session('player-original');
  const client = new OnlineBattleClient(transport);
  const queued = client.mutation('start', { options: {} });
  transport.session = session('player-other');
  await assert.rejects(queued, error => error.code === 'ACCOUNT_CHANGED'); assert.equal(requests, 0);
  const pending = { playerId: 'player-original', action: 'start', body: { idempotencyKey: 'original-command-00001', expectedRevision: 0, options: {} } };
  saved.setItem('tvz_online_battle_pending:player-original', JSON.stringify(pending));
  saved.setItem('tvz_online_battle_pending:player-other', 'other-journal');
  transport.session = session('player-original'); const inFlight = client.send(pending);
  transport.session = session('player-other');
  release(Response.json({ state: { money: 100 }, revision: 1, playerId: 'player-original' }));
  await assert.rejects(inFlight, error => error.code === 'ACCOUNT_CHANGED');
  assert.equal(saved.getItem('tvz_online_battle_pending:player-original'), JSON.stringify(pending));
  assert.equal(saved.getItem('tvz_online_battle_pending:player-other'), 'other-journal');
  assert.equal(transport.state, null);
});
