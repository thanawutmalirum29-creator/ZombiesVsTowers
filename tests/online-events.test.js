import test from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineEnv } from './helpers/online-env.mjs';

const ok = response => { assert.equal(response.status, 200, response.text); return response.json; };

test('player event feed exposes only bounded active plaintext announcements and performs no writes', { timeout: 60000 }, async t => {
  const env = await createOnlineEnv(); t.after(() => env.close());
  const account = await env.seedAccount();
  const original = await env.db.prepare('SELECT state_json,revision FROM player_state WHERE player_id=?').bind(account.id).first();
  const settings = await env.db.prepare('SELECT * FROM game_configuration').first();
  const rows = Array.from({ length: 49 }, (_, i) => ({ id: crypto.randomUUID(), status: i === 47 ? 'draft' : i === 48 ? 'cancelled' : 'published',
    start: i === 46 ? env.now + 60000 : env.now - 60000, end: i < 40 ? env.now - 1 : env.now + 3600000 }));
  await env.db.batch(rows.map(row => env.db.prepare(`INSERT INTO game_events(id,revision,status,title,body,severity,starts_at,ends_at,created_at,updated_at)
    VALUES(?,2,?,'<img src=x onerror=alert(1)>','plain text','info',?,?,?,?)`).bind(row.id, row.status, row.start, row.end, env.now, env.now)));
  const before = env.metrics.length;
  const result = ok(await env.client().request('/api/events'));
  assert.equal(result.events.length, 5); assert.equal(result.serverTime, env.now);
  for (const item of result.events) {
    assert.equal(item.title, '<img src=x onerror=alert(1)>');
    assert.deepEqual(Object.keys(item).sort(), ['body', 'endsAt', 'id', 'revision', 'severity', 'startsAt', 'title', 'type']);
    assert.ok(item.startsAt <= result.serverTime && item.endsAt > result.serverTime);
  }
  const observed = env.metrics.slice(before);
  assert.equal(observed.reduce((n, metric) => n + metric.rowsWritten, 0), 0);
  assert.ok(observed.reduce((n, metric) => n + metric.rowsRead, 0) <= 25, 'expired history must be skipped by the public index');
  assert.deepEqual(ok(await env.client().request('/api/events', { environment: { ...env.env, ONLINE_ENABLED: 'false' } })).events, []);
  env.now += 3600000;
  assert.deepEqual(ok(await env.client().request('/api/events')).events, []);
  assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM game_events').first()).n, 49);
  assert.deepEqual(await env.db.prepare('SELECT state_json,revision FROM player_state WHERE player_id=?').bind(account.id).first(), original);
  assert.deepEqual(await env.db.prepare('SELECT * FROM game_configuration').first(), settings);
});

test('the player Worker exposes no owner screens or admin mutations even for an owner-marked game account', { timeout: 60000 }, async t => {
  const env = await createOnlineEnv(); t.after(() => env.close());
  const account = await env.seedAccount();
  env.env.ADMIN_GOOGLE_SUBS = account.subject;
  env.env.ADMIN_IDENTITIES = 'google:' + account.subject;
  await env.db.prepare("UPDATE players SET role='admin' WHERE id=?").bind(account.id).run();
  const payload = { action: 'create', expectedRevision: 0, idempotencyKey: crypto.randomUUID(), confirmation: 'CREATE_EVENT',
    event: { title: 'Must not be created by the player app', body: 'text', severity: 'info', startsAt: env.now, endsAt: env.now + 60000 } };
  for (const client of [env.client(), account.client]) {
    for (const path of ['/admin', '/admin/', '/admin/admin.js', '/api/admin/overview', '/api/admin/events', '/api/admin/audit', '/api/admin/battle-verification'])
      assert.equal((await client.request(path)).status, 404, path);
    for (const path of ['/api/admin/events', '/api/admin/settings', '/api/admin/battle-verification/start'])
      assert.equal((await client.post(path, payload)).status, 404, path);
  }
  assert.equal((await account.client.post('/api/events', payload)).status, 404);
  assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM game_events').first()).n, 0);
  assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM admin_audit_logs').first()).n, 0);
});
