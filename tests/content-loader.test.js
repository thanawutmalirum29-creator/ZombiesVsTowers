import test from 'node:test';
import assert from 'node:assert/strict';
import { ContentError, canonicalJSON, decodeSignature, isNeverCacheRequest, isPublicContentPath, requireOnlineStatus, sha256, verifyEnvelope } from '../assets/content-loader/core.js';
import { ContentUpdater, readBoundedJSON } from '../assets/content-loader/updater.js';
import { ContentStore, BLOB_CACHE_NAME } from '../assets/content-loader/store.js';
import { CANONICAL_ORIGIN } from '../assets/content-loader/trust.js';
import { testIdentity, testRelease, statusFor } from './helpers/content-fixture.mjs';

// Real hashing, resumable downloader and cache read/write logic; maps replace only
// IDB transactions in this unit layer. Browser tests exercise the actual IDB/SW.
class MemoryStore extends ContentStore {
  constructor() {
    const cacheData = new Map();
    const cache = { match: async key => cacheData.get(typeof key === 'string' ? key : key.url)?.clone(),
      put: async (key, response) => cacheData.set(typeof key === 'string' ? key : key.url, response.clone()),
      delete: async key => cacheData.delete(typeof key === 'string' ? key : key.url),
      keys: async () => [...cacheData.keys()].map(url => new Request(url)) };
    super({ origin: CANONICAL_ORIGIN, caches: { open: async name => { assert.equal(name, BLOB_CACHE_NAME); return cache; } } });
    this.tables = new Map(['meta', 'versions', 'partials', 'clients'].map(name => [name, new Map()]));
    this.activations = 0; this.cacheData = cacheData;
  }
  async get(name, key) { return this.tables.get(name).get(key) ?? null; }
  async put(name, key, value) { this.tables.get(name).set(key, value); }
  async remove(name, key) { this.tables.get(name).delete(key); }
  async all(name) { return [...this.tables.get(name).values()]; }
  async activate(release) {
    for (const file of release.files) assert.ok(await this.readBlob(file), 'activation must never precede complete verified content');
    const old = await this.state();
    const state = { active: release.id, previous: old.active === release.id ? old.previous : old.active,
      highestSequence: release.manifest.sequence, highestDigest: release.digest };
    await this.put('versions', release.id, { id: release.id, state: 'complete', envelope: release.envelope, digest: release.digest });
    await this.put('meta', 'state', state); await this.remove('meta', 'pending'); this.activations++; return state;
  }
}
const json = data => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
function updaterFor(identity, fixture, { store = new MemoryStore(), response, status = statusFor(fixture.release) } = {}) {
  const fetched = [];
  const updater = new ContentUpdater({ store, publicJwk: identity.publicJwk, origin: CANONICAL_ORIGIN, acquireLock: callback => callback(),
    fetcher: async (url, options) => {
      assert.equal(options.credentials, 'omit'); assert.equal(options.cache, 'no-store'); assert.equal(options.redirect, 'error');
      if (url.pathname === '/api/status') return json(status);
      if (url.pathname === '/content/manifest.json') return json(fixture.release.envelope);
      fetched.push(url.pathname);
      assert.equal(url.searchParams.get('__zvt_content'), fixture.release.files.find(file => file.url === url.pathname).sha256);
      return response ? response(url, options) : new Response(fixture.bodies.get(url.pathname), { headers: { 'Accept-Ranges': 'bytes', ETag: '"unit-1"' } });
    } });
  return { store, updater, fetched };
}

test('request errors with a null transaction error reject only after abort, preserving the cause', async () => {
  for (const cause of [new DOMException('Synthetic storage quota.', 'QuotaExceededError'), null]) {
    const store = new ContentStore(); let tx;
    store.open = async () => ({ transaction: () => (tx = { error: null }) });
    let settled = false;
    const pending = store.transaction(['partials'], 'readwrite', () => {});
    pending.then(() => { settled = true; }, () => { settled = true; });
    await Promise.resolve();
    tx.onerror({ target: { error: cause } });
    await Promise.resolve();
    assert.equal(settled, false, 'a bubbled error must not settle before the rollback');
    tx.error = cause; tx.onabort();
    await assert.rejects(pending, error => cause ? error === cause : error.code === 'STORAGE_FAILED');
  }
});

