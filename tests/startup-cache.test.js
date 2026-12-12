import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { STARTUP_ASSETS } from '../assets/content-loader/startupCatalog.js';
import { sha256, isNeverCacheRequest } from '../assets/content-loader/core.js';
import { createStartupImageCache, startupImageRequest, STARTUP_CACHE_NAME, STARTUP_CACHE_LIMITS } from '../assets/content-loader/startupCache.js';

const ORIGIN = 'https://startup.test';
const PATH = '/assets/content-loader/festivals/christmas.webp';
const keyOf = value => typeof value === 'string' ? value : value.url;
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

class MemoryCaches {
  constructor() { this.maps = new Map(); this.opened = []; this.deleted = []; }
  async open(name) {
    this.opened.push(name);
    if (!this.maps.has(name)) this.maps.set(name, new Map());
    const data = this.maps.get(name);
    return { match: async key => data.get(keyOf(key))?.clone(),
      put: async (key, response) => { data.set(keyOf(key), response.clone()); },
      delete: async key => { this.deleted.push({ name, key: keyOf(key) }); return data.delete(keyOf(key)); },
      keys: async () => [...data.keys()].map(url => new Request(url)) };
  }
}

async function fixture({ path = PATH, text = 'verified optional public image', kind = 'cover', mime = 'image/webp', width = 720, height = 378 } = {}) {
  const bytes = new TextEncoder().encode(text), hash = await sha256(bytes);
  const asset = { sha256: hash, bytes: bytes.length, mime, theme: 'christmas', kind, width, height };
  return { path, bytes, asset, assets: { [path]: asset }, url: ORIGIN + path + '?v=' + hash,
    response: () => new Response(bytes, { headers: { 'Content-Type': mime, 'Content-Length': String(bytes.length), 'Cache-Control': 'public, max-age=3600' } }) };
}

test('the shipped catalogue accepts exact versioned images and bounded 512px install icons', () => {
  for (const [path, asset] of Object.entries(STARTUP_ASSETS)) {
    const descriptor = startupImageRequest(ORIGIN + path + '?v=' + asset.sha256, ORIGIN);
    assert.ok(descriptor, path);
    assert.ok(asset.bytes <= (asset.kind === 'installIcon' && asset.width === 512 ? STARTUP_CACHE_LIMITS.installIconBytes : STARTUP_CACHE_LIMITS.imageBytes));
  }
  assert.ok(startupImageRequest(ORIGIN + '/favicon.ico', ORIGIN));
});

test('only exact public image GETs bypass the unchanged general cache exclusions', async () => {
  const f = await fixture();
  assert.ok(startupImageRequest(new Request(f.url), ORIGIN, f.assets));
  const invalid = [
    ORIGIN + PATH, f.url + '&auth=secret', f.url + '&v=' + f.asset.sha256, f.url + '#fragment',
    f.url.replace('?v=', '?V='), f.url.replace('?v=', '?%76='), f.url.replace('?v=', '?other='),
    ORIGIN + PATH + '?v=' + '0'.repeat(64), f.url.replace(ORIGIN, 'https://other.test'),
    ORIGIN + '/api/state?v=' + f.asset.sha256, ORIGIN + '/assets/content-loader/private.png?v=' + f.asset.sha256,
    ORIGIN + PATH.replace('christmas', '%63hristmas') + '?v=' + f.asset.sha256,
    new Request(f.url, { method: 'POST' }), new Request(f.url, { method: 'HEAD' }),
    ...['authorization', 'cookie', 'x-player-id', 'x-csrf-token', 'range'].map(name => new Request(f.url, { headers: { [name]: 'synthetic' } })),
  ];
  for (const request of invalid) assert.equal(startupImageRequest(request, ORIGIN, f.assets), null, keyOf(request));
  // The targeted image exception must not weaken the existing core policy.
  assert.equal(isNeverCacheRequest(new Request(f.url), ORIGIN), true);
  for (const path of ['/api/state', '/api/auth/github/callback?code=synthetic', '/admin', '/?auth=github', '/scr/main.js?v=1']) {
    assert.equal(isNeverCacheRequest(new Request(ORIGIN + path), ORIGIN), true, path);
  }
  assert.equal(startupImageRequest(ORIGIN + '/api/state?v=' + f.asset.sha256, ORIGIN, { '/api/state': f.asset }), null);
});

