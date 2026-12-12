import test from 'node:test';
import assert from 'node:assert/strict';
import { localPlayerCanary, CANARY_TIME } from './helpers/player-canary-env.mjs';
import { BATTLE_VERIFICATION, battleAvailability } from '../server/battleMetadata.js';
import { publicBattleReleaseId, PUBLIC_BATTLE_BUDGET } from '../server/battleReleasePolicy.js';
import { RESOURCE_POLICY_DEFAULTS } from '../server/resourcePolicy.js';

const release = publicBattleReleaseId(BATTLE_VERIFICATION);
const production = { ENVIRONMENT: 'production', BETA_ONLY: 'false', REGISTRATION_OPEN: 'true',
  PLAYER_BATTLE_EXECUTION_MODE: 'durable-object', PLAYER_REPLAY_MODE: 'direct', PUBLIC_BATTLE_RELEASE: release,
  BATTLES_ENABLED: 'true', LEADERBOARD_ENABLED: 'true', PLAYER_BATTLE_CANARY_ENABLED: 'false' };
const command = (revision, extra = {}) => ({ expectedRevision: revision, idempotencyKey: crypto.randomUUID(), ...extra });
const checkpoint = battle => ({ battleId: battle.battleId, rulesetVersion: battle.rulesetVersion,
  ownershipEpoch: battle.ownershipEpoch, sequence: battle.checkpoint.sequence + 1,
  fromTick: battle.checkpoint.tick, toTick: battle.checkpoint.tick + 120, commands: [] });
const success = result => { assert.equal(result.status, 200, result.text); return result.value; };
async function settings(env, changes) {
  await env.db.prepare('UPDATE game_configuration SET value_json=json_patch(value_json,?),revision=revision+1 WHERE id=1')
    .bind(JSON.stringify(changes)).run();
}
async function environment() {
  const env = await localPlayerCanary({ env: production });
  await settings(env, { battlesEnabled: true, leaderboardEnabled: true, maintenance: false, budgetLevel: 'normal' });
  return env;
}
async function complete(env, player) {
  const before = await player.record();
  const startBody = command(before.revision, { options: {} });
  success(await player.action('start', startBody));
  let now = (await env.stats()).now, lastBody, result;
  for (let i = 0; i < 100; i++) {
    const battle = await player.battle(); if (battle.status !== 'active') break;
    const row = await player.record(); await env.control({ now: now += 2000 });
    lastBody = command(row.revision, { checkpoint: checkpoint(battle) });
    result = success(await player.action('checkpoint', lastBody));
  }
  assert.equal(result.battle.summary.outcome, 'clear');
  return { before, startBody, lastBody, result };
}

test('public availability needs the exact reviewed release, private DO capacity and both policy layers', () => {
  const config = { environment: 'production', configured: true, onlineEnabled: true, battlesEnabled: true, leaderboardEnabled: true,
    publicBattleRelease: release, playerBattleExecutionMode: 'durable-object', playerReplayMode: 'direct', battleServiceConfigured: true };
  const policy = { battlesEnabled: true, leaderboardEnabled: true, budgetLevel: 'normal', maintenance: false };
  assert.equal(battleAvailability(config, policy).available, true);
  for (const change of [{ publicBattleRelease: '' }, { publicBattleRelease: release + '-different-kernel' }, { environment: 'development' },
    { configured: false }, { onlineEnabled: false }, { battlesEnabled: false }, { maintenance: true },
    { playerBattleExecutionMode: 'direct' }, { playerReplayMode: 'durable-object' }, { battleServiceConfigured: false }])
    assert.equal(battleAvailability({ ...config, ...change }, policy).available, false, JSON.stringify(change));
  for (const change of [{ battlesEnabled: false }, { maintenance: true }, { budgetLevel: 'reserve' },
    { budgetLevel: 'maintenance' }, { budgetLevel: 'unknown' }])
    assert.equal(battleAvailability(config, { ...policy, ...change }).available, false, JSON.stringify(change));
  assert.equal(battleAvailability({ ...config, leaderboardEnabled: false }, policy).leaderboard, false);
  assert.equal(battleAvailability(config, { ...policy, leaderboardEnabled: false }).leaderboard, false);
  assert.equal(battleAvailability({ ...config, leaderboardEnabled: false }, policy).available, true);
});

