import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattleKernel } from '../scr/shared/battleKernel.generated.js';
import { createGameService } from '../scr/systems/gameService.js';
import { waveRoster } from '../scr/systems/waveGenerator.js';
import { TOWER_TYPES } from '../scr/data/towerTypes.js';
import { getChallengeDefinition } from '../scr/data/challenges.js';
import { prepareVerifiedBattle, advanceVerifiedBattle, BATTLE_VERIFICATION } from '../server/battle.js';
import { BattleRepository } from '../server/battleRepository.js';
import { Repository } from '../server/repository.js';
import { executeBattleAction, battleRoute } from '../server/battleRoutes.js';
import { createOnlineEnv } from './helpers/online-env.mjs';

const context = { playerId: 'player-kernel-test', ownerSessionId: 'session-kernel-test', playerRevision: 0, now: 1800000000000 };
const spec = (wave = 1, types = ['normal', 'normal', 'normal'], challengeSession = null) => ({ wave,
  team: types.map((type, slotIndex) => ({ type, slotIndex, level: 1 })), enemies: waveRoster(wave, challengeSession), challengeSession });
const submit = (session, commands = [], ticks = 120) => ({ battleId: session.battleId, rulesetVersion: session.rulesetVersion,
  ownershipEpoch: session.ownershipEpoch, sequence: session.checkpoint.sequence + 1,
  fromTick: session.checkpoint.tick, toTick: session.checkpoint.tick + ticks, commands });
async function starter() {
  const service = createGameService({ playerId: context.playerId, authoritative: true });
  await service.api.getState(); for (let i = 0; i < 3; i++) await service.api.placeTower('normal', i);
  return service.exportState();
}

test('shared kernel has independent RNG and survives JSON restart for every tower type', async () => {
  for (const type of Object.keys(TOWER_TYPES)) {
    const setup = spec(30, [type, 'healer', 'barrier_relay', 'rapid']);
    const a = await createBattleKernel(8147); let b = await createBattleKernel(8147);
    a.start(setup); b.start(setup);
    for (let i = 0; i < 8; i++) {
      a.step(120); b.step(120);
      assert.deepEqual(b.snapshot(), a.snapshot(), type + ' interleaved instance isolation');
      const restored = await createBattleKernel(8147); restored.start(setup); restored.restore(JSON.parse(JSON.stringify(b.snapshot())));
      assert.deepEqual(restored.summary(), a.summary(), type + ' restored summary');
      b = restored; // Advance the actually reconstructed queue on the next chunk.
    }
  }
});

test('inputs replay deterministically, speed uses real-play units, and retreat cannot claim a victory', async () => {
  const setup = spec(20, ['normal', 'healer', 'lightning']);
  const a = await createBattleKernel(291), b = await createBattleKernel(291); a.start(setup); b.start(setup);
  const commands = [{ tick: 1, kind: 'speed', speed: 2 }, { tick: 5, kind: 'target', slot: 0, mode: 'bossFirst', priority: 'ground' },
    { tick: 40, kind: 'focus', group: 0, ordinal: 0 }, { tick: 70, kind: 'clear_focus' }];
  a.step(120, commands); b.step(60, commands.filter(c => c.tick <= 60)); b.step(60, commands.filter(c => c.tick > 60));
  assert.deepEqual(a.snapshot(), b.snapshot()); assert.equal(a.summary().elapsedUnits, 360);
  a.step(1, [{ tick: 121, kind: 'retreat' }]); assert.equal(a.summary().outcome, 'retreated');
});

test('challenge deadline is active play time, including 2x and JSON resume', async () => {
  const challenge = getChallengeDefinition('speedrun', 1);
  const setup = spec(1, ['normal'], challenge);
  // A stationary harmless fixture isolates the real 45-second deadline from
  // an earlier combat outcome. This setup is never accepted by HTTP routes.
  setup.enemies = setup.enemies.map(enemy => ({ ...enemy, count: 1, hp: 1e12, damage: 0, speed: 0 }));
  const kernel = await createBattleKernel(1); kernel.start(setup);
  kernel.step(120, [{ tick: 1, kind: 'speed', speed: 2 }]);
  for (let i = 1; i < 45; i++) kernel.step(120);
  assert.equal(kernel.summary().elapsedSeconds, 45);
  const resumed = await createBattleKernel(1); resumed.start(setup); resumed.restore(JSON.parse(JSON.stringify(kernel.snapshot())));
  resumed.step(1); assert.equal(resumed.summary().outcome, 'timeout'); assert.equal(resumed.summary().tick, 5400);
});