test('invalid catalogue hashes, MIME types, kinds and byte budgets fail closed', async () => {
  const f = await fixture();
  for (const change of [{ sha256: 'invalid' }, { bytes: 0 }, { bytes: -1 }, { bytes: 1.2 },
    { bytes: 256 * 1024 + 1 }, { mime: 'text/html' }, { kind: 'script' },
    { kind: 'installIcon', width: 512, height: 512, bytes: 384 * 1024 + 1 }]) {
    assert.equal(startupImageRequest(f.url, ORIGIN, { [PATH]: { ...f.asset, ...change } }), null);
  }
});

test('a verified public image is cached once without credentials, referrer, or an all-season fetch', async () => {
  const f = await fixture(), caches = new MemoryCaches(), calls = [];
  const service = createStartupImageCache({ origin: ORIGIN, assets: f.assets, cacheStorage: caches,
    fetcher: async (url, options) => { calls.push({ url, options }); return f.response(); } });
  assert.deepEqual(calls, [], 'construction must not fetch or precache images');
  const first = await service.serve(new Request(f.url)), second = await service.serve(new Request(f.url));
  assert.equal(first.status, 200); assert.equal(second.status, 200);
  assert.deepEqual(new Uint8Array(await second.arrayBuffer()), f.bytes);
  assert.equal(calls.length, 1); assert.equal(calls[0].url, f.url);
  assert.equal(calls[0].options.credentials, 'omit'); assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.cache, 'force-cache'); assert.equal(calls[0].options.mode, 'same-origin');
  assert.equal(calls[0].options.referrerPolicy, 'no-referrer');
  assert.deepEqual([...new Set(caches.opened)], [STARTUP_CACHE_NAME]);
});

test('concurrent requests share one bounded fetch while receiving independent response bodies', async () => {
  const f = await fixture(), cacheStorage = new MemoryCaches(), gate = deferred(), started = deferred(); let calls = 0;
  const service = createStartupImageCache({ origin: ORIGIN, assets: f.assets, cacheStorage,
    fetcher: async () => { calls++; started.resolve(); await gate.promise; return f.response(); } });
  const pending = Array.from({ length: 12 }, () => service.serve(f.url));
  await started.promise; gate.resolve();
  const responses = await Promise.all(pending);
  assert.equal(calls, 1);
  for (const response of responses) assert.deepEqual(new Uint8Array(await response.arrayBuffer()), f.bytes);
});

test('automatic favicon probes and the versioned favicon share one cache entry without making the unversioned URL immutable', async () => {
  const f = await fixture({ path: '/favicon.ico', kind: 'fallbackIcon', mime: 'image/x-icon', width: 48, height: 48 });
  const cacheStorage = new MemoryCaches(); let calls = 0;
  const service = createStartupImageCache({ origin: ORIGIN, assets: f.assets, cacheStorage,
    fetcher: async () => { calls++; return new Response(f.bytes, { headers: { 'Content-Type': 'image/vnd.microsoft.icon' } }); } });
  const automatic = await service.serve(ORIGIN + '/favicon.ico'), versioned = await service.serve(f.url);
  assert.equal(automatic.status, 200); assert.match(automatic.headers.get('Cache-Control'), /max-age=0/);
  assert.doesNotMatch(automatic.headers.get('Cache-Control'), /immutable/);
  assert.match(versioned.headers.get('Cache-Control'), /immutable/); assert.equal(calls, 1);
  assert.deepEqual([...cacheStorage.maps.get(STARTUP_CACHE_NAME).keys()], [f.url]);
});