test('partial checkpoints persist bytes, read legacy Blobs, and reject inconsistent byte counts', async () => {
  const fixture = await testRelease(testIdentity(), { values: { '/scr/main.js': 'abcdefghi' } });
  const file = fixture.release.files[0], bytes = fixture.bodies.get(file.url).slice(0, 4), store = new MemoryStore();
  await store.savePartial(file, { blob: new Blob([bytes]), received: bytes.length, ranges: true, etag: '"unit-1"' });
  const saved = await store.get('partials', file.sha256);
  assert.equal(saved.blob, undefined); assert.ok(saved.bytes instanceof ArrayBuffer);
  assert.deepEqual(new Uint8Array(saved.bytes), bytes);
  assert.deepEqual(new Uint8Array(await (await store.partial(file)).blob.arrayBuffer()), bytes);
  await store.put('partials', file.sha256, { ...saved, bytes: undefined, blob: new Blob([bytes]) });
  assert.equal((await store.partial(file)).received, 4, 'existing checkpoints remain resumable');
  await store.put('partials', file.sha256, { ...saved, received: 5 });
  assert.equal(await store.partial(file), null);
  await assert.rejects(store.savePartial(file, { blob: new Blob([bytes]), received: 5, ranges: true }), { code: 'INVALID_PARTIAL' });
});

test('canonical signed envelope is verified; changed bytes, a different signer, and ambiguous inputs fail', async () => {
  const identity = testIdentity(), { release } = await testRelease(identity);
  assert.equal((await verifyEnvelope(release.envelope, { publicJwk: identity.publicJwk })).digest, release.digest);
  const tampered = structuredClone(release.envelope); tampered.manifest.version = 'tampered';
  await assert.rejects(verifyEnvelope(tampered, { publicJwk: identity.publicJwk }), { code: 'INVALID_SIGNATURE' });
  await assert.rejects(verifyEnvelope(release.envelope, { publicJwk: testIdentity().publicJwk }), { code: 'INVALID_SIGNATURE' });
  assert.throws(() => canonicalJSON({ number: NaN }), { code: 'INVALID_MANIFEST' });
  assert.throws(() => canonicalJSON({ number: 0.5 }), { code: 'INVALID_MANIFEST' });
  assert.throws(() => decodeSignature('a'.repeat(87)), { code: 'INVALID_SIGNATURE' });
  assert.equal(canonicalJSON({ z: 1, a: { c: true, b: null } }), '{"a":{"b":null,"c":true},"z":1}');
});

test('older signed releases and same-sequence conflicting content are rejected', async () => {
  const identity = testIdentity(), first = await testRelease(identity), second = await testRelease(identity, { sequence: 2 });
  await assert.rejects(verifyEnvelope(first.release.envelope, { publicJwk: identity.publicJwk, highestSequence: 2, highestDigest: second.release.digest }), { code: 'MANIFEST_ROLLBACK' });
  const conflict = await testRelease(identity, { values: { '/scr/main.js': 'changed' } });
  await assert.rejects(verifyEnvelope(conflict.release.envelope, { publicJwk: identity.publicJwk, highestSequence: 1, highestDigest: first.release.digest }), { code: 'MANIFEST_ROLLBACK' });
});

test('only public content can enter a pack and private requests always bypass caches', () => {
  assert.equal(isPublicContentPath('/scr/systems/api.js'), true);
  for (const path of ['/api/state', '/assets/../key.js', '/assets//x.js', '/assets/content-loader/core.js', '/assets/private/data.json', '/assets/x.p12', '/assets/a.pem.backup', '/scr/main.js?auth=x', '/assets/%2e%2e/key.js']) assert.equal(isPublicContentPath(path), false, path);
  for (const path of ['/api/auth/callback/github', '/api/auth/result', '/api/auth/session', '/api/admin/players', '/?auth=github', '/assets/x.js?__zvt_content=123', '/auth/callback', '/api/status']) {
    assert.equal(isNeverCacheRequest(new Request(CANONICAL_ORIGIN + path), CANONICAL_ORIGIN), true, path);
  }
  assert.equal(isNeverCacheRequest(new Request(CANONICAL_ORIGIN + '/assets/x.js', { method: 'POST' }), CANONICAL_ORIGIN), true);
  assert.equal(isNeverCacheRequest(new Request(CANONICAL_ORIGIN + '/scr/main.js', { headers: { Authorization: 'Bearer synthetic-unit' } }), CANONICAL_ORIGIN), true);
  assert.equal(isNeverCacheRequest('https://other.example/assets/x.js', CANONICAL_ORIGIN), true);
  assert.equal(isNeverCacheRequest(CANONICAL_ORIGIN + '/scr/systems/api.js', CANONICAL_ORIGIN), false);
});