test('public HTTP through production-mode DO pays real replay rewards once and publishes only verified player rankings', { timeout: 90000 }, async t => {
  const env = await environment(); t.after(env.close);
  const first = await env.seed(), second = await env.seed({ subject: '900000002' }), legacy = await env.seed({ subject: '900000003' });
  const config = success(await first.request('/api/config'));
  assert.equal(config.features.battles, true); assert.equal(config.features.leaderboard, true);
  assert.equal(config.battleVerification.available, true);
  assert.equal(success(await first.request('/api/auth/session')).battleAccess?.canStart ?? false, false);
  const round = await complete(env, first);
  const after = await first.record();
  assert.equal(after.state.campaign.wave, 2); assert.equal(after.state.campaign.total_zombies_killed, 3);
  assert.equal(after.state.campaign.money, round.before.state.campaign.money + round.result.result.waveLoot.money);
  const repeated = await Promise.all([first.action('checkpoint', round.lastBody), first.action('checkpoint', round.lastBody)]);
  assert.ok(repeated.every(result => success(result).replayed === true));
  assert.deepEqual(await first.record(), after);
  await complete(env, second);
  await env.db.prepare("INSERT INTO leaderboard(player_id,category,score,verified,updated_at) VALUES (?,'campaign',999999,0,?)")
    .bind(legacy.id, CANARY_TIME).run();
  const rankings = success(await first.request('/api/leaderboard?category=campaign'));
  assert.equal(rankings.myScore, 1); assert.equal(rankings.me.bestWave, 2);
  assert.deepEqual(rankings.leaderboard.map(row => row.playerId), [first.id, second.id].sort());
  for (const [i, row] of rankings.leaderboard.entries()) {
    assert.equal(row.rank, i + 1); assert.equal(row.score, 1); assert.equal(row.proof.outcome, 'clear');
    assert.equal(row.proof.kernelHash, BATTLE_VERIFICATION.kernelHash);
  }
  await env.db.prepare("UPDATE players SET status='suspended' WHERE id=?").bind(second.id).run();
  assert.deepEqual(success(await first.request('/api/leaderboard')).leaderboard.map(row => row.playerId), [first.id]);
  const stats = await env.stats();
  assert.equal(stats.calls, 0, 'public replay uses no nested helper');
  assert.ok(stats.frontMetrics.filter(row => row.route.startsWith('/api/battles/') || row.route === '/api/leaderboard')
    .every(row => row.rowsRead === 0 && row.rowsWritten === 0));
  const mutations = stats.serviceRows.filter(row => row.rowsWritten > 0 && row.route.startsWith('/api/battles/'));
  t.diagnostic(JSON.stringify({ evidence: 'local full public HTTP + DO + D1, two real starter waves', mutations: mutations.length,
    maxReads: Math.max(...mutations.map(row => row.rowsRead)), maxWrites: Math.max(...mutations.map(row => row.rowsWritten)),
    totalReads: mutations.reduce((sum, row) => sum + row.rowsRead, 0), totalWrites: mutations.reduce((sum, row) => sum + row.rowsWritten, 0) }));
});