test('unsafe, failed, oversized or changed network images remain optional failures and never enter cache', async t => {
  const f = await fixture();
  const cases = {
    offline: () => { throw new Error('offline'); },
    unavailable: () => new Response('unavailable', { status: 503 }),
    partial: () => new Response(f.bytes, { status: 206, headers: { 'Content-Type': f.asset.mime } }),
    wrongMime: () => new Response(f.bytes, { headers: { 'Content-Type': 'text/html' } }),
    private: () => new Response(f.bytes, { headers: { 'Content-Type': f.asset.mime, 'Cache-Control': 'private' } }),
    noStore: () => new Response(f.bytes, { headers: { 'Content-Type': f.asset.mime, 'Cache-Control': 'no-store' } }),
    varyCookie: () => new Response(f.bytes, { headers: { 'Content-Type': f.asset.mime, Vary: 'Accept-Encoding, Cookie' } }),
    varyAll: () => new Response(f.bytes, { headers: { 'Content-Type': f.asset.mime, Vary: '*' } }),
    setCookie: () => new Response(f.bytes, { headers: { 'Content-Type': f.asset.mime, 'Set-Cookie': 'synthetic=value' } }),
    tooLargeHeader: () => new Response(f.bytes, { headers: { 'Content-Type': f.asset.mime, 'Content-Length': '99999999' } }),
    tooShort: () => new Response(f.bytes.slice(1), { headers: { 'Content-Type': f.asset.mime } }),
    hashChanged: () => new Response(new Uint8Array(f.bytes.length), { headers: { 'Content-Type': f.asset.mime } }),
    redirected: () => { const response = f.response(); Object.defineProperty(response, 'redirected', { value: true }); return response; },
    otherURL: () => { const response = f.response(); Object.defineProperty(response, 'url', { value: 'https://other.test/image.webp' }); return response; },
    opaque: () => { const response = f.response(); Object.defineProperty(response, 'type', { value: 'opaque' }); return response; },
  };
  for (const [name, response] of Object.entries(cases)) await t.test(name, async () => {
    const cacheStorage = new MemoryCaches();
    const service = createStartupImageCache({ origin: ORIGIN, assets: f.assets, cacheStorage, fetcher: async () => response() });
    const result = await service.serve(f.url);
    assert.equal(result.status, 503); assert.equal(result.headers.get('Cache-Control'), 'no-store');
    assert.equal(cacheStorage.maps.get(STARTUP_CACHE_NAME)?.size || 0, 0);
    assert.doesNotMatch(await result.text(), /CONTENT_INVALID|signed|update/i);
  });
});

test('an oversized decoded stream is canceled before its whole body is retained', async () => {
  const f = await fixture(); let canceled = false;
  const service = createStartupImageCache({ origin: ORIGIN, assets: f.assets, cacheStorage: new MemoryCaches(),
    fetcher: async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(f.bytes.length + 1)); },
      cancel() { canceled = true; } }), { headers: { 'Content-Type': f.asset.mime } }) });
  assert.equal((await service.serve(f.url)).status, 503); assert.equal(canceled, true);
});

test('the image deadline aborts a nonresponding transport without blocking the game indefinitely', async () => {
  const f = await fixture(); let signal;
  const service = createStartupImageCache({ origin: ORIGIN, assets: f.assets, cacheStorage: new MemoryCaches(), timeoutMs: 15,
    fetcher: async (_url, options) => { signal = options.signal; return new Promise(() => {}); } });
  const result = await service.serve(f.url);
  assert.equal(result.status, 503); assert.equal(signal.aborted, true);
});

test('corrupted cached bytes are removed and repaired without deleting unrelated storage', async () => {
  const f = await fixture(), cacheStorage = new MemoryCaches(); let calls = 0;
  const other = await cacheStorage.open('zvt-content-blobs-v1');
  await other.put(ORIGIN + '/signed-player-independent-content', new Response('retained'));
  const cache = await cacheStorage.open(STARTUP_CACHE_NAME);
  await cache.put(f.url, new Response(new Uint8Array(f.bytes.length), { headers: { 'Content-Type': f.asset.mime } }));
  const service = createStartupImageCache({ origin: ORIGIN, assets: f.assets, cacheStorage, fetcher: async () => { calls++; return f.response(); } });
  assert.equal((await service.serve(f.url)).status, 200); assert.equal(calls, 1);
  assert.deepEqual(cacheStorage.deleted, [{ name: STARTUP_CACHE_NAME, key: f.url }]);
  assert.equal(await (await other.match(ORIGIN + '/signed-player-independent-content')).text(), 'retained');
});

test('fresh cache entries avoid the network and stale entries return immediately during a deduplicated six-hour revalidation', async () => {
  const f = await fixture(), cacheStorage = new MemoryCaches(), gate = deferred(), started = deferred();
  let now = 1000, calls = 0; const modes = [];
  const service = createStartupImageCache({ origin: ORIGIN, assets: f.assets, cacheStorage, now: () => now,
    fetcher: async (_url, options) => { calls++; modes.push(options.cache); if (calls > 1) { started.resolve(); await gate.promise; } return f.response(); } });
  await service.serve(f.url);
  now += STARTUP_CACHE_LIMITS.revalidateMs - 1;
  await service.serve(f.url); assert.equal(calls, 1);
  now++;
  const background = [], responses = await Promise.all(Array.from({ length: 5 }, () => service.serve(f.url, { waitUntil: task => background.push(task) })));
  for (const response of responses) assert.equal(response.status, 200);
  await started.promise; assert.equal(calls, 2, 'cached responses must resolve before the network gate opens');
  gate.resolve(); await Promise.all(background);
  assert.deepEqual(modes, ['force-cache', 'no-cache']);
});

