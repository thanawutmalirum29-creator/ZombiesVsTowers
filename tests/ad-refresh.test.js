import assert from 'node:assert/strict';
import { test } from 'node:test';
import { online } from '../scr/services/onlineTransport.js';
import { refreshAdConfiguration } from '../scr/services/adConfigRefresh.js';
import { createAdvertisementService } from '../scr/services/advertisements.js';
import { acquireAdSurface, releaseAllAdSurfaces } from '../scr/services/adSurface.js';

const ORIGIN = 'https://game.example';
const liveAds = () => ({ mode: 'LIVE', environment: 'production', provider: 'google-h5', approved: true,
  publisherId: 'ca-pub-0000000000000000', privacyReady: true, origin: ORIGIN, approvedOrigins: [ORIGIN],
  placements: { return_to_base: true, after_battle: true }, minimumIntervalSeconds: 600,
  masterEnabled: true, emergencyDisabled: false,
  effectiveFormats: { banner: true, interstitial: true, rewarded: false, android: false } });
const initialConfig = () => ({ environment: 'production', ads: liveAds(), features: { battles: true },
  marker: 'unrelated account configuration must remain unchanged' });
const account = id => ({ authenticated: true, player: { id }, csrfToken: 'local-session-' + id });

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

// Only the singleton transport method is replaced. No fetch, Worker or SDK is
// used, and every changed global/property is restored after each test.
function fixture(t) {
  const saved = { mode: online.mode, session: online.session, config: online.config };
  const ownRequest = Object.getOwnPropertyDescriptor(online, 'request');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const browser = new EventTarget();
  const events = [];
  browser.addEventListener('zvt:ad-policy', event => events.push(event.type));
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: browser });
  online.mode = 'online'; online.session = account('player-a'); online.config = initialConfig();
  const requests = [];
  let respond = async () => structuredClone(online.config);
  online.request = async (path, options) => {
    requests.push({ path, options });
    return respond(path, options);
  };
  releaseAllAdSurfaces();
  t.after(() => {
    releaseAllAdSurfaces();
    Object.assign(online, saved);
    if (ownRequest) Object.defineProperty(online, 'request', ownRequest);
    else delete online.request;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  });
  return { requests, events, browser, respondWith: callback => { respond = callback; } };
}

test('OFF, TEST and absent advertisement configuration perform no refresh request', async t => {
  const f = fixture(t);
  f.respondWith(() => { throw Error('Non-LIVE policy must not request'); });
  for (const mode of ['OFF', 'TEST', 'unknown', undefined]) {
    online.config = { environment: 'staging', ads: { mode } };
    const before = online.config;
    assert.equal(await refreshAdConfiguration(), before.ads);
    assert.equal(online.config, before);
  }
  online.config = null;
  assert.equal(await refreshAdConfiguration(), undefined);
  online.config = { environment: 'production' };
  assert.equal(await refreshAdConfiguration(), undefined);
  assert.equal(f.requests.length, 0);
  assert.deepEqual(f.events, []);
});

test('LIVE refresh requires an online player session before making a request', async t => {
  const f = fixture(t);
  for (const [mode, session] of [['pending', account('player-a')], ['legacy', account('player-a')],
    ['online', null], ['online', {}], ['online', { player: {} }]]) {
    online.mode = mode; online.session = session;
    await assert.rejects(refreshAdConfiguration(), /account is unavailable/);
  }
  assert.equal(f.requests.length, 0);
  assert.deepEqual(f.events, []);
});

test('simultaneous LIVE refresh callers share one request and unchanged policy preserves the current surface', async t => {
  const f = fixture(t), response = deferred();
  const previous = online.config, fresh = structuredClone(previous);
  fresh.features.battles = false;
  f.respondWith(() => response.promise);
  const lease = acquireAdSurface('banner:banner_base');
  const first = refreshAdConfiguration(), second = refreshAdConfiguration();
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.requests[0], { path: '/api/config', options: { authenticated: false } });
  response.resolve(fresh);
  const results = await Promise.all([first, second]);
  assert.equal(results[0], fresh.ads);
  assert.equal(results[1], fresh.ads);
  assert.equal(online.config.ads, fresh.ads);
  assert.equal(online.config.features, previous.features, 'ad refresh does not overwrite unrelated gameplay configuration');
  assert.equal(online.config.features.battles, true);
  assert.equal(lease.isActive(), true, 'identical policy does not revoke a visible banner');
  assert.deepEqual(f.events, []);
});