test('independent environment and D1 stops close public routes before new state or rankings are written', { timeout: 90000 }, async t => {
  const env = await environment(); t.after(env.close); const player = await env.seed(), before = await player.record();
  for (const change of [{ PUBLIC_BATTLE_RELEASE: '' }, { PUBLIC_BATTLE_RELEASE: release + '-old' },
    { PLAYER_BATTLE_EXECUTION_MODE: 'direct' }, { PLAYER_REPLAY_MODE: 'durable-object' },
    { BATTLES_ENABLED: 'false' }, { MAINTENANCE: 'true' }, { PLAYER_BATTLE_SERVICE_MISSING: true }]) {
    await env.control({ env: change });
    assert.equal(success(await player.request('/api/config')).features.battles, false);
    assert.equal((await player.action('start', command(0, { options: {} }))).status, 503);
    assert.deepEqual(await player.record(), before);
    await env.control({ env: { ...production, MAINTENANCE: 'false', PLAYER_BATTLE_SERVICE_MISSING: false } });
  }
  for (const change of [{ battlesEnabled: false }, { maintenance: true }, { budgetLevel: 'reserve' }]) {
    await settings(env, change);
    assert.equal((await player.action('start', command(0, { options: {} }))).status, 503);
    assert.deepEqual(await player.record(), before);
    await settings(env, { battlesEnabled: true, maintenance: false, budgetLevel: 'normal' });
  }
  assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM leaderboard').first()).n, 0);
});

test('closing or revoking after public compute reservation prevents settlement and preserves recovery', { timeout: 90000 }, async t => {
  for (const mode of ['public-close-before-commit', 'public-revoke-before-commit']) await t.test(mode, async () => {
    const env = await environment(); t.after(env.close); const player = await env.seed();
    success(await player.action('start', command(0, { options: {} })));
    const before = await player.record(), battle = await player.battle();
    await env.control({ now: CANARY_TIME + 2000, mode });
    const body = command(before.revision, { checkpoint: checkpoint(battle) });
    const denied = await player.action('checkpoint', body);
    assert.equal(denied.value.error.code, mode === 'public-close-before-commit' ? 'BATTLE_RELEASE_CHANGED' : 'SESSION_EXPIRED');
    assert.deepEqual(await player.record(), before); assert.deepEqual(await player.battle(), battle);
    assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE player_id=?').bind(player.id).first()).n, 1);
    assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM leaderboard WHERE player_id=?').bind(player.id).first()).n, 0);
    if (mode === 'public-close-before-commit') {
      await env.control({ mode: null });
      assert.equal((await player.action('checkpoint', body)).value.error.code, 'BATTLE_RELEASE_CLOSED');
      assert.equal(success(await player.action('abandon', command(before.revision, { battleId: battle.battleId }))).battle.summary.outcome, 'retreated');
    }
  });
});

test('public challenge entry, verified checkpoint rewards, ranking and exit share the same persistent account', { timeout: 90000 }, async t => {
  const env = await environment(); t.after(env.close); const player = await env.seed({ towers: 0 });
  const before = await player.record();
  success(await player.action('challenge-start', command(before.revision, { challengeId: 'no_upgrade' })));
  for (let slot = 0; slot < 3; slot++) {
    const current = await player.record();
    success(await player.request('/api/commands', { body: command(current.revision, { command: 'placeTower', args: ['normal', slot] }) }));
  }
  const round = await complete(env, player), after = await player.record();
  assert.equal(round.result.result.challengeCleared.success, true);
  const clear = round.result.result.challengeCleared;
  assert.equal(after.state.campaign.money, before.state.campaign.money + clear.rewardMoney);
  assert.equal(after.state.campaign.challenge_progress.no_upgrade, 1);
  const ranks = success(await player.request('/api/leaderboard?category=challenge:no_upgrade:1'));
  assert.equal(ranks.myScore, clear.score); assert.equal(ranks.me.challengeLevel, 1);
  assert.equal(ranks.me.proof.outcome, 'clear'); assert.equal(ranks.leaderboard.length, 1);
  assert.equal(success(await player.request('/api/leaderboard?category=campaign')).leaderboard.length, 0);
  assert.equal(success(await player.action('checkpoint', round.lastBody)).replayed, true);
  assert.deepEqual(await player.record(), after);
  success(await player.action('challenge-exit', command(after.revision)));
  const exited = await player.record();
  assert.equal(exited.state.challenge, null); assert.equal(exited.state.campaign.money, after.state.campaign.money);
});