test('failed revalidation persists its attempt time across a worker restart and keeps the previous verified image', async () => {
  const f = await fixture(), cacheStorage = new MemoryCaches(); let now = 1000, calls = 0;
  const fetcher = async () => { calls++; if (calls > 1) throw new Error('offline'); return f.response(); };
  let service = createStartupImageCache({ origin: ORIGIN, assets: f.assets, cacheStorage, now: () => now, fetcher });
  await service.serve(f.url); now += STARTUP_CACHE_LIMITS.revalidateMs;
  const background = [];
  assert.equal((await service.serve(f.url, { waitUntil: task => background.push(task) })).status, 200);
  await Promise.all(background); assert.equal(calls, 2);
  service = createStartupImageCache({ origin: ORIGIN, assets: f.assets, cacheStorage, now: () => now, fetcher });
  now += STARTUP_CACHE_LIMITS.revalidateMs - 1;
  assert.equal((await service.serve(f.url)).status, 200); assert.equal(calls, 2);
});

test('a slow stale cache read cannot start another revalidation immediately after concurrent work completes', async () => {
  const f = await fixture(), storage = new MemoryCaches(); let now = 1000, calls = 0;
  const cache = await storage.open(STARTUP_CACHE_NAME), gate = deferred(), captured = deferred();
  const fetcher = async () => { calls++; return f.response(); };
  let service = createStartupImageCache({ origin: ORIGIN, assets: f.assets, cacheStorage: storage, now: () => now, fetcher });
  await service.serve(f.url); now += STARTUP_CACHE_LIMITS.revalidateMs;
  let reads = 0;
  const slowCache = { ...cache, match: async key => {
    const response = await cache.match(key);
    if (++reads === 1) { captured.resolve(); await gate.promise; }
    return response;
  } };
  service = createStartupImageCache({ origin: ORIGIN, assets: f.assets, cacheStorage: { open: async () => slowCache }, now: () => now, fetcher });
  const delayed = service.serve(f.url);
  await captured.promise;
  const background = [];
  assert.equal((await service.serve(f.url, { waitUntil: task => background.push(task) })).status, 200);
  await Promise.all(background); assert.equal(calls, 2);
  gate.resolve(); assert.equal((await delayed).status, 200);
  assert.equal(calls, 2, 'one old read must not bypass the persistent/in-memory six-hour interval');
});

test('storage denial and quota failures never prevent a verified network image from displaying', async () => {
  const f = await fixture();
  for (const cacheStorage of [
    { open: async () => { throw new DOMException('Storage denied', 'SecurityError'); } },
    { open: async () => ({ match: async () => undefined, put: async () => { throw new DOMException('Full', 'QuotaExceededError'); } }) },
    undefined,
  ]) {
    const service = createStartupImageCache({ origin: ORIGIN, assets: f.assets, cacheStorage, fetcher: async () => f.response() });
    const response = await service.serve(f.url);
    assert.equal(response.status, 200); assert.deepEqual(new Uint8Array(await response.arrayBuffer()), f.bytes);
  }
});

test('the oldest startup images alone are evicted and caller options cannot exceed the sixteen-entry bound', async () => {
  const fixtures = await Promise.all(Array.from({ length: 18 }, (_, index) => fixture({ path: `/assets/content-loader/festivals/theme-${index}.webp`, text: 'optional-art-' + index })));
  const assets = Object.assign({}, ...fixtures.map(value => value.assets)), cacheStorage = new MemoryCaches(); let now = 1000;
  const other = await cacheStorage.open('account-cache'); await other.put(ORIGIN + '/unrelated', new Response('keep'));
  const service = createStartupImageCache({ origin: ORIGIN, assets, cacheStorage, maxEntries: 10000, now: () => now,
    fetcher: async url => fixtures.find(value => value.url === url).response() });
  for (const f of fixtures) { assert.equal((await service.serve(f.url)).status, 200); now++; }
  const keys = [...cacheStorage.maps.get(STARTUP_CACHE_NAME).keys()];
  assert.equal(keys.length, 16); assert.deepEqual(keys, fixtures.slice(2).map(value => value.url));
  assert.equal(await (await other.match(ORIGIN + '/unrelated')).text(), 'keep');
  assert.ok(cacheStorage.deleted.every(value => value.name === STARTUP_CACHE_NAME));
});