test('verified progress exactly matches existing ordered kills and heartbeat without a public reward method', async () => {
  const prepared = await prepareVerifiedBattle({ ...context, account: await starter() });
  const a = createGameService({ initialState: prepared.nextState, playerId: context.playerId, authoritative: true, now: () => context.now });
  const b = createGameService({ initialState: prepared.nextState, playerId: context.playerId, authoritative: true, now: () => context.now });
  a.applyVerifiedBattleProgress({ kills: [[0, 0], [0, 1]], elapsedSeconds: 2 });
  await b.api.killZombie(0, 0); await b.api.killZombie(0, 1); await b.api.heartbeat(2);
  assert.deepEqual(a.exportState(), b.exportState());
  assert.equal('applyVerifiedBattleProgress' in a.api, false);
});

test('server replay clears a real starter wave and rejects forged snapshots, speed and tick jumps', async () => {
  let prepared = await prepareVerifiedBattle({ ...context, account: await starter() });
  const original = prepared;
  for (const bad of [ { ...submit(prepared.session), kills: 999 }, { ...submit(prepared.session), outcome: 'clear' },
    { ...submit(prepared.session), kernel: {} }, submit(prepared.session, [{ tick: 1, kind: 'speed', speed: 2 }]),
    { ...submit(prepared.session), toTick: 601 } ]) {
    await assert.rejects(advanceVerifiedBattle(prepared.session, bad, { ...context, account: prepared.nextState }));
    assert.deepEqual(prepared, original);
  }
  for (let i = 1; prepared.session.summary.outcome === 'ongoing' && i <= 120; i++)
    prepared = await advanceVerifiedBattle(prepared.session, submit(prepared.session), { ...context, now: context.now + i * 2000, account: prepared.nextState });
  assert.equal(prepared.session.summary.outcome, 'clear');
  assert.equal(prepared.nextState.campaign.wave, 2); assert.equal(prepared.nextState.campaign.total_zombies_killed, 3);
  assert.equal(prepared.nextState.campaign.active_wave, null);
  assert.equal(prepared.nextState.campaign.money, 100 + prepared.result.waveLoot.money);
  assert.equal(BATTLE_VERIFICATION.available, false, 'local tests do not certify edge CPU/browser parity');
});

test('concurrent server replay operations share no account, RNG, target or clock state', async () => {
  const account = await starter();
  const runs = await Promise.all(Array.from({ length: 8 }, (_, index) => prepareVerifiedBattle({ ...context,
    account, battleId: 'concurrent-battle-' + index, randomWords: [13 + index, 51 + index] })));
  const baselines = runs.map(run => structuredClone(run));
  const advance = (run, index) => advanceVerifiedBattle(run.session, submit(run.session, index % 2
    ? [{ tick: 1, kind: 'target', slot: 0, mode: 'bossFirst', priority: 'ground' }] : []),
  { ...context, now: context.now + 2000 + index, account: run.nextState });
  const concurrent = await Promise.all(runs.map(advance));
  for (let i = 0; i < runs.length; i++) assert.deepEqual(concurrent[i], await advance(baselines[i], i));
});