test('public replay budgets bound failed computation while receipts and abandon remain recoverable', { timeout: 90000 }, async t => {
  const env = await environment(); t.after(env.close); const player = await env.seed();
  const startBody = command(0, { options: {} }); success(await player.action('start', startBody));
  const before = await player.record(), battle = await player.battle();
  const day = new Date(CANARY_TIME).toISOString().slice(0, 10);
  await env.control({ now: CANARY_TIME + 2000 });
  const attemptsBefore = (await env.db.prepare('SELECT count FROM quota_counters WHERE key=?').bind('player-replay:day:' + day).first()).count;
  const forged = checkpoint(battle); forged.commands = [{ tick: forged.fromTick + 1, kind: 'speed', speed: 999 }];
  assert.equal((await player.action('checkpoint', command(before.revision, { checkpoint: forged }))).status, 400);
  assert.equal((await env.db.prepare('SELECT count FROM quota_counters WHERE key=?').bind('player-replay:day:' + day).first()).count, attemptsBefore + 1);
  assert.deepEqual(await player.record(), before);
  await env.db.prepare('UPDATE quota_counters SET count=? WHERE key=?')
    .bind(PUBLIC_BATTLE_BUDGET.globalAttemptsPerDay, 'player-replay:day:' + day).run();
  const denied = await player.action('checkpoint', command(before.revision, { checkpoint: checkpoint(battle) }));
  assert.equal(denied.status, 429); assert.equal(denied.value.error.code, 'PLAYER_REPLAY_BUDGET');
  assert.deepEqual(await player.record(), before);
  assert.equal(success(await player.action('start', startBody)).replayed, true);
  const closed = success(await player.action('abandon', command(before.revision, { battleId: battle.battleId })));
  assert.equal(closed.battle.summary.outcome, 'retreated');
  assert.equal((await player.record()).state.campaign.money, before.state.campaign.money);
  assert.equal((await env.db.prepare('SELECT count FROM quota_counters WHERE key=?').bind('player-replay:day:' + day).first()).count,
    PUBLIC_BATTLE_BUDGET.globalAttemptsPerDay);
});

test('public checkpoints keep bounded receipts and include pruning in full-route D1 cost', { timeout: 90000 }, async t => {
  const env = await environment(); t.after(env.close); const player = await env.seed();
  const started = command(0, { options: {} }); success(await player.action('start', started));
  const battle = await player.battle(); battle.playerRevision = 512;
  await env.db.batch([
    env.db.prepare(`WITH RECURSIVE n(x) AS (SELECT 2 UNION ALL SELECT x+1 FROM n WHERE x<512)
      INSERT INTO transactions(id,player_id,idempotency_key,intent_hash,command,base_revision,result_revision,result_json,created_at)
      SELECT 'history-'||x,?,'history-key-'||x,'fixture','fixture:history',x-1,x,'{}',? FROM n`).bind(player.id, CANARY_TIME - 120000),
    env.db.prepare('UPDATE player_state SET revision=512 WHERE player_id=?').bind(player.id),
    env.db.prepare('UPDATE battle_sessions SET account_revision=512,snapshot_json=? WHERE id=?').bind(JSON.stringify(battle), battle.battleId),
  ]);
  await env.control({ now: CANARY_TIME + 2000 });
  const body = command(512, { checkpoint: checkpoint(battle) }); success(await player.action('checkpoint', body));
  assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE player_id=?').bind(player.id).first()).n, 512);
  assert.equal((await player.record()).revision, 513);
  const retained = (await env.stats()).serviceRows.at(-1);
  assert.equal(retained.route, '/api/battles/checkpoint');
  assert.equal(retained.status, 200); assert.ok(retained.rowsWritten > 0);
  const after = await player.record();
  assert.equal((await player.action('start', started)).value.error.code, 'REVISION_CONFLICT');
  assert.deepEqual(await player.record(), after, 'pruned start cannot create another battle or reward');
  assert.equal(success(await player.action('checkpoint', body)).replayed, true);
  assert.deepEqual(await player.record(), after);
  t.diagnostic(JSON.stringify({ evidence: 'local full public HTTP + DO + D1 with 512 retained receipts',
    rowsRead: retained.rowsRead, rowsWritten: retained.rowsWritten }));
});