test('health and all declared versions must match before Online Alpha is allowed', async () => {
  const { release } = await testRelease(testIdentity());
  assert.equal(requireOnlineStatus(statusFor(release), release.manifest).ok, true);
  for (const override of [{ onlineEnabled: false }, { configured: false }, { maintenance: true }, { ok: false }]) assert.throws(() => requireOnlineStatus(statusFor(release, override), release.manifest), { code: 'ONLINE_UNAVAILABLE' });
  assert.throws(() => requireOnlineStatus(statusFor(release, { appMinVersion: 999 }), release.manifest), { code: 'BOOTSTRAP_UPDATE_REQUIRED' });
  for (const override of [ { apiVersion: 'unknown' }, { rulesetVersion: 'old' }, { contentVersion: 'different' }, { contentManifestUrl: 'https://other.example/manifest.json' }, { endpoints: { state: true, commands: false } }]) assert.throws(() => requireOnlineStatus(statusFor(release, override), release.manifest), { code: 'VERSION_MISMATCH' });
});

test('corrupted cache data is deleted instead of reused or served', async () => {
  const fixture = await testRelease(testIdentity()), store = new MemoryStore(), file = fixture.release.files[0];
  await store.writeBlob(file, fixture.bodies.get(file.url)); assert.ok(await store.readBlob(file));
  const corrupt = fixture.bodies.get(file.url).slice(); corrupt[0] ^= 1;
  store.cacheData.set(store.blobURL(file.sha256), new Response(corrupt));
  assert.equal(await store.readBlob(file), null); assert.equal(store.cacheData.has(store.blobURL(file.sha256)), false);
  await assert.rejects(store.writeBlob(file, corrupt), { code: 'HASH_MISMATCH' });
});

test('an unreadable cache record can be repaired without deleting other verified files', async () => {
  const fixture = await testRelease(testIdentity()), store = new MemoryStore();
  const [file, retained] = fixture.release.files, url = store.blobURL(file.sha256);
  await store.writeBlob(retained, fixture.bodies.get(retained.url));
  const cache = await store.caches.open(BLOB_CACHE_NAME);
  const match = cache.match, put = cache.put, remove = cache.delete, removed = [];
  let stale = true;
  // Reproduce the WebKit record/body split observed after a real navigation:
  // the stale key is not matchable and an overwrite resolves without fixing it.
  cache.match = async key => key === url && stale ? undefined : match(key);
  cache.put = async (key, response) => { if (key !== url || !stale) await put(key, response); };
  cache.delete = async key => { removed.push(key); if (key === url && stale) { stale = false; return true; } return remove(key); };
  assert.equal(await store.readBlob(file), null);
  await store.writeBlob(file, fixture.bodies.get(file.url));
  assert.deepEqual(await store.readBlob(file), fixture.bodies.get(file.url));
  assert.deepEqual(await store.readBlob(retained), fixture.bodies.get(retained.url));
  assert.deepEqual(removed, [url]);
  await store.writeBlob(file, fixture.bodies.get(file.url));
  assert.deepEqual(removed, [url], 'a readable existing entry is never removed for repair');
});

test('a differential update downloads only missing hashes and activates after verification', async () => {
  const identity = testIdentity(), fixture = await testRelease(identity), { store, updater, fetched } = updaterFor(identity, fixture);
  const existing = fixture.release.files[0]; await store.writeBlob(existing, fixture.bodies.get(existing.url));
  const plan = await updater.plan(fixture.release); assert.equal(plan.reusedFiles, 1); assert.equal(plan.missing.length, 1);
  const result = await updater.install(fixture.release);
  assert.equal(store.activations, 1); assert.equal(result.state.active, fixture.release.id);
  assert.deepEqual(fetched, [fixture.release.files[1].url]);
  await updater.install(fixture.release); assert.equal(fetched.length, 1, 'complete cached release needs no content network bytes');
});

