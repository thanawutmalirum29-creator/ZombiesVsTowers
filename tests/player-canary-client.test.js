import test from 'node:test';
import assert from 'node:assert/strict';
import { OnlineBattleClient } from '../scr/services/onlineBattleClient.js';
import { OnlineError } from '../scr/services/onlineTransport.js';

function fixture({ reject, completed = false, changedAccount = false } = {}) {
  const playerId = 'canary-player-one', pending = { playerId, action: 'checkpoint',
    body: { expectedRevision: 1, idempotencyKey: 'pending-canary-checkpoint', checkpoint: { battleId: 'canary-battle-one' } } };
  const key = 'tvz_online_battle_pending:' + playerId, saved = new Map([[key, JSON.stringify(pending)]]), calls = [];
  const transport = {
    session: { player: { id: playerId } }, revision: 1, makeId: () => 'explicit-abandon-idempotency',
    requireSession() { if (!this.session?.player?.id) throw new OnlineError('session', 'SESSION_REQUIRED', 401); },
    serial: operation => operation(),
    journal: { getItem: async k => saved.get(k) || null, setItem: async (k, v) => saved.set(k, v), removeItem: async k => saved.delete(k) },
    acceptState(data) { this.revision = data.revision; },
    async fetchState() { calls.push('state'); return { playerId, revision: this.revision }; },
    async request(path, { body } = {}) {
      calls.push(path);
      if (path.endsWith('/checkpoint')) {
        if (changedAccount) this.session = { player: { id: 'other-account' } };
        if (reject) throw reject;
        return { playerId, revision: 2, state: {}, result: completed ? { rewardMoney: 5 } : null,
          battle: { battleId: 'canary-battle-one', status: completed ? 'completed' : 'active' } };
      }
      assert.equal(path, '/api/battles/abandon');
      assert.equal(body.expectedRevision, this.revision);
      return { playerId, revision: this.revision + 1, state: {}, result: { failed: true },
        battle: { battleId: 'canary-battle-one', status: 'completed' } };
    },
  };
  const client = new OnlineBattleClient(transport);
  client.battle = { battleId: 'canary-battle-one', status: 'active' }; client.blocked = true;
  return { client, transport, saved, key, calls };
}

test('named public and canary closures retain the pending key until an explicit owned abandon is acknowledged', async () => {
  for (const [code, status] of [['BATTLE_CANARY_CLOSED', 403], ['BATTLE_RELEASE_CHANGED', 409], ['BATTLE_RELEASE_CLOSED', 409],
    ['BATTLE_BUDGET', 429], ['PLAYER_REPLAY_BUDGET', 429]]) {
    const f = fixture({ reject: new OnlineError('closed', code, status) });
    await assert.rejects(f.client.retry(), error => error.code === code);
    assert.ok(f.saved.has(f.key));
    const result = await f.client.abandon();
    assert.equal(result.battle.status, 'completed'); assert.equal(f.saved.has(f.key), false);
    assert.equal(f.calls.filter(path => path === '/api/battles/abandon').length, 1);
    assert.ok(f.calls.indexOf('state') < f.calls.indexOf('/api/battles/abandon'));
  }
});

test('uncertain failures and account switches never drop the original battle journal or send abandon', async () => {
  for (const [code, status, changedAccount] of [['NETWORK_ERROR', 0, false], ['PLAYER_REPLAY_TIMEOUT', 503, false], ['RATE_LIMITED', 429, false],
    ['ACCOUNT_CHANGED', 409, false], ['BATTLE_CANARY_CLOSED', 403, true]]) {
    const f = fixture({ reject: new OnlineError(code, code, status), changedAccount });
    await assert.rejects(f.client.abandon());
    assert.ok(f.saved.has(f.key), code); assert.equal(f.calls.includes('/api/battles/abandon'), false, code);
  }
});

test('a previously committed terminal receipt is recovered before explicit abandon without a second mutation', async () => {
  const f = fixture({ completed: true });
  const value = await f.client.abandon();
  assert.equal(value.result.rewardMoney, 5); assert.equal(f.saved.has(f.key), false);
  assert.deepEqual(f.calls, ['/api/battles/checkpoint']);
});