test('real D1 commits checkpoint rewards once; preserves accounts on forgery, takeover and response loss', { timeout: 90000 }, async t => {
  const env = await createOnlineEnv(); t.after(() => env.close());
  const seeded = await env.seedAccount();
  const base = new Repository(env.db), repository = new BattleRepository(base);
  const service = createGameService({ initialState: seeded.state, playerId: seeded.id, authoritative: true });
  for (let i = 0; i < 3; i++) await service.api.placeTower('normal', i);
  await env.db.prepare('UPDATE player_state SET state_json=? WHERE player_id=?').bind(JSON.stringify(service.exportState()), seeded.id).run();
  const auth = { player_id: seeded.id, tokenHash: seeded.tokenHash };
  let now = env.now, revision = 0;
  const action = async (name, body, key = crypto.randomUUID()) => {
    const payload = { expectedRevision: revision, idempotencyKey: key, ...body };
    // Internal ranking fixture opts in explicitly; public compiled availability stays false.
    const result = await executeBattleAction(name, payload, { repository: base, auth, now, rankingsAllowed: true });
    revision = result.revision; return { result, payload };
  };
  const started = await action('start', { options: {} });
  const duplicateStart = await executeBattleAction('start', started.payload, { repository: base, auth, now });
  assert.equal(duplicateStart.replayed, true); assert.equal(duplicateStart.revision, 1);
  let battle = await repository.active(seeded.id);
  const original = await base.state(seeded.id);
  await assert.rejects(action('checkpoint', { checkpoint: { ...submit(battle), rewardMoney: 1000000 } }));
  assert.deepEqual(await base.state(seeded.id), original);
  const takeover = await action('resume', { battleId: battle.battleId });
  await assert.rejects(action('checkpoint', { checkpoint: submit(battle) }), error => error.code === 'STALE_BATTLE_CHECKPOINT');
  assert.equal(takeover.result.battle.ownershipEpoch, 2);
  battle = await repository.active(seeded.id);
  let last;
  while (battle.status === 'active') {
    now += 2000;
    last = await action('checkpoint', { checkpoint: submit(battle) });
    const replay = await executeBattleAction('checkpoint', last.payload, { repository: base, auth, now });
    assert.equal(replay.replayed, true); assert.equal(replay.revision, revision);
    battle = await repository.battle(seeded.id, battle.battleId);
  }
  const final = await base.state(seeded.id);
  assert.equal(final.state.campaign.wave, 2); assert.equal(final.state.campaign.total_zombies_killed, 3);
  const rank = await repository.rankings('campaign', seeded.id);
  assert.equal(rank.myScore, 1); assert.equal(rank.leaderboard[0].playerId, seeded.id);
  const receiptCount = await env.db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE player_id=?').bind(seeded.id).first();
  assert.equal(receiptCount.n, revision, 'one receipt per actual account transition');
  assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM battle_sessions WHERE player_id=?').bind(seeded.id).first()).n, 1);
  await env.db.prepare('DELETE FROM battle_sessions WHERE player_id=?').bind(seeded.id).run();
  assert.equal((await repository.rankings('campaign', seeded.id)).myScore, 1, 'snapshot retention cannot erase verified scores');
});

test('real D1 rolls back every battle write on failure and checks session revocation inside the commit', { timeout: 60000 }, async t => {
  const env = await createOnlineEnv(); t.after(() => env.close()); const seeded = await env.seedAccount();
  const base = new Repository(env.db), repository = new BattleRepository(base);
  const game = createGameService({ initialState: seeded.state, playerId: seeded.id, authoritative: true });
  await game.api.placeTower('normal', 0);
  await env.db.prepare('UPDATE player_state SET state_json=? WHERE player_id=?').bind(JSON.stringify(game.exportState()), seeded.id).run();
  const auth = { player_id: seeded.id, tokenHash: seeded.tokenHash }, now = env.now;
  await executeBattleAction('start', { options: {}, expectedRevision: 0, idempotencyKey: crypto.randomUUID() }, { repository: base, auth, now });
  const battle = await repository.active(seeded.id), before = await base.state(seeded.id);
  const body = { checkpoint: submit(battle), expectedRevision: before.revision, idempotencyKey: crypto.randomUUID() };
  const broken = new Repository({ prepare: (...args) => env.db.prepare(...args),
    batch: statements => env.db.batch([...statements, env.db.prepare('INSERT INTO missing_atomic_test_table(id) VALUES (1)')]) });
  await assert.rejects(executeBattleAction('checkpoint', body, { repository: broken, auth, now: now + 2000 }));
  assert.deepEqual(await base.state(seeded.id), before); assert.deepEqual(await repository.active(seeded.id), battle);
  assert.equal(await base.receipt(seeded.id, body.idempotencyKey), null);
  const revoked = new Repository({ prepare: (...args) => env.db.prepare(...args), batch: async statements => {
    await env.db.prepare('UPDATE sessions SET revoked_at=? WHERE token_hash=?').bind(now + 1, auth.tokenHash).run();
    return env.db.batch(statements);
  } });
  await assert.rejects(executeBattleAction('checkpoint', body, { repository: revoked, auth, now: now + 2000 }), error => error.code === 'SESSION_EXPIRED');
  assert.deepEqual(await base.state(seeded.id), before); assert.deepEqual(await repository.active(seeded.id), battle);
});