test('a failed new content download keeps the previous active version and preserves resumable state', async () => {
  const identity = testIdentity(), first = await testRelease(identity), next = await testRelease(identity, { sequence: 2, values: { '/scr/main.js': 'second-content' } });
  const old = updaterFor(identity, first); await old.updater.install(first.release);
  const { updater } = updaterFor(identity, next, { store: old.store, response: () => new Response('wrong-content') });
  await assert.rejects(updater.install(next.release));
  assert.equal((await old.store.state()).active, first.release.id);
  assert.equal(old.store.activations, 1); assert.equal((await old.store.get('meta', 'pending')).id, next.release.id);
});

test('server version changes between download and activation never activate stale content', async () => {
  const identity = testIdentity(), fixture = await testRelease(identity);
  const { store, updater } = updaterFor(identity, fixture); let checks = 0;
  updater.status = async () => { if (++checks > 1) throw new ContentError('VERSION_MISMATCH', 'Server changed in flight.'); return statusFor(fixture.release); };
  await assert.rejects(updater.install(fixture.release), { code: 'VERSION_MISMATCH' });
  assert.equal(store.activations, 0); assert.equal((await store.state()).active, null);
});

test('valid 206 resume appends partial bytes and verifies the complete signed hash', async () => {
  const identity = testIdentity(), fixture = await testRelease(identity, { values: { '/scr/main.js': 'abcdefghi' } });
  const file = fixture.release.files[0], all = fixture.bodies.get(file.url);
  const { store, updater } = updaterFor(identity, fixture, { response: (url, options) => {
    assert.equal(options.headers.get('Range'), 'bytes=4-'); assert.equal(options.headers.get('If-Range'), '"unit-1"');
    return new Response(all.slice(4), { status: 206, headers: { 'Content-Range': 'bytes 4-8/9', ETag: '"unit-1"', 'Accept-Ranges': 'bytes' } });
  } });
  await store.savePartial(file, { blob: new Blob([all.slice(0, 4)]), received: 4, ranges: true, etag: '"unit-1"' });
  const plan = await updater.plan(fixture.release);
  assert.equal(plan.downloadBytes, 5);
  assert.equal(plan.remainingByUrl.get(file.url), 5);
  await updater.download(file); assert.deepEqual(await store.readBlob(file), all); assert.equal(await store.partial(file), null);
});

test('server ignoring Range restarts safely; malformed 206 and mismatching ETag discard the partial', async () => {
  const identity = testIdentity(), fixture = await testRelease(identity, { values: { '/scr/main.js': 'abcdefghi' } });
  const file = fixture.release.files[0], all = fixture.bodies.get(file.url);
  const { store, updater } = updaterFor(identity, fixture);
  await store.savePartial(file, { blob: new Blob([all.slice(0, 4)]), received: 4, ranges: true, etag: '"unit-1"' });
  await updater.download(file); assert.deepEqual(await store.readBlob(file), all);
  for (const headers of [{ 'Content-Range': 'bytes 3-8/9', ETag: '"unit-1"' }, { 'Content-Range': 'bytes 4-8/9', ETag: '"changed"' }]) {
    const attempt = updaterFor(identity, fixture, { response: () => new Response(all.slice(4), { status: 206, headers }) });
    await attempt.store.savePartial(file, { blob: new Blob([all.slice(0, 4)]), received: 4, ranges: true, etag: '"unit-1"' });
    await assert.rejects(attempt.updater.download(file), { code: 'INVALID_RANGE' });
    assert.equal(await attempt.store.partial(file), null);
  }
});

test('interruption stores a Range-capable partial; uncompressed resume is required', async () => {
  const identity = testIdentity(), body = new Uint8Array(600000).fill(65), fixture = await testRelease(identity, { values: { '/scr/main.js': body } });
  const file = fixture.release.files[0];
  for (const compressed of [false, true]) {
    let pulled = false;
    const { store, updater } = updaterFor(identity, fixture, { response: () => new Response(new ReadableStream({
      pull(controller) { if (!pulled) { pulled = true; controller.enqueue(body.slice(0, 550000)); } else controller.error(new Error('Synthetic connection loss.')); },
    }), { headers: { 'Accept-Ranges': 'bytes', ETag: '"unit-1"', ...(compressed ? { 'Content-Encoding': 'gzip' } : {}) } }) });
    await assert.rejects(updater.download(file));
    const partial = await store.partial(file);
    assert.equal(partial?.received || 0, compressed ? 0 : 550000);
    assert.equal(await store.readBlob(file), null);
  }
});