test('late refresh results reject logout, session replacement, config replacement and environment changes', async t => {
  const cases = [
    ['logout', () => { online.session = null; }],
    ['different player', () => { online.session = account('player-b'); }],
    ['same player signs in again', () => { online.session = account('player-a'); }],
    ['pending mode', () => { online.mode = 'pending'; }],
    ['replaced configuration', () => { online.config = structuredClone(online.config); }],
    ['different environment', (_fresh) => { _fresh.environment = 'staging'; }],
    ['missing ad configuration', (_fresh) => { delete _fresh.ads; }],
  ];
  for (const [name, change] of cases) await t.test(name, async t => {
    const f = fixture(t), response = deferred();
    const fresh = structuredClone(online.config);
    fresh.ads.minimumIntervalSeconds = 7200;
    f.respondWith(() => response.promise);
    const request = refreshAdConfiguration();
    const rejected = assert.rejects(request, /policy context changed/);
    change(fresh);
    const current = online.config;
    response.resolve(fresh); await rejected;
    assert.equal(online.config, current, 'a stale response cannot replace current configuration');
    assert.notEqual(online.config.ads.minimumIntervalSeconds, 7200);
    assert.equal(f.requests.length, 1);
    assert.deepEqual(f.events, []);
  });
});

test('a new account cannot inherit the result of an old account refresh already in flight', async t => {
  const f = fixture(t), response = deferred();
  const oldReply = structuredClone(online.config);
  f.respondWith(() => response.promise);
  const first = refreshAdConfiguration();
  online.session = account('player-b');
  const second = refreshAdConfiguration();
  const settled = Promise.allSettled([first, second]);
  response.resolve(oldReply);
  const results = await settled;
  assert.ok(results.every(result => result.status === 'rejected'));
  assert.equal(online.session.player.id, 'player-b');
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.events, []);
});

test('an in-flight LIVE response cannot undo a locally installed OFF policy', async t => {
  const f = fixture(t), response = deferred();
  const liveReply = structuredClone(online.config);
  f.respondWith(() => response.promise);
  const pending = refreshAdConfiguration();
  const rejected = assert.rejects(pending, /policy context changed/);
  online.config = { ...online.config, ads: { mode: 'OFF', emergencyDisabled: true } };
  const off = online.config.ads;
  assert.equal(await refreshAdConfiguration(), off);
  assert.equal(f.requests.length, 1);
  response.resolve(liveReply); await rejected;
  assert.equal(online.config.ads, off);
  assert.equal(online.config.ads.mode, 'OFF');
  assert.deepEqual(f.events, []);
});

test('network rejection clears the shared pending refresh so a deliberate retry can succeed', async t => {
  const f = fixture(t), response = deferred();
  const before = online.config;
  f.respondWith(() => response.promise);
  const first = refreshAdConfiguration(), second = refreshAdConfiguration();
  const settled = Promise.allSettled([first, second]);
  response.reject(Error('Local fake transport disconnected'));
  assert.ok((await settled).every(result => result.status === 'rejected'));
  assert.equal(online.config, before);
  assert.deepEqual(f.events, []);
  f.respondWith(async () => structuredClone(before));
  const result = await refreshAdConfiguration();
  assert.equal(result.mode, 'LIVE');
  assert.equal(f.requests.length, 2);
});

test('changed live placement policy revokes the old surface and emits exactly one invalidation', async t => {
  const f = fixture(t);
  const fresh = structuredClone(online.config);
  fresh.ads.placements.return_to_base = false;
  const lease = acquireAdSurface('banner:banner_base');
  let releasedBeforeEvent = false;
  f.browser.addEventListener('zvt:ad-policy', () => { releasedBeforeEvent = !lease.isActive(); });
  f.respondWith(async () => fresh);
  await refreshAdConfiguration();
  assert.equal(online.config.ads.placements.return_to_base, false);
  assert.equal(lease.isActive(), false);
  assert.equal(releasedBeforeEvent, true);
  assert.deepEqual(f.events, ['zvt:ad-policy']);
});

test('an emergency OFF refresh rejects late H5 starts and prevents another operation', async t => {
  const f = fixture(t), completion = deferred();
  let providerCalls = 0, lateStart, canShow;
  const provider = { name: 'google-h5', mode: 'LIVE', environment: 'production',
    show(callbacks) { providerCalls++; lateStart = callbacks.onStart; canShow = callbacks.canShow; return completion.promise; } };
  const makeService = () => createAdvertisementService({ config: online.config.ads, provider,
    hooks: { getConsent: () => ({ allowed: true }),
      isAllowed: () => online.config.ads.mode === 'LIVE' && online.config.ads.emergencyDisabled !== true } });
  const originalService = makeService();
  const pending = originalService.show('return_to_base', { optIn: true });
  assert.equal(providerCalls, 1);
  assert.equal(canShow(), true);
  const fresh = structuredClone(online.config);
  Object.assign(fresh.ads, { mode: 'OFF', emergencyDisabled: true, masterEnabled: false,
    effectiveFormats: { banner: false, interstitial: false, rewarded: false, android: false } });
  f.respondWith(async () => fresh);
  await refreshAdConfiguration();
  assert.equal(canShow(), false);
  assert.throws(lateStart, /cannot start/);
  completion.resolve({ status: 'no-fill' });
  await pending;
  assert.equal((await originalService.show('return_to_base', { optIn: true })).reason, 'policy_changed');
  assert.equal((await makeService().show('return_to_base', { optIn: true })).reason, 'off');
  assert.equal(providerCalls, 1);
  assert.deepEqual(f.events, ['zvt:ad-policy']);
  assert.equal(await refreshAdConfiguration(), fresh.ads);
  assert.equal(f.requests.length, 1, 'OFF never polls the policy endpoint');
});