test('checkpoint receipt pruning stays at 512 and includes indexed D1 cost in measurements', { timeout: 60000 }, async t => {
  const env = await createOnlineEnv(); t.after(() => env.close()); const seeded = await env.seedAccount();
  const costs = [], base = new Repository(env.db, meta => costs.push(meta)), repository = new BattleRepository(base);
  const service = createGameService({ initialState: seeded.state, playerId: seeded.id, authoritative: true });
  await service.api.placeTower('normal', 0);
  await env.db.prepare('UPDATE player_state SET state_json=? WHERE player_id=?').bind(JSON.stringify(service.exportState()), seeded.id).run();
  const auth = { player_id: seeded.id, tokenHash: seeded.tokenHash };
  await executeBattleAction('start', { expectedRevision: 0, idempotencyKey: crypto.randomUUID(), options: {} }, { repository: base, auth, now: env.now });
  const battle = await repository.active(seeded.id); battle.playerRevision = 512;
  await env.db.batch([
    env.db.prepare(`WITH RECURSIVE n(x) AS (SELECT 2 UNION ALL SELECT x+1 FROM n WHERE x<512)
      INSERT INTO transactions(id,player_id,idempotency_key,intent_hash,command,base_revision,result_revision,result_json,created_at)
      SELECT 'old-receipt-'||x,?,'old-idempotency-'||x,'fixture','fixture:history',x-1,x,'{}',? FROM n`).bind(seeded.id, env.now - 120000),
    env.db.prepare('UPDATE player_state SET revision=512 WHERE player_id=?').bind(seeded.id),
    env.db.prepare('UPDATE battle_sessions SET account_revision=512,snapshot_json=? WHERE id=?').bind(JSON.stringify(battle), battle.battleId),
  ]);
  costs.length = 0;
  await executeBattleAction('checkpoint', { expectedRevision: 512, idempotencyKey: crypto.randomUUID(), checkpoint: submit(battle) },
    { repository: base, auth, now: env.now + 2000 });
  assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE player_id=?').bind(seeded.id).first()).n, 512);
  assert.equal((await repository.state(seeded.id)).revision, 513);
  t.diagnostic(JSON.stringify({ scope: 'real local D1 checkpoint with receipt pruning and FK index',
    read: costs.reduce((n, meta) => n + (meta.rows_read || 0), 0), written: costs.reduce((n, meta) => n + (meta.rows_written || 0), 0) }));
});

test('public release changes fence replay reservations and starts inside the D1 transaction', { timeout: 60000 }, async t => {
  const env = await createOnlineEnv(); t.after(() => env.close());
  const changes = [
    ['configuration revision', 'UPDATE game_configuration SET revision=revision+1 WHERE id=1'],
    ['maintenance', "UPDATE game_configuration SET value_json=json_set(value_json,'$.maintenance',json('true')) WHERE id=1"],
    ['battle gate', "UPDATE game_configuration SET value_json=json_set(value_json,'$.battlesEnabled',json('false')) WHERE id=1"],
    ['ranking gate', "UPDATE game_configuration SET value_json=json_set(value_json,'$.leaderboardEnabled',json('false')) WHERE id=1"],
    ['budget reserve', "UPDATE game_configuration SET value_json=json_set(value_json,'$.budgetLevel','reserve') WHERE id=1"],
  ];
  for (const [label, sql] of changes) await t.test(label, async () => {
    await env.settings({ battlesEnabled: true, leaderboardEnabled: true, maintenance: false, budgetLevel: 'normal' });
    const seeded = await env.seedAccount();
    const base = new Repository(env.db);
    const game = createGameService({ initialState: seeded.state, playerId: seeded.id, authoritative: true });
    await game.api.placeTower('normal', 0);
    await env.db.prepare('UPDATE player_state SET state_json=? WHERE player_id=?').bind(JSON.stringify(game.exportState()), seeded.id).run();
    const auth = { player_id: seeded.id, tokenHash: seeded.tokenHash }, before = await base.state(seeded.id);
    // Internal fixture supplies the same policy snapshot as an already-open
    // public route. This never changes the compiled release gate or env flags.
    const battlePolicy = { settingsRevision: (await base.settings()).revision, rankingsAllowed: true };
    const closed = new Repository({ prepare: (...args) => env.db.prepare(...args), batch: async statements => {
      await env.db.prepare(sql).run(); return env.db.batch(statements);
    } });
    const body = { options: {}, expectedRevision: before.revision, idempotencyKey: crypto.randomUUID() };
    await assert.rejects(executeBattleAction('start', body,
      { repository: closed, auth, now: env.now, battlePolicy, rankingsAllowed: true }), error => error.code === 'BATTLE_RELEASE_CHANGED');
    await assert.rejects(new BattleRepository(closed).reserveReplayAttempt({ auth, expectedRevision: before.revision,
      previous: null, now: env.now, battlePolicy }), error => error.code === 'BATTLE_RELEASE_CHANGED');
    assert.deepEqual(await base.state(seeded.id), before);
    assert.equal(await base.receipt(seeded.id, body.idempotencyKey), null);
    assert.equal(await new BattleRepository(base).active(seeded.id), null);
    assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM quota_counters').first()).n, 0,
      'closed release consumes neither a replay reservation nor a battle quota');
  });
});