test('tampered stored checkpoint bytes cannot pass the final signed file hash', async () => {
  const identity = testIdentity(), fixture = await testRelease(identity, { values: { '/scr/main.js': 'abcdefghi' } });
  const file = fixture.release.files[0], all = fixture.bodies.get(file.url);
  const { store, updater } = updaterFor(identity, fixture, { response: () => new Response(all.slice(4), {
    status: 206, headers: { 'Content-Range': 'bytes 4-8/9', ETag: '"unit-1"', 'Accept-Ranges': 'bytes' },
  }) });
  await store.savePartial(file, { blob: new Blob(['xxxx']), received: 4, ranges: true, etag: '"unit-1"' });
  await assert.rejects(updater.download(file), { code: 'HASH_MISMATCH' });
  assert.equal(await store.partial(file), null); assert.equal(await store.readBlob(file), null);
});

test('null and quota checkpoint failures are reported without activating an incomplete update', async () => {
  const identity = testIdentity(), original = await testRelease(identity);
  const bytes = new Uint8Array(650000).fill(65);
  const next = await testRelease(identity, { sequence: 2, values: { '/scr/main.js': bytes } });
  for (const [cause, code] of [[null, 'DOWNLOAD_FAILED'], [new DOMException('Synthetic quota.', 'QuotaExceededError'), 'STORAGE_QUOTA']]) {
    const first = updaterFor(identity, original); await first.updater.install(original.release);
    first.store.savePartial = async () => { throw cause; };
    const attempt = updaterFor(identity, next, { store: first.store, response: () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(bytes.slice(0, 550000)); controller.enqueue(bytes.slice(550000)); controller.close(); },
    }), { headers: { 'Accept-Ranges': 'bytes', ETag: '"unit-2"' } }) });
    await assert.rejects(attempt.updater.install(next.release), { code });
    assert.equal((await first.store.state()).active, original.release.id);
    assert.equal((await first.store.state()).highestSequence, 1); assert.equal(first.store.activations, 1);
  }
});

test('cleanup retains current, previous, live-client and pending content, without touching player storage', async () => {
  const identity = testIdentity(), store = new MemoryStore(), versions = [];
  for (let sequence = 1; sequence <= 5; sequence++) {
    const fixture = await testRelease(identity, { sequence, values: { '/scr/main.js': 'content' + sequence } });
    for (const file of fixture.release.files) await store.writeBlob(file, fixture.bodies.get(file.url));
    await store.activate(fixture.release); versions.push(fixture.release);
  }
  await store.put('clients', 'live-window', { id: 'live-window', version: versions[1].id, updatedAt: Date.now() });
  await store.stage(versions[2]);
  const result = await store.cleanup(['live-window']);
  assert.equal(result.removedVersions, 2); assert.equal(result.removedBlobs, 1);
  assert.equal(await store.readBlob(versions[0].files[0]), null);
  for (const index of [1, 2, 3, 4]) assert.ok(await store.readBlob(versions[index].files[0]));
});

test('quota checks reserve both partial and verified copies before downloading', async () => {
  const identity = testIdentity(), fixture = await testRelease(identity), store = new MemoryStore();
  store.storage = { estimate: async () => ({ usage: 1, quota: 10 }) };
  const { updater, fetched } = updaterFor(identity, fixture, { store });
  await assert.rejects(updater.install(fixture.release), { code: 'STORAGE_QUOTA' });
  assert.equal(fetched.length, 0); assert.equal(store.activations, 0);
});

test('manifest JSON reads reject oversized, non-JSON and redirected responses', async () => {
  await assert.rejects(readBoundedJSON(json({ oversized: 'x'.repeat(100) }), 8), { code: 'RESPONSE_TOO_LARGE' });
  await assert.rejects(readBoundedJSON(new Response('{}'), 20), { code: 'INVALID_RESPONSE' });
  const redirected = json({}); Object.defineProperty(redirected, 'redirected', { value: true });
  await assert.rejects(readBoundedJSON(redirected, 20), { code: 'INVALID_RESPONSE' });
  assert.deepEqual(await readBoundedJSON(json({ valid: true }), 100), { valid: true });
});