test('concurrent different images remain bounded even when writes finish in a different order', async () => {
  const fixtures = await Promise.all(Array.from({ length: 5 }, (_, index) => fixture({ path: `/assets/content-loader/festivals/theme-${index}.webp`, text: 'parallel-art-' + index })));
  const assets = Object.assign({}, ...fixtures.map(value => value.assets)), cacheStorage = new MemoryCaches();
  const service = createStartupImageCache({ origin: ORIGIN, assets, cacheStorage, maxEntries: 2,
    fetcher: async url => fixtures.find(value => value.url === url).response() });
  const responses = await Promise.all(fixtures.map(value => service.serve(value.url)));
  assert.ok(responses.every(response => response.status === 200));
  assert.equal(cacheStorage.maps.get(STARTUP_CACHE_NAME).size, 2);
});

test('first-control promotion deduplicates only the explicit allowlisted URLs and rejects unsafe batches before fetching', async () => {
  const f = await fixture(), unused = await fixture({ path: '/assets/content-loader/festivals/halloween.webp', text: 'not-requested' });
  const cacheStorage = new MemoryCaches(), calls = [];
  const service = createStartupImageCache({ origin: ORIGIN, assets: { ...f.assets, ...unused.assets }, cacheStorage,
    fetcher: async url => { calls.push(url); return f.response(); } });
  for (const urls of [[f.url, ORIGIN + '/api/state'], [f.url.replace(ORIGIN, 'https://other.test')], Array(9).fill(f.url), { url: f.url }]) {
    await assert.rejects(service.promote(urls));
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(await service.promote([f.url, f.url]), { ok: true, ready: 1, cached: 1, failed: 0 });
  assert.deepEqual(calls, [f.url]); assert.deepEqual(await service.promote([]), { ok: true, ready: 0, cached: 0, failed: 0 });
});

test('the real SW routes optional-image failures separately, preserves query/API guards, and checks promotion client origin', async () => {
  const old = Object.fromEntries(['self', 'caches', 'fetch'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const listeners = new Map(), notifications = [], requests = [], cacheStorage = new MemoryCaches();
  const path = '/assets/content-loader/icons/christmas.png', asset = STARTUP_ASSETS[path], imageURL = ORIGIN + path + '?v=' + asset.sha256;
  let clientURL = ORIGIN + '/', imageAvailable = false;
  try {
    globalThis.self = { location: { origin: ORIGIN }, addEventListener: (name, callback) => listeners.set(name, callback),
      clients: { get: async id => ({ id, type: 'window', url: clientURL, postMessage: value => notifications.push(value) }) } };
    globalThis.caches = cacheStorage;
    globalThis.fetch = async (value, options) => {
      const url = keyOf(value); requests.push({ url, options });
      if (url === imageURL && imageAvailable) return new Response(await readFile(new URL('..' + path, import.meta.url)), { headers: { 'Content-Type': asset.mime } });
      return new Response('unavailable', { status: 503 });
    };
    const source = (await readFile(new URL('../sw.js', import.meta.url), 'utf8'))
      .replaceAll(/from "(\/assets\/content-loader\/[^\"]+)"/g, (_all, path) => `from ${JSON.stringify(new URL('..' + path, import.meta.url).href)}`);
    await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
    async function fetchEvent(url, options) {
      let result; const background = [];
      listeners.get('fetch')({ request: new Request(url, options), clientId: 'local-window',
        respondWith: value => { result = value; }, waitUntil: value => background.push(value) });
      const response = await result; await Promise.all(background); return response;
    }
    assert.equal((await fetchEvent(imageURL)).status, 503); assert.deepEqual(notifications, []);
    for (const url of [ORIGIN + '/api/state', imageURL + '&auth=synthetic', ORIGIN + '/scr/main.js?v=1']) {
      await fetchEvent(url); assert.equal(requests.at(-1).options.cache, 'no-store', url);
    }
    assert.equal(await fetchEvent('https://other.test/icon.png'), undefined);
    const replies = [], count = requests.length;
    clientURL = 'https://other.test/'; let pending;
    listeners.get('message')({ source: { id: 'local-window' }, ports: [{ postMessage: value => replies.push(value) }],
      data: { type: 'ZVT_STARTUP_IMAGES', urls: [imageURL] }, waitUntil: value => { pending = value; } });
    await pending; assert.equal(requests.length, count); assert.equal(replies[0].ok, false);
    clientURL = ORIGIN + '/'; imageAvailable = true;
    listeners.get('message')({ source: { id: 'local-window' }, ports: [], data: { type: 'ZVT_STARTUP_IMAGES', urls: [imageURL] },
      waitUntil: value => { pending = value; } });
    await pending;
    assert.equal((await fetchEvent(imageURL)).status, 200); assert.deepEqual(notifications, []);
  } finally {
    for (const [name, descriptor] of Object.entries(old)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
    }
  }
});