test('closing rankings during terminal replay rolls back rewards; exact retries remain safe after reopening and closure', { timeout: 90000 }, async t => {
  const env = await createOnlineEnv(); t.after(() => env.close());
  await env.settings({ battlesEnabled: true, leaderboardEnabled: true, maintenance: false, budgetLevel: 'normal' });
  const seeded = await env.seedAccount(), base = new Repository(env.db), repository = new BattleRepository(base);
  const game = createGameService({ initialState: seeded.state, playerId: seeded.id, authoritative: true });
  for (let i = 0; i < 3; i++) await game.api.placeTower('normal', i);
  await env.db.prepare('UPDATE player_state SET state_json=? WHERE player_id=?').bind(JSON.stringify(game.exportState()), seeded.id).run();
  const auth = { player_id: seeded.id, tokenHash: seeded.tokenHash };
  let now = env.now;
  const policy = async () => ({ settingsRevision: (await base.settings()).revision, rankingsAllowed: true });
  await executeBattleAction('start', { options: {}, expectedRevision: 0, idempotencyKey: crypto.randomUUID() },
    { repository: base, auth, now, rankingsAllowed: true, battlePolicy: await policy() });
  let terminalBody, before, battle;
  for (let i = 0; i < 100; i++) {
    now += 2000; before = await base.state(seeded.id); battle = await repository.active(seeded.id);
    const body = { checkpoint: submit(battle), expectedRevision: before.revision, idempotencyKey: crypto.randomUUID() };
    const prepared = await advanceVerifiedBattle(battle, body.checkpoint,
      { playerId: seeded.id, ownerSessionId: auth.tokenHash, playerRevision: before.revision, now, account: before.state });
    if (prepared.session.summary.outcome === 'clear') { terminalBody = body; break; }
    await executeBattleAction('checkpoint', body, { repository: base, auth, now, rankingsAllowed: true, battlePolicy: await policy() });
  }
  assert.ok(terminalBody, 'fixture reaches a genuine replayed victory');
  const captured = await policy();
  let reserved = false;
  const closing = new Repository({ prepare: (...args) => env.db.prepare(...args), batch: async statements => {
    if (!reserved) { reserved = true; return env.db.batch(statements); }
    await env.db.prepare("UPDATE game_configuration SET value_json=json_set(value_json,'$.leaderboardEnabled',json('false')) WHERE id=1").run();
    return env.db.batch(statements);
  } });
  await assert.rejects(executeBattleAction('checkpoint', terminalBody,
    { repository: closing, auth, now, rankingsAllowed: true, battlePolicy: captured }), error => error.code === 'BATTLE_RELEASE_CHANGED');
  assert.deepEqual(await base.state(seeded.id), before);
  assert.deepEqual(await repository.active(seeded.id), battle);
  assert.equal(await base.receipt(seeded.id, terminalBody.idempotencyKey), null);
  assert.equal((await repository.rankings('campaign', seeded.id)).myScore, null);
  // Reopening can retry the identical durable journal entry exactly once.
  await env.settings({ leaderboardEnabled: true });
  const complete = await executeBattleAction('checkpoint', terminalBody,
    { repository: base, auth, now, rankingsAllowed: true, battlePolicy: await policy() });
  assert.equal(complete.battle.summary.outcome, 'clear');
  const earned = await base.state(seeded.id);
  await env.settings({ battlesEnabled: false, leaderboardEnabled: false, maintenance: true });
  const replay = await executeBattleAction('checkpoint', terminalBody,
    { repository: base, auth, now, battlePolicy: captured });
  assert.equal(replay.replayed, true); assert.deepEqual(await base.state(seeded.id), earned);
  assert.equal((await repository.rankings('campaign', seeded.id)).myScore, 1);
});