test('a shared attempt ledger preserves cooldown across recreated services when session storage is unavailable', async () => {
  for (const attemptStorage of [undefined, {
    getItem() { throw Error('Browser storage blocked'); },
    setItem() { throw Error('Browser storage blocked'); },
  }]) {
    let now = 1000000, providerCalls = 0;
    const firstAttemptAt = now, attemptLedger = new Map();
    const provider = { name: 'google-h5', mode: 'LIVE', environment: 'production',
      async show() { providerCalls++; return { status: 'no-fill' }; } };
    const makeService = (minimumIntervalSeconds = 600) => createAdvertisementService({
      config: { ...liveAds(), minimumIntervalSeconds }, provider, attemptStorage, attemptLedger,
      clock: () => now, hooks: { getConsent: () => ({ allowed: true }) },
    });
    const first = makeService();
    assert.equal((await first.show('return_to_base', { optIn: true })).status, 'no-fill');
    now++;
    assert.equal(first.getStatus('return_to_base').reason, 'cooldown');
    assert.equal(makeService().getStatus('return_to_base').reason, 'cooldown', 'a refreshed account session retains the earlier attempt');
    const changedPolicy = makeService(7200);
    assert.equal((await changedPolicy.show('after_battle', { optIn: true })).reason, 'cooldown', 'another placement and a longer owner interval share the same history');
    assert.equal(providerCalls, 1);
    now = firstAttemptAt + 7200000 - 1;
    assert.equal(changedPolicy.getStatus('return_to_base').reason, 'cooldown');
    now++;
    assert.equal((await changedPolicy.show('return_to_base', { optIn: true })).status, 'no-fill');
    assert.equal(providerCalls, 2);
    now++;
    assert.equal(makeService().getStatus('after_battle').reason, 'cooldown', 'the latest no-fill attempt survives another recreation');
  }
});

test('revoking a visible H5 ad keeps its exclusive surface pinned until the real closing result', async t => {
  const f = fixture(t), completion = deferred();
  let canShow, restores = 0, pauses = 0;
  const provider = { name: 'google-h5', mode: 'LIVE', environment: 'production',
    show(callbacks) { canShow = callbacks.canShow; callbacks.onStart(); return completion.promise; } };
  const service = createAdvertisementService({ config: online.config.ads, provider,
    hooks: { getConsent: () => ({ allowed: true }),
      isAllowed: () => online.config.ads.mode === 'LIVE',
      capture: () => ({ paused: false }), pause: () => { pauses++; }, restore: () => { restores++; } } });
  const pending = service.show('return_to_base', { optIn: true });
  let nextBanner;
  try {
    assert.equal(pauses, 1);
    assert.equal(service.getStatus('return_to_base').busy, true);
    const fresh = structuredClone(online.config);
    Object.assign(fresh.ads, { mode: 'OFF', emergencyDisabled: true });
    f.respondWith(async () => fresh);
    await refreshAdConfiguration();
    assert.equal(canShow(), false, 'revocation invalidates permission immediately');
    assert.equal(restores, 0, 'the game does not resume under the visible fullscreen ad');
    assert.equal(acquireAdSurface('banner:banner_guide'), null, 'a banner cannot overlap the revoked but visible H5 ad');
    assert.equal(acquireAdSurface('h5:after_battle'), null, 'another H5 ad cannot overlap it either');
    releaseAllAdSurfaces();
    assert.equal(acquireAdSurface('banner:banner_base'), null, 'repeated revocation cannot unlock a visible ad');
    completion.resolve({ status: 'viewed' });
    assert.equal((await pending).status, 'viewed');
    assert.equal(restores, 1);
    assert.equal(service.getStatus('return_to_base').busy, false);
    nextBanner = acquireAdSurface('banner:banner_base');
    assert.ok(nextBanner, 'the real provider close releases exclusivity');
    assert.equal(nextBanner.isActive(), true);
  } finally {
    completion.resolve({ status: 'dismissed' });
    await pending;
    nextBanner?.release();
    releaseAllAdSurfaces();
  }
});
