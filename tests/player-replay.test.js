import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { localPlayerReplay, REPLAY_TIME } from './helpers/player-replay-env.mjs';
import * as metadata from '../server/battleMetadata.js';
import * as core from '../server/battle.js';
import { PLAYER_REPLAY, encode, limit, readBounded } from '../server/playerReplayProtocol.js';
import { callPlayerReplay } from '../server/playerReplay.js';
import { canonical } from '../server/security.js';
import { TOWER_TYPES, MAX_TOWER_LEVEL } from '../scr/data/towerTypes.js';
import { assertPlayerReleaseContract } from '../scripts/player-release-contract.mjs';

const body = (revision, extra = {}) => ({ expectedRevision: revision, idempotencyKey: crypto.randomUUID(), ...extra });
const checkpoint = (session, commands = [], ticks = 120) => ({ battleId: session.battleId, rulesetVersion: session.rulesetVersion,
  ownershipEpoch: session.ownershipEpoch, sequence: session.checkpoint.sequence + 1,
  fromTick: session.checkpoint.tick, toTick: session.checkpoint.tick + ticks, commands });
const success = response => { assert.equal(response.status, 200, response.text); return response.value; };
const receipts = async (env, player) => (await env.db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE player_id=?').bind(player.id).first()).n;

test('private metadata equals the pinned core and source release preserves private runtime boundaries', async () => {
  assert.deepEqual(metadata.BATTLE_VERIFICATION, core.BATTLE_VERIFICATION);
  assert.deepEqual(metadata.BATTLE_LIMITS, core.BATTLE_LIMITS);
  assert.equal(metadata.BATTLE_VERIFICATION.available, false);
  assert.deepEqual(metadata.battleAvailability({ onlineEnabled: true, battlesEnabled: true }, { battlesEnabled: true }),
    core.battleAvailability({ onlineEnabled: true, battlesEnabled: true }, { battlesEnabled: true }));
  const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
  assert.equal(config.main, 'worker/player-production.mjs');
  assert.deepEqual(config.durable_objects.bindings, [{ name: 'PLAYER_BATTLE_SERVICE', class_name: 'PlayerBattleService' }]);
  assert.deepEqual(config.migrations, [{ tag: 'player-battle-service-v1', new_sqlite_classes: ['PlayerBattleService'] }]);
  assert.equal(config.env.development.main, 'server/index.js');
  assert.equal(config.env.development.durable_objects, undefined); assert.equal(config.env.development.migrations, undefined);
  assert.equal(config.env.staging.main, 'worker/player-staging.mjs');
  assert.deepEqual(config.env.staging.durable_objects.bindings, [
    { name: 'PLAYER_REPLAY', class_name: 'PlayerReplayHelper' },
    { name: 'PLAYER_BATTLE_SERVICE', class_name: 'PlayerBattleService' },
  ]);
  assert.deepEqual(config.env.staging.migrations, [
    { tag: 'player-replay-v1', new_sqlite_classes: ['PlayerReplayHelper'] },
    { tag: 'player-battle-service-v1', new_sqlite_classes: ['PlayerBattleService'] },
  ]);
  assert.deepEqual(assertPlayerReleaseContract(config), { production: 'public', staging: 'public', development: 'closed' });
  for (const vars of [config.vars, config.env.development.vars]) {
    assert.equal(vars.PLAYER_REPLAY_MODE || 'direct', 'direct');
  }
  assert.equal(config.env.development.vars.PLAYER_BATTLE_EXECUTION_MODE || 'direct', 'direct');
  assert.equal(config.vars.PLAYER_BATTLE_EXECUTION_MODE, 'durable-object');
  assert.equal(config.env.staging.vars.PLAYER_REPLAY_MODE, 'direct');
  assert.equal(config.env.staging.vars.PLAYER_BATTLE_EXECUTION_MODE, 'durable-object');
  const source = await readFile(new URL('../server/playerReplayHelper.js', import.meta.url), 'utf8');
  assert.match(source, /import\('\.\/battle\.js'\)/);
  assert.doesNotMatch(source, /\.DB\b|\.storage\b|\.put\(|\.getRandomValues\(|rewardRandom\s*:/);
  assert.doesNotMatch(await readFile(new URL('../server/index.js', import.meta.url), 'utf8'), /from '\.\/battle\.js'/);
});

test('actual workerd front + private DO + D1: real starter settlement, exact direct parity and lost receipt recovery', { timeout: 90000 }, async t => {
  // Explicit internal ranking fixture; never a public gate override.
  const env = await localPlayerReplay({ rankingsAllowed: true }); t.after(env.close); const player = await env.seed();
  const forbidden = await player.request('/api/battles/start', { body: body(0, { options: {} }) });
  assert.equal(forbidden.status, 503); assert.equal(forbidden.value.error.code, 'BATTLE_VERIFICATION_UNAVAILABLE');
  for (const headers of [{ Cookie: '' }, { 'X-CSRF-Token': 'wrong' }, { 'X-Player-ID': 'wrong' }, { Origin: 'https://evil.example' }]) {
    const rejected = await player.action('start', body(0, { options: {} }), { headers });
    assert.ok([401, 403, 409].includes(rejected.status));
  }
  for (const options of [null, false, 0, '']) {
    const rejected = await player.action('start', body(0, { options }));
    assert.equal(rejected.status, 400); assert.equal(rejected.value.error.code, 'INVALID_BATTLE_OPTIONS');
  }
  assert.equal((await env.stats()).calls, 0);
  const startBody = body(0, { options: {} }), start = success(await player.action('start', startBody));
  assert.equal(start.revision, 1); assert.equal(start.battle.status, 'active');
  assert.equal(JSON.stringify(start).includes('settlementTickets'), false);
  assert.ok(start.battle.setup.enemies.every(group => !Object.hasOwn(group, 'loot') && !Object.hasOwn(group, 'killed')));
  const stats = await env.stats(), wire = JSON.stringify(stats.lastWire.body);
  for (const secret of [player.tokenHash, player.token, player.csrf, 'ownerSessionId', 'Cookie', 'csrfToken']) assert.equal(wire.includes(secret), false, secret);
  assert.deepEqual(stats.lastWire.headers, ['content-type']);
  assert.equal(stats.lastWire.body.account.campaign.id, player.id);
  assert.equal(success(await player.action('start', startBody)).replayed, true);
  assert.equal((await env.stats()).calls, 1);
  const changedIntent = await player.action('start', { ...startBody, options: { practice: true } });
  assert.equal(changedIntent.value.error.code, 'IDEMPOTENCY_CONFLICT'); assert.equal((await env.stats()).calls, 1);
  let now = REPLAY_TIME, lastBody, terminal;
  for (let i = 0; i < 80; i++) {
    const previous = await player.battle(), record = await player.record();
    if (previous.session.status === 'completed') break;
    now += 2000; await env.setTime(now);
    lastBody = body(record.revision, { checkpoint: checkpoint(previous.session) });
    const response = await player.action('checkpoint', lastBody, { mode: 'response-loss' });
    assert.equal(response.status, 503, 'lost HTTP response follows a committed mutation');
    const current = await player.record(), session = (await player.battle()).session;
    const input = (await env.stats()).lastWire.body;
    const reference = await env.reference(input);
    assert.deepEqual(current.state, reference.nextState, 'unchanged direct core in the same actual workerd engine');
    assert.deepEqual(session.kernel, reference.delta.kernel); assert.deepEqual(session.summary, reference.delta.summary);
    assert.deepEqual(session.settlementTickets, previous.session.settlementTickets);
    const beforeCalls = (await env.stats()).calls;
    terminal = success(await player.action('checkpoint', lastBody));
    assert.equal(terminal.replayed, true); assert.equal(terminal.revision, current.revision);
    assert.equal((await env.stats()).calls, beforeCalls);
  }
  const final = await player.record();
  assert.equal((await player.battle()).session.summary.outcome, 'clear');
  assert.equal(final.state.campaign.wave, 2); assert.equal(final.state.campaign.total_zombies_killed, 3);
  assert.equal(final.state.campaign.money, 100 + terminal.result.waveLoot.money);
  assert.equal((await env.db.prepare('SELECT score FROM leaderboard WHERE player_id=? AND category=?').bind(player.id, 'campaign').first()).score, 1);
  assert.equal(await receipts(env, player), final.revision);
  const renamed = success(await player.request('/api/commands', { body: body(final.revision, { command: 'renamePlayer', args: ['หลังจบรอบ'] }) }));
  const recovered = success(await player.action('checkpoint', lastBody));
  assert.equal(recovered.revision, renamed.revision, 'a receipt returns latest D1 state, never stale helper state');
  assert.equal(recovered.state.playerData.name, 'หลังจบรอบ');
});

test('private helper accepts 600-tick batches with exact play-time arithmetic and rejects a forged short-span clock', { timeout: 90000 }, async t => {
  const env = await localPlayerReplay(); t.after(env.close);
  for (const speedChanges of [[], [{ tick: 1, kind: 'speed', speed: 2 }],
    [{ tick: 201, kind: 'speed', speed: 2 }, { tick: 401, kind: 'speed', speed: 1 }]]) {
    await env.setTime(REPLAY_TIME);
    const player = await env.seed({ mutate: state => {
      state.campaign.total_play_time = 123.123456789;
      state.campaign.prestige_level = 1;
    } });
    success(await player.action('start', body(0, { options: {} })));
    const session = (await player.battle()).session;
    await env.setTime(REPLAY_TIME + 10000);
    const request = body(1, { checkpoint: checkpoint(session, speedChanges, 600) });
    const reply = success(await player.action('checkpoint', request));
    const current = await player.record(), saved = (await player.battle()).session;
    assert.equal(saved.checkpoint.tick, 600);
    const reference = await env.reference((await env.stats()).lastWire.body);
    assert.deepEqual(current.state, reference.nextState);
    assert.deepEqual(saved.summary, reference.delta.summary);
    assert.ok(current.state.campaign.total_play_time > player.state.campaign.total_play_time + 2);
    assert.equal(success(await player.action('checkpoint', request)).replayed, true);
    assert.equal((await player.record()).revision, reply.revision);
    const prior = await player.record();
    await env.setTime(REPLAY_TIME + 12000);
    const forged = await player.action('checkpoint', body(prior.revision, {
      checkpoint: checkpoint(saved, [{ tick: 601, kind: 'speed', speed: 1 }], 1),
    }), { mode: 'bad-elapsed-span' });
    assert.equal(forged.status, 503, forged.text);
    assert.deepEqual(await player.record(), prior);
    assert.equal((await player.battle()).session.checkpoint.tick, 600);
  }
});

test('revocation, suspension, expiry, epoch/owner/lease races during the actual helper wait never commit economy', { timeout: 90000 }, async t => {
  const env = await localPlayerReplay(); t.after(env.close);
  for (const mode of ['revoke', 'suspend', 'expire-session', 'expire-battle', 'epoch-race', 'owner-race', 'lease-race']) {
    await env.setTime(REPLAY_TIME); const player = await env.seed();
    success(await player.action('start', body(0, { options: {} })));
    const prior = await player.record(), session = (await player.battle()).session;
    await env.setTime(REPLAY_TIME + 2000);
    const response = await player.action('checkpoint', body(1, { checkpoint: checkpoint(session) }), { mode });
    assert.ok([401, 409].includes(response.status), mode + ': ' + response.text);
    assert.deepEqual(await player.record(), prior, mode + ': no state/wallet/revision write');
    assert.equal(await receipts(env, player), 1);
    assert.equal((await env.db.prepare("SELECT COUNT(*) AS n FROM leaderboard WHERE player_id=?").bind(player.id).first()).n, 0);
    if (mode === 'expire-battle') {
      const calls = (await env.stats()).calls;
      const abandoned = success(await player.action('abandon', body(1, { battleId: session.battleId })));
      assert.equal(abandoned.battle.status, 'completed'); assert.equal((await env.stats()).calls, calls);
    }
  }
  const player = await env.seed(); await env.setTime(REPLAY_TIME);
  const result = await player.action('start', body(0, { options: {} }), { mode: 'expire-battle' });
  assert.equal(result.value.error.code, 'BATTLE_EXPIRED'); assert.equal(await receipts(env, player), 0);
});

test('invalid/lost helper responses consume one bounded attempt and never become committed account data', { timeout: 90000 }, async t => {
  const env = await localPlayerReplay(); t.after(env.close);
  for (const mode of ['helper-loss', 'bad-binding', 'bad-player', 'bad-wallet', 'bad-extra', 'bad-marker', 'bad-reference', 'bad-version', 'bad-result', 'oversize-response']) {
    const player = await env.seed(), before = await player.record(), payload = body(0, { options: {} });
    const calls = (await env.stats()).calls;
    const failed = await player.action('start', payload, { mode });
    assert.equal(failed.status, 503, mode + ': ' + failed.text);
    assert.equal((await env.stats()).calls, calls + 1, 'no automatic retry/fallback');
    assert.deepEqual(await player.record(), before); assert.equal(await receipts(env, player), 0);
    const retry = success(await player.action('start', payload)); assert.equal(retry.revision, 1);
    const session = (await player.battle()).session, record = await player.record();
    await env.setTime(REPLAY_TIME + 2000);
    const wrongDelta = await player.action('checkpoint', body(1, { checkpoint: checkpoint(session) }), { mode: 'bad-immutable' });
    assert.equal(wrongDelta.status, 503); assert.deepEqual(await player.record(), record);
    await env.setTime(REPLAY_TIME);
  }
});

test('concurrent same-key starts settle once; start account revision race and checkpoint response loss preserve D1 truth', { timeout: 90000 }, async t => {
  const env = await localPlayerReplay(); t.after(env.close);
  const player = await env.seed(), payload = body(0, { options: {} });
  const paired = await Promise.all([player.action('start', payload, { mode: 'pair' }), player.action('start', payload, { mode: 'pair' })]);
  for (const result of paired) success(result);
  assert.equal(paired[0].value.battle.battleId, paired[1].value.battle.battleId);
  assert.equal(paired.filter(result => result.value.replayed).length, 1);
  assert.equal(await receipts(env, player), 1); assert.equal((await env.stats()).calls, 2);
  const prior = await player.record(), saved = (await player.battle()).session;
  await env.setTime(REPLAY_TIME + 2000);
  const step = body(1, { checkpoint: checkpoint(saved) });
  assert.equal((await player.action('checkpoint', step, { mode: 'helper-loss' })).status, 503);
  assert.deepEqual(await player.record(), prior); assert.deepEqual((await player.battle()).session, saved);
  success(await player.action('checkpoint', step));
  assert.deepEqual((await player.battle()).session.settlementTickets, saved.settlementTickets);
  assert.equal(await receipts(env, player), 2);

  await env.setTime(REPLAY_TIME); const raced = await env.seed();
  const rejected = await raced.action('start', body(0, { options: {} }), { mode: 'revision-race' });
  assert.equal(rejected.value.error.code, 'REVISION_CONFLICT');
  const record = await raced.record(); assert.equal(record.revision, 1); assert.equal(record.state.campaign.name, 'another-tab');
  assert.equal(record.state.campaign.money, raced.state.campaign.money); assert.equal(await raced.battle(), null);
  assert.equal(await receipts(env, raced), 1);
  assert.equal((await env.db.prepare('SELECT command FROM transactions WHERE player_id=?').bind(raced.id).first()).command, 'renamePlayer');
});

test('ongoing proposals cannot jump progression, play time, noncombat rewards or an inactive challenge campaign', { timeout: 90000 }, async t => {
  const env = await localPlayerReplay(); t.after(env.close);
  for (const challenge of [null, 'no_upgrade']) {
    await env.setTime(REPLAY_TIME); const player = await env.seed({ challenge });
    success(await player.action('start', body(0, { options: {} })));
    const prior = await player.record(), session = (await player.battle()).session;
    await env.setTime(REPLAY_TIME + 2000);
    const modes = challenge ? ['bad-challenge-campaign'] : ['bad-wave', 'bad-time', 'bad-diamonds', 'bad-inventory', 'bad-modules', 'bad-claim'];
    for (const mode of modes) {
      const rejected = await player.action('checkpoint', body(1, { checkpoint: checkpoint(session) }), { mode });
      assert.equal(rejected.status, 503, mode + ': ' + rejected.text);
      assert.deepEqual(await player.record(), prior); assert.equal(await receipts(env, player), 1);
    }
    success(await player.action('checkpoint', body(1, { checkpoint: checkpoint(session) })));
  }
});

test('a same-key winner between initial reads and dispatch recovers its receipt without masking expiry or intent', { timeout: 90000 }, async t => {
  const env = await localPlayerReplay(); t.after(env.close);
  for (const mode of ['early-active-race', 'reservation-receipt-race', 'early-revoke', 'early-wrong-intent']) {
    const player = await env.seed(), calls = (await env.stats()).calls;
    const result = await player.action('start', body(0, { options: {} }), { mode });
    if (mode === 'early-revoke') assert.equal(result.value.error.code, 'SESSION_EXPIRED');
    else if (mode === 'early-wrong-intent') assert.equal(result.value.error.code, 'IDEMPOTENCY_CONFLICT');
    else { success(result); assert.equal(result.value.replayed, true); assert.equal(result.value.revision, 1); }
    assert.equal((await env.stats()).calls, calls + 1, 'only winner invokes helper');
    assert.equal(await receipts(env, player), 1); assert.equal((await player.record()).revision, 1);
  }
});

test('challenge clear and boss practice use the complete player result schema without fake awards or ranking', { timeout: 90000 }, async t => {
  // Explicit internal ranking fixture; never a public gate override.
  const env = await localPlayerReplay({ rankingsAllowed: true }); t.after(env.close);
  for (const practice of [false, true]) {
    await env.setTime(REPLAY_TIME);
    const player = await env.seed(practice ? { mutate: state => {
      state.campaign.wave = state.campaign.best_wave = state.campaign.run_best_wave = 11;
      state.campaign.claimed_first_clears['10'] = true;
      // Server-owned advanced account fixture; no imported client save or
      // modified combat rule is used to shorten a real boss practice replay.
      for (const tower of state.campaign.placed_towers) {
        tower.type = 'normal_evo1'; tower.level = TOWER_TYPES[tower.type].maxLevel || MAX_TOWER_LEVEL;
      }
    } } : { challenge: 'no_upgrade' });
    const start = success(await player.action('start', body(0, { options: practice ? { practice: true, practiceStage: 10 } : {} })));
    assert.equal(start.battle.mode, practice ? 'practice' : 'challenge');
    let ended, now = REPLAY_TIME;
    for (let i = 0; i < 45; i++) {
      const prior = await player.battle(); if (prior.session.status === 'completed') break;
      now += 2000; await env.setTime(now);
      ended = success(await player.action('checkpoint', body((await player.record()).revision, { checkpoint: checkpoint(prior.session) })));
    }
    assert.equal(ended.battle.summary.outcome, 'clear');
    const record = await player.record();
    if (practice) {
      assert.equal(ended.result.practice, true); assert.equal(record.state.campaign.wave, 11);
      assert.equal(ended.result.firstClearDiamonds, 0); assert.equal(ended.result.rewardDiamonds, 2);
      assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM leaderboard WHERE player_id=?').bind(player.id).first()).n, 0);
    } else {
      assert.equal(ended.result.challengeCleared.success, true);
      assert.equal(record.state.campaign.challenge_progress.no_upgrade, 1);
      assert.equal(record.state.campaign.money, player.state.campaign.money + ended.result.challengeCleared.rewardMoney);
      assert.equal((await env.db.prepare('SELECT score FROM leaderboard WHERE player_id=?').bind(player.id).first()).score, ended.result.challengeCleared.score);
    }
  }
});

test('old-ruleset and oversized persisted snapshots fail before dispatch, but owned abandon remains available', { timeout: 90000 }, async t => {
  const env = await localPlayerReplay(); t.after(env.close);
  for (const corruption of ['old', 'kernel', 'session']) {
    const player = await env.seed(); success(await player.action('start', body(0, { options: {} })));
    const saved = (await player.battle()).session, modified = structuredClone(saved);
    if (corruption === 'old') modified.rulesetVersion = modified.kernel.rulesetVersion = 'survival-s2-online-alpha-1';
    else modified.kernel.graph.nodes.push({ type: 'Object', values: { extra: 'x'.repeat(corruption === 'session' ? 524288 : 262144) } });
    await env.db.prepare('UPDATE battle_sessions SET snapshot_json=? WHERE id=?').bind(JSON.stringify(modified), saved.battleId).run();
    const calls = (await env.stats()).calls, before = await player.record();
    const denied = await player.action('checkpoint', body(1, { checkpoint: checkpoint(modified) }));
    assert.ok([409, 503].includes(denied.status), denied.text);
    if (corruption === 'old') assert.equal(denied.value.error.code, 'BATTLE_RULESET_CHANGED');
    assert.equal((await env.stats()).calls, calls); assert.deepEqual(await player.record(), before);
    if (corruption !== 'session') {
      // Historical overflow beyond the entire existing persistence cap needs
      // operator repair; the adapter does not silently raise/truncate that cap.
      success(await player.action('abandon', body(1, { battleId: saved.battleId })));
      assert.equal((await env.stats()).calls, calls); assert.equal((await player.record()).state.campaign.money, before.state.campaign.money);
    }
  }
});

test('durable attempt cap is race safe and includes failed calls; committed receipts bypass the cap', { timeout: 90000 }, async t => {
  const env = await localPlayerReplay(); t.after(env.close); const player = await env.seed();
  const day = '2026-12-11', key = 'player-replay:day:' + day;
  await env.db.prepare('INSERT INTO quota_counters(key,count,last_event,expires_at) VALUES (?,1999,?,?)').bind(key, 'seed', REPLAY_TIME + 86400000).run();
  await env.db.prepare('INSERT INTO quota_counters(key,count,last_event,expires_at) VALUES (?,499,?,?)').bind('player-replay:player:' + player.id + ':' + day, 'seed', REPLAY_TIME + 86400000).run();
  await env.db.prepare('INSERT INTO quota_counters(key,count,last_event,expires_at) VALUES (?,59,?,?)').bind('player-replay:minute:' + player.id + ':' + Math.floor(REPLAY_TIME / 60000), 'seed', REPLAY_TIME + 120000).run();
  const payloads = Array.from({ length: 5 }, () => body(0, { options: {} }));
  const results = await Promise.all(payloads.map(payload => player.action('start', payload)));
  assert.equal(results.filter(value => value.status === 200).length, 1, JSON.stringify(results.map(value => [value.status, value.value?.error])));
  assert.equal((await env.stats()).calls, 1);
  assert.equal((await env.db.prepare('SELECT count FROM quota_counters WHERE key=?').bind(key).first()).count, 2000);
  const winner = results.findIndex(value => value.status === 200);
  assert.equal(success(await player.action('start', payloads[winner])).replayed, true);
  assert.equal((await env.stats()).calls, 1); assert.equal(await receipts(env, player), 1);
});

test('valid large progression maps and challenge rows survive; oversized account never reaches binding', { timeout: 90000 }, async t => {
  const env = await localPlayerReplay(); t.after(env.close);
  const player = await env.seed({ mutate: state => {
    state.campaign.claimed_first_clears = Object.fromEntries(Array.from({ length: 15000 }, (_, i) => [String((i + 1) * 5), true]));
    state.campaign.tower_research.normal = 25;
  } });
  assert.ok(Object.keys(player.state.campaign.claimed_first_clears).length > 512);
  assert.ok(new TextEncoder().encode(JSON.stringify(player.state)).length < PLAYER_REPLAY.accountBytes);
  success(await player.action('start', body(0, { options: {} })));
  const session = (await player.battle()).session; await env.setTime(REPLAY_TIME + 2000);
  success(await player.action('checkpoint', body(1, { checkpoint: checkpoint(session) })));
  assert.deepEqual((await player.record()).state.campaign.claimed_first_clears, player.state.campaign.claimed_first_clears);
  const oversized = await env.seed({ mutate: state => {
    // D1's historical CHECK counts characters, while the server deliberately
    // counts UTF-8 bytes. A legitimate Thai name/history combination can hit
    // this boundary without bypassing or disabling the real SQL constraint.
    state.campaign.name = 'ก'.repeat(16);
    for (const team of state.campaign.saved_teams.teams) team.name = 'ข'.repeat(24);
    let low = 10000, high = 30000;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      state.campaign.claimed_first_clears = Object.fromEntries(Array.from({ length: mid }, (_, i) => [String((i + 1) * 5), true]));
      if (JSON.stringify(state).length <= PLAYER_REPLAY.accountBytes) low = mid; else high = mid - 1;
    }
    state.campaign.claimed_first_clears = Object.fromEntries(Array.from({ length: low }, (_, i) => [String((i + 1) * 5), true]));
    assert.ok(JSON.stringify(state).length <= PLAYER_REPLAY.accountBytes);
    assert.ok(new TextEncoder().encode(JSON.stringify(state)).length > PLAYER_REPLAY.accountBytes);
  } });
  const calls = (await env.stats()).calls, before = await oversized.record();
  const failed = await oversized.action('start', body(0, { options: {} }));
  assert.equal(failed.status, 503); assert.equal((await env.stats()).calls, calls); assert.deepEqual(await oversized.record(), before);
  for (const challenge of ['one_tower', 'no_upgrade', 'speedrun']) {
    await env.setTime(REPLAY_TIME); const arena = await env.seed({ challenge, towers: 1 });
    const start = success(await arena.action('start', body(0, { options: {} })));
    assert.equal(start.battle.mode, 'challenge');
    assert.equal('saved_teams' in (await arena.record()).state.challenge, false);
    const saved = (await arena.battle()).session;
    const retreat = checkpoint(saved, [{ tick: 1, kind: 'retreat' }]);
    await env.setTime(REPLAY_TIME + 2000);
    const ended = success(await arena.action('checkpoint', body(1, { checkpoint: retreat })));
    assert.equal(ended.battle.summary.outcome, 'retreated'); assert.equal(ended.result.challengeFailed.success, false);
    assert.equal((await arena.record()).state.campaign.money, arena.state.campaign.money);
  }
});

test('deadline includes stalled response bodies; binding errors never retry or invoke a direct fallback', async () => {
  let calls = 0, cancelled = false;
  const namespace = { idFromName: value => value, get: () => ({ async fetch() {
    calls++; return new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('{')); }, cancel() { cancelled = true; } }),
      { headers: { 'Content-Type': 'application/json' } });
  } }) };
  await assert.rejects(callPlayerReplay(namespace, { input: { playerId: 'fixture-player' }, bytes: new Uint8Array([123]), digest: 'test' }, { deadlineMs: 30 }),
    error => error.code === 'PLAYER_REPLAY_TIMEOUT');
  assert.equal(calls, 1); assert.equal(cancelled, true);
  await assert.rejects(readBounded(new Response('{}', { headers: { 'Content-Type': 'application/json', 'Content-Length': '1048577' } })), /ข้อมูล/);
  assert.throws(() => limit('x'.repeat(PLAYER_REPLAY.accountBytes), PLAYER_REPLAY.accountBytes));
  await assert.rejects(encode({ tokenHash: 'must-not-travel' }));
  // Max independent components + max checkpoint/compact result + generously
  // bounded metadata remain below the aggregate ceiling. No double-encoding.
  assert.ok(PLAYER_REPLAY.accountBytes + PLAYER_REPLAY.sessionBytes + 16384 + PLAYER_REPLAY.resultBytes + 8192 < PLAYER_REPLAY.envelopeBytes);
  assert.equal(canonical({ a: 1, b: 2 }), canonical({ b: 2, a: 1 }));
});