test('configured replay ceilings are authoritative while pending larger batches and recovery remain valid', { timeout: 90000 }, async t => {
  const env=await environment();t.after(env.close);const player=await env.seed();
  const before=await player.record();
  assert.equal(success(await player.request('/api/status')).resourcePolicy.checkpointTicks,600);
  await settings(env,{resourcePolicy:{checkpointTicks:600}});
  for (const path of ['/api/config','/api/status']) {
    const invalid=await player.request(path);assert.equal(invalid.status,503);assert.equal(invalid.value.error.code,'RESOURCE_POLICY_INVALID');
  }
  assert.equal((await player.action('start',command(0,{options:{}}))).value.error.code,'RESOURCE_POLICY_INVALID');
  assert.deepEqual(await player.record(),before);
  const policy={...RESOURCE_POLICY_DEFAULTS,checkpointTicks:300,globalAttemptsPerDay:100,playerAttemptsPerDay:20,playerAttemptsPerMinute:5};
  await settings(env,{resourcePolicy:policy});
  const config=success(await player.request('/api/config'));
  assert.equal(config.battleVerification.checkpointTicks,300);
  assert.equal(config.battleVerification.maxTicksPerCheckpoint,600);
  assert.equal(success(await player.request('/api/status')).resourcePolicy.globalAttemptsPerDay,100);
  success(await player.action('start',command(0,{options:{}})));
  const first=await player.battle(),record=await player.record();
  await settings(env,{resourcePolicy:{...policy,checkpointTicks:120}});
  await env.control({now:CANARY_TIME+10000});
  const pending={...checkpoint(first),toTick:600};
  success(await player.action('checkpoint',command(record.revision,{checkpoint:pending})));
  const current=await player.record(),battle=await player.battle(),day=new Date(CANARY_TIME).toISOString().slice(0,10);
  const minute='player-replay:minute:'+player.id+':'+Math.floor((CANARY_TIME+10000)/60000);
  await env.db.prepare('UPDATE quota_counters SET count=5 WHERE key=?').bind(minute).run();
  const denied=await player.action('checkpoint',command(current.revision,{checkpoint:checkpoint(battle)}));
  assert.equal(denied.value.error.code,'PLAYER_REPLAY_BUDGET');assert.deepEqual(await player.record(),current);
  await env.db.prepare('UPDATE quota_counters SET count=100 WHERE key=?').bind('player-replay:day:'+day).run();
  const resumed=success(await player.action('resume',command(current.revision,{battleId:battle.battleId})));
  assert.equal(resumed.battle.status,'active');
  const stopped=success(await player.action('abandon',command(resumed.revision,{battleId:battle.battleId})));
  assert.equal(stopped.battle.summary.outcome,'retreated');
  assert.equal((await player.record()).state.campaign.money,current.state.campaign.money);
});

test('a new verified clear replaces an unverified legacy score instead of promoting its number', { timeout: 90000 }, async t => {
  const env=await environment();t.after(env.close);const player=await env.seed();
  await env.db.prepare("INSERT INTO leaderboard(player_id,category,score,verified,updated_at) VALUES (?,'campaign',999999,0,?)")
    .bind(player.id,CANARY_TIME).run();
  await complete(env,player);
  const ranking=success(await player.request('/api/leaderboard?category=campaign'));
  assert.equal(ranking.myScore,1);assert.equal(ranking.me.proof.outcome,'clear');
});
