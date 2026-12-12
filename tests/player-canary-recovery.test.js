import test from 'node:test';
import assert from 'node:assert/strict';
import { OnlineBattleClient } from '../scr/services/onlineBattleClient.js';
import { OnlineTransport } from '../scr/services/onlineTransport.js';
import { localPlayerCanary, CANARY_TIME } from './helpers/player-canary-env.mjs';

const PLAYER = 'journal-canary-player', BATTLE = 'journal-canary-battle';
const JOURNAL = 'tvz_online_battle_pending:' + PLAYER;
const original = () => ({ playerId: PLAYER, action: 'checkpoint', body: { expectedRevision: 1,
  idempotencyKey: 'original-checkpoint-intent', checkpoint: { battleId: BATTLE, sequence: 1, fromTick: 0, toTick: 120, commands: [] } } });
const closed = () => Response.json({ error: { code: 'BATTLE_CANARY_CLOSED', message: 'Scope closed' } }, { status: 403 });
const rejected = (code, status = 409) => Response.json({ error: { code, message: code } }, { status });
const answer = ({ revision = 2, status = 'completed', outcome = 'retreated', result = { failed: true } } = {}) => ({
  playerId: PLAYER, revision, state: { money: 105, playerData: {} },
  battle: { battleId: BATTLE, status, summary: { outcome } }, result,
});
function memory() {
  const values = new Map([['tvz_fullsave', 'untouched-legacy'], [JOURNAL, JSON.stringify(original())]]);
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
function fixture(handler, saved = memory()) {
  const calls = []; let serial = 0;
  const transport = new OnlineTransport({ storage: saved, makeId: () => 'abandon-intent-key-' + (++serial),
    fetcher: async (path, options = {}) => {
      const body = options.body && JSON.parse(options.body); calls.push({ path, body });
      if (path === '/api/state') return Response.json({ playerId: PLAYER, revision: 1, state: { money: 100 } });
      return handler({ path, body, saved, transport, calls });
    } });
  transport.mode = 'online'; transport.session = { player: { id: PLAYER }, csrfToken: 'local-test-csrf' };
  transport.revision = 1;
  const client = new OnlineBattleClient(transport); client.battle = { battleId: BATTLE, status: 'active' }; client.blocked = true;
  return { client, transport, calls, saved };
}

test('late terminal checkpoint wins: exact original receipt survives abandon conflict and closes both journal intents', async () => {
  let checkpoint = 0;
  const f = fixture(({ path, body, saved }) => {
    if (path.endsWith('/checkpoint')) {
      assert.deepEqual(body, original().body);
      return ++checkpoint === 1 ? closed() : Response.json(answer({ outcome: 'clear', result: { completedWave: 1, waveLoot: { money: 5 } } }));
    }
    assert.equal(path, '/api/battles/abandon');
    const journal = JSON.parse(saved.getItem(JOURNAL));
    assert.deepEqual(journal.recoveryOf, original(), 'K remains durable while A is sent');
    assert.deepEqual(journal.body, body); assert.notEqual(body.idempotencyKey, original().body.idempotencyKey);
    return rejected('BATTLE_CLOSED');
  });
  const result = await f.client.abandon();
  assert.equal(result.result.completedWave, 1); assert.equal(f.client.result.completedWave, 1);
  assert.equal(result.battle.summary.outcome, 'clear'); assert.equal(f.saved.getItem(JOURNAL), null);
  assert.deepEqual(f.calls.map(call => call.path), ['/api/battles/checkpoint', '/api/state', '/api/battles/abandon', '/api/battles/checkpoint']);
  assert.equal(f.saved.getItem('tvz_fullsave'), 'untouched-legacy');
});

test('named public release and quota closures preserve the original intent while a late terminal winner resolves abandon', async () => {
  for (const [code, status] of [['BATTLE_RELEASE_CHANGED', 409], ['BATTLE_RELEASE_CLOSED', 409],
    ['BATTLE_BUDGET', 429], ['PLAYER_REPLAY_BUDGET', 429]]) {
    let attempts = 0;
    const f = fixture(({ path, saved }) => {
      if (path.endsWith('/checkpoint')) return ++attempts === 1 ? rejected(code, status)
        : Response.json(answer({ outcome: 'clear', result: { completedWave: 1, waveLoot: { money: 5 } } }));
      assert.equal(path, '/api/battles/abandon');
      assert.deepEqual(JSON.parse(saved.getItem(JOURNAL)).recoveryOf, original());
      return rejected('BATTLE_CLOSED');
    });
    const result = await f.client.abandon();
    assert.equal(result.battle.summary.outcome, 'clear'); assert.equal(result.result.completedWave, 1);
    assert.equal(f.saved.getItem(JOURNAL), null);
    assert.equal(f.calls.filter(call => call.path === '/api/battles/abandon').length, 1);
  }
});

test('ongoing checkpoint winner rebases abandon once using current account revision and a fresh durable key', async () => {
  let checkpoint = 0, abandon = 0; const intents = [];
  const f = fixture(({ path, body, saved }) => {
    if (path.endsWith('/checkpoint')) return ++checkpoint === 1 ? closed() : Response.json({
      ...answer({ revision: 5, status: 'active', outcome: 'ongoing', result: null }), transactionRevision: 2, replayed: true,
    });
    assert.equal(path, '/api/battles/abandon'); intents.push(body);
    assert.deepEqual(JSON.parse(saved.getItem(JOURNAL)).recoveryOf, original());
    return ++abandon === 1 ? rejected('REVISION_CONFLICT') : Response.json(answer({ revision: 6 }));
  });
  await f.client.abandon();
  assert.equal(intents.length, 2); assert.equal(intents[0].expectedRevision, 1); assert.equal(intents[1].expectedRevision, 5);
  assert.notEqual(intents[0].idempotencyKey, intents[1].idempotencyKey);
  assert.equal(f.saved.getItem(JOURNAL), null); assert.equal(checkpoint, 2);
});

test('an ongoing K receipt with a now-completed owned battle fences the pair without inventing a settlement result', async () => {
  let checkpoint = 0;
  const f = fixture(({ path }) => {
    if (path.endsWith('/checkpoint')) return ++checkpoint === 1 ? closed()
      : Response.json(answer({ revision: 4, status: 'completed', outcome: 'retreated', result: null }));
    return rejected('BATTLE_CLOSED');
  });
  const data = await f.client.abandon();
  assert.equal(data.result, null); assert.equal(f.client.result, null); assert.equal(f.client.kernel, null);
  assert.equal(data.state.money, 105); assert.equal(f.saved.getItem(JOURNAL), null);
});

test('expired pending checkpoints can be abandoned durably without losing the exact original intent before the fence', async () => {
  const f = fixture(({ path, saved }) => {
    if (path.endsWith('/checkpoint')) return rejected('BATTLE_EXPIRED');
    assert.deepEqual(JSON.parse(saved.getItem(JOURNAL)).recoveryOf, original());
    return Response.json(answer());
  });
  await f.client.abandon(); assert.equal(f.saved.getItem(JOURNAL), null);
});

test('exact owned abandon-closed status plus a recognized K rejection resolves neutrally after a fresh account read', async () => {
  const pair = { playerId: PLAYER, action: 'abandon', body: { battleId: BATTLE, expectedRevision: 1,
    idempotencyKey: 'known-owned-abandon-key' }, recoveryOf: original() };
  const saved = memory(); saved.setItem(JOURNAL, JSON.stringify(pair));
  const f = fixture(({ path }) => path.endsWith('/abandon') ? rejected('BATTLE_CLOSED') : closed(), saved);
  f.client.battle = null;
  const value = await f.client.retry();
  assert.deepEqual(value.recovery, { kind: 'owned-closed-round', battleId: BATTLE });
  assert.equal(value.result, null); assert.equal(Object.hasOwn(value, 'battle'), false, 'no server battle is fabricated');
  assert.equal(value.state.money, 100); assert.equal(f.client.kernel, null); assert.equal(saved.getItem(JOURNAL), null);
  assert.deepEqual(f.calls.map(call => call.path), ['/api/battles/abandon', '/api/battles/checkpoint', '/api/state']);
});

test('an advanced revision with no K receipt permits only one new durable abandon before the closed-status fence', async () => {
  let abandons = 0, reads = 0; const intents = [];
  const f = fixture(({ path, body }) => {
    if (path.endsWith('/checkpoint')) return closed();
    intents.push(body); return rejected(++abandons === 1 ? 'REVISION_CONFLICT' : 'BATTLE_CLOSED');
  });
  f.transport.fetchState = async () => {
    f.transport.revision = ++reads === 1 ? 1 : 2; f.transport.state = { money: 105 };
    return f.transport.state;
  };
  const result = await f.client.abandon();
  assert.equal(intents.length, 2); assert.equal(intents[0].expectedRevision, 1); assert.equal(intents[1].expectedRevision, 2);
  assert.notEqual(intents[0].idempotencyKey, intents[1].idempotencyKey);
  assert.equal(result.result, null); assert.equal(result.recovery.kind, 'owned-closed-round');
  assert.equal(f.saved.getItem(JOURNAL), null);
});

test('even a known closed A cannot erase the pair when K recovery or the final account read is uncertain', async () => {
  for (const stage of ['original', 'state']) {
    const pair = { playerId: PLAYER, action: 'abandon', body: { battleId: BATTLE, expectedRevision: 1,
      idempotencyKey: 'known-owned-abandon-key' }, recoveryOf: original() };
    const saved = memory(); saved.setItem(JOURNAL, JSON.stringify(pair));
    const f = fixture(({ path }) => path.endsWith('/abandon') ? rejected('BATTLE_CLOSED')
      : stage === 'original' ? rejected('SESSION_EXPIRED', 401) : closed(), saved);
    if (stage === 'state') f.transport.fetchState = async () => { throw new TypeError('Synthetic fresh-state failure'); };
    await assert.rejects(f.client.retry()); assert.equal(saved.getItem(JOURNAL), JSON.stringify(pair));
  }
});

test('unknown START with no acknowledged round remains pending while launch is unavailable', async () => {
  const saved = memory(), pending = { playerId: PLAYER, action: 'start',
    body: { options: {}, expectedRevision: 1, idempotencyKey: 'unknown-start-stable-intent' } };
  saved.setItem(JOURNAL, JSON.stringify(pending));
  const f = fixture(({ path }) => {
    assert.equal(path, '/api/battles/start'); return rejected('BATTLE_VERIFICATION_UNAVAILABLE', 503);
  }, saved);
  f.client.battle = null;
  await assert.rejects(f.client.abandon(), error => error.code === 'BATTLE_VERIFICATION_UNAVAILABLE');
  assert.equal(saved.getItem(JOURNAL), JSON.stringify(pending)); assert.equal(f.calls.length, 1);
});

test('generic checkpoint retry preserves new-ruleset and unknown responses instead of treating HTTP status as a fence', async () => {
  for (const [code, status] of [['BATTLE_RULESET_CHANGED', 409], ['UNKNOWN_CONFLICT', 409],
    ['UNKNOWN_BAD_REQUEST', 400], ['INVALID_RESPONSE', 400]]) {
    const f = fixture(() => rejected(code, status));
    const before = f.saved.getItem(JOURNAL);
    await assert.rejects(f.client.retry(), error => error.code === code);
    assert.equal(f.saved.getItem(JOURNAL), before, code);
  }
});

test('uncertain abandon commit survives reload and replays the exact abandon key before clearing its original checkpoint', async () => {
  let abandoned;
  const first = fixture(({ path, body }) => {
    if (path.endsWith('/checkpoint')) return closed();
    abandoned = structuredClone(body); throw new TypeError('Synthetic lost response after the abandon commit');
  });
  await assert.rejects(first.client.abandon(), error => error.code === 'NETWORK_ERROR');
  const journal = JSON.parse(first.saved.getItem(JOURNAL));
  assert.deepEqual(journal.recoveryOf, original()); assert.deepEqual(journal.body, abandoned);
  const reloaded = fixture(({ path, body }) => {
    assert.equal(path, '/api/battles/abandon'); assert.deepEqual(body, abandoned);
    return Response.json({ ...answer(), replayed: true });
  }, first.saved);
  reloaded.client.battle = null;
  await reloaded.client.retry();
  assert.equal(reloaded.saved.getItem(JOURNAL), null); assert.equal(reloaded.client.battle.status, 'completed');
  assert.equal(reloaded.calls.length, 1);
});

test('a rebased abandon remains durable after network loss; reload never returns to its superseded revision/key', async () => {
  let checkpoint = 0, abandon = 0; const sent = [];
  const first = fixture(({ path, body }) => {
    if (path.endsWith('/checkpoint')) return ++checkpoint === 1 ? closed()
      : Response.json(answer({ revision: 3, status: 'active', outcome: 'ongoing', result: null }));
    sent.push(body);
    if (++abandon === 1) return rejected('REVISION_CONFLICT');
    throw new TypeError('Synthetic unknown outcome of rebased abandon');
  });
  await assert.rejects(first.client.abandon(), error => error.code === 'NETWORK_ERROR');
  const held = JSON.parse(first.saved.getItem(JOURNAL));
  assert.equal(held.body.expectedRevision, 3); assert.deepEqual(held.body, sent[1]); assert.deepEqual(held.recoveryOf, original());
  const reloaded = fixture(({ path, body }) => {
    assert.equal(path, '/api/battles/abandon'); assert.deepEqual(body, sent[1]);
    return Response.json(answer({ revision: 4 }));
  }, first.saved);
  await reloaded.client.abandon(); assert.equal(reloaded.saved.getItem(JOURNAL), null);
});

test('network, provider, authorization and account errors keep both intents unchanged and never trigger a replacement abandon', async () => {
  for (const [code, status] of [['PLAYER_REPLAY_TIMEOUT', 503], ['SESSION_EXPIRED', 401], ['PLAYER_FORBIDDEN', 403],
    ['ACCOUNT_CHANGED', 409], ['UNKNOWN_CONFLICT', 409], ['NETWORK_ERROR', 0]]) {
    const f = fixture(({ path }) => {
      if (path.endsWith('/checkpoint')) return closed();
      if (!status) throw new TypeError('Synthetic network uncertainty');
      return rejected(code, status);
    });
    await assert.rejects(f.client.abandon(), error => error.code === code, code);
    const before = f.saved.getItem(JOURNAL), journal = JSON.parse(before);
    assert.deepEqual(journal.recoveryOf, original(), code);
    await assert.rejects(f.client.retry(), error => error.code === code, code);
    assert.equal(f.saved.getItem(JOURNAL), before, code);
    const abandons = f.calls.filter(call => call.path.endsWith('/abandon'));
    assert.equal(abandons.length, 2); assert.deepEqual(abandons[0].body, abandons[1].body);
    assert.equal(f.calls.filter(call => call.path.endsWith('/checkpoint')).length, 1);
  }
});

test('unknown original-receipt outcome after an abandon conflict preserves the compound journal for reload', async () => {
  let checkpoint = 0;
  const f = fixture(({ path }) => {
    if (path.endsWith('/checkpoint')) {
      if (++checkpoint === 1) return closed();
      return rejected('SESSION_EXPIRED', 401);
    }
    return rejected('BATTLE_CLOSED');
  });
  await assert.rejects(f.client.abandon(), error => error.code === 'SESSION_EXPIRED');
  const pair = JSON.parse(f.saved.getItem(JOURNAL)); assert.deepEqual(pair.recoveryOf, original());
  const reload = fixture(({ path, body }) => path.endsWith('/abandon') ? rejected('BATTLE_CLOSED')
    : (assert.deepEqual(body, original().body), Response.json(answer({ outcome: 'clear', result: { completedWave: 1 } }))), f.saved);
  await reload.client.abandon(); assert.equal(reload.client.result.completedWave, 1); assert.equal(f.saved.getItem(JOURNAL), null);
});

test('journal-write failure prevents abandon dispatch; a later cleanup failure retains the committed intent for receipt recovery', async () => {
  const saved = memory(), normalSet = saved.setItem, normalRemove = saved.removeItem;
  let writesFail = true, removalsFail = false, abandons = 0;
  saved.setItem = (key, value) => { if (writesFail) throw Error('Synthetic durable-write failure'); return normalSet(key, value); };
  saved.removeItem = key => { if (removalsFail) throw Error('Synthetic durable-cleanup failure'); return normalRemove(key); };
  const f = fixture(({ path }) => {
    if (path.endsWith('/checkpoint')) return closed();
    abandons++; return Response.json(answer());
  }, saved);
  await assert.rejects(f.client.abandon(), /durable-write/); assert.equal(abandons, 0);
  assert.deepEqual(JSON.parse(saved.getItem(JOURNAL)), original());
  writesFail = false; removalsFail = true;
  await assert.rejects(f.client.abandon(), /durable-cleanup/);
  const held = saved.getItem(JOURNAL); assert.deepEqual(JSON.parse(held).recoveryOf, original());
  removalsFail = false; await f.client.abandon();
  assert.equal(saved.getItem(JOURNAL), null); assert.equal(abandons, 2);
});

test('compound journals cannot redirect another player/battle, reuse K for A, nest recovery, or erase a newer journal', async () => {
  const valid = { playerId: PLAYER, action: 'abandon', body: { battleId: BATTLE, expectedRevision: 1, idempotencyKey: 'durable-abandon-intent' }, recoveryOf: original() };
  for (const mutate of [value => { value.recoveryOf.playerId = 'another-player'; },
    value => { value.recoveryOf.body.checkpoint.battleId = 'another-battle'; },
    value => { value.body.idempotencyKey = value.recoveryOf.body.idempotencyKey; },
    value => { value.recoveryOf.recoveryOf = original(); }]) {
    const pair = structuredClone(valid); mutate(pair); const saved = memory(); saved.setItem(JOURNAL, JSON.stringify(pair));
    const f = fixture(() => { throw Error('Malformed journal must not send'); }, saved);
    await assert.rejects(f.client.abandon(), error => error.code === 'INVALID_PENDING_BATTLE');
    assert.equal(saved.getItem(JOURNAL), JSON.stringify(pair)); assert.equal(f.calls.length, 0);
  }
  const newer = { ...original(), body: { ...original().body, idempotencyKey: 'newer-owned-intent' } };
  const f = fixture(({ path, saved }) => {
    if (path.endsWith('/checkpoint')) return closed();
    saved.setItem(JOURNAL, JSON.stringify(newer)); return Response.json(answer());
  });
  await assert.rejects(f.client.abandon(), error => error.code === 'PENDING_BATTLE_CHANGED');
  assert.deepEqual(JSON.parse(f.saved.getItem(JOURNAL)), newer);
});

async function heldTerminal(t, winner) {
  const env = await localPlayerCanary(); t.after(() => env.close());
  const owner = await env.seed(), saved = memory(); saved.values.delete(JOURNAL);
  let holdNext = false, heldRequest, heldBody, abandoned = false, heldResult, now = CANARY_TIME;
  const transport = new OnlineTransport({ storage: saved, fetcher: async (path, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    const request = () => owner.request(path, { body, method: options.method });
    if (holdNext && path === '/api/battles/checkpoint') {
      holdNext = false; heldBody = structuredClone(body); heldRequest = request();
      const deadline = Date.now() + 2000;
      while ((await env.stats()).held !== 1) {
        assert.ok(Date.now() < deadline, 'the genuine helper response reaches the test hold');
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      throw new TypeError('Synthetic browser response loss while original HTTP invocation is still waiting');
    }
    if (path === '/api/battles/abandon' && !abandoned) {
      abandoned = true;
      const pair = JSON.parse(saved.getItem('tvz_online_battle_pending:' + owner.id));
      assert.deepEqual(pair.recoveryOf.body, heldBody);
      if (winner === 'checkpoint') {
        await env.release(); heldResult = await heldRequest; assert.equal(heldResult.status, 200);
      }
      const response = await request();
      if (winner === 'abandon') { await env.release(); heldResult = await heldRequest; }
      return new Response(response.text, { status: response.status, headers: { 'Content-Type': 'application/json' } });
    }
    const response = await request();
    return new Response(response.text, { status: response.status, headers: { 'Content-Type': 'application/json' } });
  } });
  transport.mode = 'online'; transport.session = { player: { id: owner.id }, csrfToken: owner.csrf };
  const client = new OnlineBattleClient(transport); await client.start({});
  let terminal = false;
  for (let slice = 0; slice < 40; slice++) {
    const summary = client.kernel.step(120); now += 2000;
    await env.control({ now });
    if (summary.outcome !== 'ongoing') {
      assert.equal(summary.outcome, 'clear'); terminal = true; break;
    }
    await client.flush();
  }
  assert.equal(terminal, true, 'the real starter replay reaches a terminal checkpoint');
  const before = await owner.record(); await env.control({ mode: 'hold-helper' }); holdNext = true;
  await assert.rejects(client.flush(), error => error.code === 'NETWORK_ERROR');
  await env.control({ env: { PLAYER_BATTLE_CANARY_ENABLED: 'false' } });
  const result = await client.abandon();
  assert.equal(result.battle.status, 'completed'); assert.equal(saved.getItem('tvz_online_battle_pending:' + owner.id), null);
  const after = await owner.record();
  if (winner === 'checkpoint') {
    assert.equal(result.battle.summary.outcome, 'clear'); assert.equal(result.result.completedWave, before.state.campaign.wave);
    assert.equal(after.state.campaign.wave, before.state.campaign.wave + 1);
    assert.equal(heldResult.status, 200);
    const repeated = await owner.action('checkpoint', heldBody); assert.equal(repeated.status, 200); assert.equal(repeated.value.replayed, true);
    assert.deepEqual(await owner.record(), after, 'recovered terminal receipt never awards twice');
  } else {
    assert.equal(result.battle.summary.outcome, 'retreated'); assert.equal(heldResult.status, 409);
    assert.equal(after.state.campaign.wave, before.state.campaign.wave);
    assert.equal(after.state.campaign.money, before.state.campaign.money, 'unconfirmed terminal rewards never cross the abandon fence');
  }
  assert.equal(after.revision, before.revision + 1);
  assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM leaderboard WHERE player_id=?').bind(owner.id).first()).n, 0);
  assert.equal(saved.getItem('tvz_fullsave'), 'untouched-legacy');
}

test('actual public HTTP/DO/D1 ordering: earlier authorized terminal checkpoint commits after closure and before abandon', { timeout: 60000 }, async t => heldTerminal(t, 'checkpoint'));
test('actual public HTTP/DO/D1 ordering: acknowledged abandon fences the earlier held terminal checkpoint', { timeout: 60000 }, async t => heldTerminal(t, 'abandon'));