test('challenge entry is fenced atomically while public abandon remains available after release closure', { timeout: 60000 }, async t => {
  const env = await createOnlineEnv(); t.after(() => env.close());
  await env.settings({ battlesEnabled: true, leaderboardEnabled: true, maintenance: false, budgetLevel: 'normal' });
  const seeded = await env.seedAccount(), base = new Repository(env.db), repository = new BattleRepository(base);
  const auth = { player_id: seeded.id, tokenHash: seeded.tokenHash }, before = await base.state(seeded.id);
  const battlePolicy = { settingsRevision: (await base.settings()).revision, rankingsAllowed: true };
  const closing = new Repository({ prepare: (...args) => env.db.prepare(...args), batch: async statements => {
    await env.db.prepare("UPDATE game_configuration SET value_json=json_set(value_json,'$.maintenance',json('true')) WHERE id=1").run();
    return env.db.batch(statements);
  } });
  const challenge = { challengeId: 'speedrun', expectedRevision: before.revision, idempotencyKey: crypto.randomUUID() };
  await assert.rejects(executeBattleAction('challenge-start', challenge,
    { repository: closing, auth, now: env.now, battlePolicy }), error => error.code === 'BATTLE_RELEASE_CHANGED');
  assert.deepEqual(await base.state(seeded.id), before);
  assert.equal(await base.receipt(seeded.id, challenge.idempotencyKey), null);
  await env.settings({ maintenance: false });
  const game = createGameService({ initialState: before.state, playerId: seeded.id, authoritative: true });
  await game.api.placeTower('normal', 0);
  await env.db.prepare('UPDATE player_state SET state_json=? WHERE player_id=?').bind(JSON.stringify(game.exportState()), seeded.id).run();
  await executeBattleAction('start', { options: {}, expectedRevision: before.revision, idempotencyKey: crypto.randomUUID() },
    { repository: base, auth, now: env.now,
      battlePolicy: { settingsRevision: (await base.settings()).revision, rankingsAllowed: false } });
  const battle = await repository.active(seeded.id), active = await base.state(seeded.id);
  await env.settings({ battlesEnabled: false, leaderboardEnabled: false, maintenance: true });
  await assert.rejects(battleRoute(new Request(env.env.APP_ORIGIN + '/api/battles/checkpoint', { method: 'POST' }),
    '/api/battles/checkpoint', { checkpoint: submit(battle), expectedRevision: active.revision, idempotencyKey: crypto.randomUUID() },
    { repository: base, auth, now: env.now, config: { maintenance: true }, settings: await base.settings() }),
  error => error.code === 'BATTLE_RELEASE_CLOSED' && error.status === 409);
  const body = { battleId: battle.battleId, expectedRevision: active.revision, idempotencyKey: crypto.randomUUID() };
  const response = await battleRoute(new Request(env.env.APP_ORIGIN + '/api/battles/abandon', { method: 'POST' }),
    '/api/battles/abandon', body, { repository: base, auth, now: env.now, config: { maintenance: true }, settings: await base.settings() });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).battle.summary.outcome, 'retreated');
  assert.equal(await repository.active(seeded.id), null);
  assert.equal((await base.state(seeded.id)).state.campaign.money, active.state.campaign.money);
  assert.equal((await repository.rankings('campaign', seeded.id)).myScore, null);
});
