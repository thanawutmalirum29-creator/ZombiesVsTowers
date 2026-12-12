import test from 'node:test';
import assert from 'node:assert/strict';
import { localPlayerCanary, CANARY_TIME } from './helpers/player-canary-env.mjs';
import { BATTLE_VERIFICATION } from '../server/battleMetadata.js';
import { publicBattleReleaseId } from '../server/battleReleasePolicy.js';
import { onRequest } from '../functions/api/[[path]].js';

const ORIGINAL = 'https://zombiesvstowers.thanawutmalirum29.workers.dev';
const PAGES = 'https://zvt-play-20261212.pages.dev';
const command = (revision, extra = {}) => ({ expectedRevision: revision, idempotencyKey: crypto.randomUUID(), ...extra });

test('Pages gateway reaches the same private battle DO and settles one shared account, reward and verified ranking', { timeout: 90000 }, async t => {
  const env = await localPlayerCanary({ env: {
    ENVIRONMENT: 'production', APP_ORIGIN: ORIGINAL, PAGES_ORIGIN: PAGES, BETA_ONLY: 'false', REGISTRATION_OPEN: 'true',
    PLAYER_BATTLE_EXECUTION_MODE: 'durable-object', PLAYER_REPLAY_MODE: 'direct',
    PUBLIC_BATTLE_RELEASE: publicBattleReleaseId(BATTLE_VERIFICATION),
    BATTLES_ENABLED: 'true', LEADERBOARD_ENABLED: 'true', PLAYER_BATTLE_CANARY_ENABLED: 'false',
  } });
  t.after(env.close);
  await env.db.prepare('UPDATE game_configuration SET value_json=json_patch(value_json,?),revision=revision+1 WHERE id=1')
    .bind(JSON.stringify({ battlesEnabled: true, leaderboardEnabled: true, maintenance: false, budgetLevel: 'normal' })).run();
  const player = await env.seed(), before = await player.record();
  let gatewayCalls = 0;
  const binding = { async fetch(wire) {
    gatewayCalls++;
    assert.equal(new URL(wire.url).origin, PAGES);
    assert.equal(wire.headers.get('Origin'), PAGES);
    return env.mf.dispatchFetch(wire.url, { method: wire.method, headers: wire.headers,
      ...(wire.method === 'POST' ? { body: await wire.text() } : {}), redirect: 'manual' });
  } };
  async function pages(path, body, extraHeaders = {}) {
    const response = await onRequest({ env: { PAGES_ORIGIN: PAGES, GAME_SERVICE: binding },
      request: new Request(PAGES + path, { method: body === undefined ? 'GET' : 'POST', headers: {
        Origin: PAGES, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json',
        Cookie: '__Host-tvz_session=' + player.token, 'X-CSRF-Token': player.csrf, 'X-Player-ID': player.id, ...extraHeaders,
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
    });
    const text = await response.text(); let data; try { data = JSON.parse(text); } catch { /* report raw failure */ }
    return { status: response.status, data, text };
  }
  const ok = result => { assert.equal(result.status, 200, result.text); return result.data; };
  assert.equal(ok(await pages('/api/config')).features.battles, true);
  assert.equal(ok(await pages('/api/auth/session')).player.id, player.id);
  const denied = await pages('/api/battles/start', command(before.revision, { options: {} }), { 'X-CSRF-Token': 'wrong' });
  assert.equal(denied.status, 403, denied.text);
  assert.deepEqual(await player.record(), before);
  ok(await pages('/api/battles/start', command(before.revision, { options: {} })));
  let clock = CANARY_TIME, lastBody, terminal;
  for (let i = 0; i < 30; i++) {
    const battle = await player.battle(); if (battle.status !== 'active') break;
    const record = await player.record(); await env.control({ now: clock += 10000 });
    lastBody = command(record.revision, { checkpoint: {
      battleId: battle.battleId, rulesetVersion: battle.rulesetVersion, ownershipEpoch: battle.ownershipEpoch,
      sequence: battle.checkpoint.sequence + 1, fromTick: battle.checkpoint.tick, toTick: battle.checkpoint.tick + 600, commands: [],
    } });
    terminal = ok(await pages('/api/battles/checkpoint', lastBody));
  }
  assert.equal(terminal.battle.summary.outcome, 'clear');
  const after = await player.record();
  assert.equal(after.state.campaign.wave, 2);
  assert.equal(after.state.campaign.total_zombies_killed, 3);
  assert.equal(after.state.campaign.money, before.state.campaign.money + terminal.result.waveLoot.money);
  assert.equal(ok(await pages('/api/battles/checkpoint', lastBody)).replayed, true);
  assert.deepEqual(await player.record(), after);
  const pagesState = ok(await pages('/api/state'));
  const originalState = await player.request('/api/state', { origin: ORIGINAL });
  assert.equal(originalState.status, 200, originalState.text); assert.deepEqual(pagesState, originalState.value);
  const pagesRank = ok(await pages('/api/leaderboard?category=campaign'));
  const originalRank = await player.request('/api/leaderboard?category=campaign', { origin: ORIGINAL });
  assert.equal(originalRank.status, 200, originalRank.text); assert.deepEqual(pagesRank, originalRank.value);
  assert.equal(pagesRank.me.bestWave, 2); assert.equal(pagesRank.me.proof.outcome, 'clear');
  assert.equal(pagesRank.me.proof.kernelHash, BATTLE_VERIFICATION.kernelHash);
  assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM players').first()).n, 1);
  assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM battle_sessions').first()).n, 1);
  const stats = await env.stats();
  assert.equal(stats.serviceNames.length, 1);
  assert.ok(stats.frontMetrics.filter(row => row.route.startsWith('/api/battles/') || row.route === '/api/leaderboard')
    .every(row => row.rowsRead === 0 && row.rowsWritten === 0));
  t.diagnostic(JSON.stringify({ gatewayCalls, sharedDatabase: true, sharedBattleService: true,
    completedWave: 1, rewardMoney: terminal.result.waveLoot.money, rank: pagesRank.me.rank }));
});
