import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateAdConsent, createAdConsentGate, knownNativeAdContext } from '../scr/services/adConsent.js';
import { loadGoogleAdSdk } from '../scr/services/adSdk.js';
import { acquireAdSurface, releaseAllAdSurfaces, releaseBannerAdSurface, subscribeAdSurface } from '../scr/services/adSurface.js';

const ORIGIN = 'https://game.example';
const PUBLISHER = 'ca-pub-0000000000000000';
const config = () => ({ mode: 'LIVE', privacyReady: true,
  consent: { cmpId: 42, region: 'TH', reviewedRegions: ['TH', 'DE'], agePolicy: 'adult_only', requiresConsent: true } });
const consentData = () => ({ cmpId: 42, listenerId: 7, cmpStatus: 'loaded', eventStatus: 'useractioncomplete',
  tcString: 'local-mock-consent-data', vendor: { consents: { 755: true } }, purpose: { consents: { 1: true, 3: true, 4: true } } });
const consentState = () => ({ ageBand: 'adult', optedIn: true, cmpSuccess: true, tcData: consentData() });

function browserFixture(changes = {}) {
  return { location: { origin: ORIGIN, href: ORIGIN + '/' }, navigator: { userAgent: 'Local test browser' },
    sessionStorage: { getItem: () => null }, matchMedia: () => ({ matches: false }), ...changes };
}

function cmpFixture() {
  const listeners = [], removed = [];
  const browser = browserFixture({ __tcfapi(command, version, callback, id) {
    assert.equal(version, 2);
    if (command === 'addEventListener') listeners.push(callback);
    else if (command === 'removeEventListener') { removed.push(id); callback(true); }
    else throw Error('Unexpected CMP command');
  } });
  return { browser, document: { referrer: '' }, listeners, removed,
    emit: (data = consentData(), success = true, index = listeners.length - 1) => listeners[index](data, success) };
}

// The fake document only records DOM operations. It cannot fetch or execute a
// script, so every SDK test remains local even when it checks the production URL.
function sdkFixture({ unmanaged = false } = {}) {
  const created = [], appended = [];
  const browser = browserFixture();
  const document = {
    head: { appendChild(script) { script.attached = true; appended.push(script); return script; } },
    querySelector: () => unmanaged ? { src: 'unmanaged-local-fixture' } : appended.find(script => !script.removed) || null,
    createElement(tag) {
      assert.equal(tag, 'script');
      const script = { dataset: {}, removed: false, remove() { this.removed = true; this.attached = false; } };
      created.push(script); return script;
    },
  };
  return { browser, document, created, appended };
}

function sdkArgs(fixture, changes = {}) {
  return { document: fixture.document, window: fixture.browser, environment: 'production', mode: 'LIVE',
    publisherId: PUBLISHER, approved: true, privacyReady: true, origin: ORIGIN,
    approvedOrigins: [ORIGIN], canLoad: () => true, ...changes };
}

test('consent remains denied for OFF, age uncertainty, opt-out, native and unreviewed regions', () => {
  assert.equal(evaluateAdConsent(config(), consentState()).allowed, true);
  const cases = [
    ['OFF', { mode: 'OFF' }, {}, 'ads_off'],
    ['TEST', { mode: 'TEST' }, {}, 'ads_off'],
    ['privacy unavailable', { privacyReady: false }, {}, 'privacy_not_ready'],
    ['native', {}, { native: true }, 'native_ads_not_configured'],
    ['minor', {}, { ageBand: 'minor' }, 'age_ineligible'],
    ['unknown age', {}, { ageBand: 'unknown' }, 'age_unknown'],
    ['no opt-in', {}, { optedIn: false }, 'privacy_opt_out'],
    ['browser privacy opt-out', {}, { globalPrivacyControl: true }, 'privacy_opt_out'],
    ['unknown region', { consent: { ...config().consent, region: 'unknown' } }, {}, 'region_not_reviewed'],
    ['unreviewed region', { consent: { ...config().consent, region: 'US' } }, {}, 'region_not_reviewed'],
    ['no reviewed regions', { consent: { ...config().consent, reviewedRegions: [] } }, {}, 'region_not_reviewed'],
    ['wrong region case', { consent: { ...config().consent, region: 'th' } }, {}, 'region_not_reviewed'],
  ];
  for (const [label, configPatch, statePatch, reason] of cases) {
    const result = evaluateAdConsent({ ...config(), ...configPatch }, { ...consentState(), ...statePatch });
    assert.equal(result.allowed, false, label);
    assert.equal(result.reason, reason, label);
  }
  assert.equal(evaluateAdConsent(config()).allowed, false, 'default audience is unknown');
});

test('CMP ID, readiness, event, Google vendor and purpose consent are all necessary', () => {
  for (const cmpId of [0, -1, null, '42', undefined]) {
    const value = config(); value.consent.cmpId = cmpId;
    assert.equal(evaluateAdConsent(value, consentState()).reason, 'cmp_not_configured', String(cmpId));
  }
  for (const tcData of [null, {}, { ...consentData(), cmpId: 43 }, { ...consentData(), cmpId: '42' },
    { ...consentData(), cmpStatus: 'loading' }, { ...consentData(), eventStatus: 'cmpuishown' },
    { ...consentData(), tcString: '' }, { ...consentData(), tcString: null }]) {
    assert.equal(evaluateAdConsent(config(), { ...consentState(), tcData }).reason, 'cmp_not_ready');
  }
  assert.equal(evaluateAdConsent(config(), { ...consentState(), cmpSuccess: false }).reason, 'cmp_not_ready');
  for (const choice of [false, 'true', 1, undefined]) {
    const data = consentData(); data.vendor.consents[755] = choice;
    assert.equal(evaluateAdConsent(config(), { ...consentState(), tcData: data }).reason, 'cmp_consent_required');
  }
  for (const purpose of [1, 3, 4]) {
    const data = consentData(); data.purpose.consents[purpose] = false;
    data.purpose.legitimateInterests = { 1: true, 3: true, 4: true };
    assert.equal(evaluateAdConsent(config(), { ...consentState(), tcData: data }).reason, 'cmp_consent_required', String(purpose));
  }
  for (const eventStatus of ['tcloaded', 'useractioncomplete']) {
    assert.equal(evaluateAdConsent(config(), { ...consentState(), tcData: { ...consentData(), eventStatus } }).allowed, true);
  }
});

test('the gate ignores local opt-in without a real matching CMP response', () => {
  const fixture = cmpFixture();
  const gate = createAdConsentGate(fixture);
  gate.setAudience({ ageBand: 'adult', optedIn: true });
  assert.equal(gate.get(config()).reason, 'cmp_not_ready');
  assert.equal(fixture.listeners.length, 1);
  gate.get(config()); gate.get(config());
  assert.equal(fixture.listeners.length, 1, 'repeated status checks do not register additional CMP listeners');
  fixture.emit({ ...consentData(), cmpId: 99 });
  assert.equal(gate.get(config()).allowed, false);
  fixture.emit(consentData(), 'true');
  assert.equal(gate.get(config()).allowed, false, 'CMP success must be a boolean');
  fixture.emit();
  assert.equal(gate.get(config()).allowed, true);
  gate.reset();
  assert.deepEqual(fixture.removed, [7]);
});

test('withdrawal revokes an active surface and stale CMP callbacks cannot re-enable it', () => {
  releaseAllAdSurfaces();
  const fixture = cmpFixture();
  let changes = 0;
  const gate = createAdConsentGate({ ...fixture, onChange() { changes++; releaseAllAdSurfaces(); } });
  gate.setAudience({ ageBand: 'adult', optedIn: true });
  gate.get(config()); fixture.emit();
  assert.equal(gate.get(config()).allowed, true);
  const lease = acquireAdSurface('banner:banner_base');
  assert.equal(lease.isActive(), true);
  const denied = consentData(); denied.vendor.consents[755] = false;
  fixture.emit(denied);
  assert.equal(gate.get(config()).allowed, false);
  assert.equal(lease.isActive(), false);
  const oldCallback = fixture.listeners[0];
  gate.reset();
  const afterReset = changes;
  oldCallback(consentData(), true);
  assert.equal(changes, afterReset, 'a disconnected CMP generation is ignored');
  assert.equal(gate.get(config()).reason, 'age_unknown');
  gate.reset(); releaseAllAdSurfaces();
});

test('changing the configured CMP or disabling ads disconnects the previous listener', () => {
  const fixture = cmpFixture();
  const gate = createAdConsentGate(fixture);
  gate.setAudience({ ageBand: 'adult', optedIn: true });
  gate.get(config()); fixture.emit();
  assert.equal(gate.get(config()).allowed, true);
  const changed = config(); changed.consent.cmpId = 64;
  assert.equal(gate.get(changed).allowed, false);
  assert.deepEqual(fixture.removed, [7]);
  assert.equal(fixture.listeners.length, 2);
  fixture.emit(consentData(), true, 0);
  assert.equal(gate.get(changed).allowed, false);
  fixture.emit({ ...consentData(), cmpId: 64, listenerId: 9 });
  assert.equal(gate.get(changed).allowed, true);
  assert.equal(gate.get({ ...changed, mode: 'OFF' }).reason, 'ads_off');
  assert.deepEqual(fixture.removed, [7, 9]);
  fixture.emit({ ...consentData(), cmpId: 64, listenerId: 9 });
  assert.equal(gate.get(changed).allowed, false, 'late consent does not survive an OFF transition');
  gate.reset();
});

test('missing or throwing CMP and invalid audience input fail closed', () => {
  for (const browser of [browserFixture(), browserFixture({ __tcfapi() { throw Error('CMP unavailable'); } })]) {
    const gate = createAdConsentGate({ browser, document: { referrer: '' } });
    gate.setAudience({ ageBand: 'adult', optedIn: true });
    assert.equal(gate.get(config()).reason, 'cmp_not_ready');
    assert.throws(() => gate.setAudience({ ageBand: 'over18', optedIn: true }), TypeError);
    assert.throws(() => gate.setAudience({ ageBand: 'adult', optedIn: 'true' }), TypeError);
    gate.reset();
  }
  const fixture = cmpFixture();
  const gate = createAdConsentGate(fixture);
  gate.get({ ...config(), mode: 'OFF' });
  assert.equal(fixture.listeners.length, 0, 'OFF does not connect to the CMP');
});

test('native/TWA indicators only restrict ads, including storage or URL inspection failures', () => {
  const normal = browserFixture();
  assert.equal(knownNativeAdContext(normal, { referrer: '' }), false);
  assert.equal(knownNativeAdContext(browserFixture({ location: { origin: ORIGIN, href: ORIGIN + '/?zvt_native=0' } }), {}), true);
  assert.equal(knownNativeAdContext(normal, { referrer: 'android-app://org.example.game' }), true);
  assert.equal(knownNativeAdContext(browserFixture({ sessionStorage: { getItem: () => '1' } }), {}), true);
  assert.equal(knownNativeAdContext(browserFixture({ navigator: { userAgent: 'Android' }, matchMedia: () => ({ matches: true }) }), {}), true);
  assert.equal(knownNativeAdContext(browserFixture({ sessionStorage: { getItem() { throw Error('unavailable'); } } }), {}), true);
  assert.equal(knownNativeAdContext(browserFixture({ location: { href: 'not a url' } }), {}), true);
  const fixture = cmpFixture(); fixture.document.referrer = 'android-app://org.example.game';
  const gate = createAdConsentGate(fixture);
  gate.setAudience({ ageBand: 'adult', optedIn: true }); gate.get(config()); fixture.emit();
  assert.equal(gate.get(config()).reason, 'native_ads_not_configured');
  gate.reset();
});

test('OFF, TEST and missing approval never create an SDK element or provider queue', async () => {
  const changes = [
    { mode: 'OFF' }, { mode: 'TEST', environment: 'staging' }, { mode: 'TEST', environment: 'development' },
    { mode: 'TEST', environment: 'production' }, { environment: 'unknown' },
    { approved: false }, { approved: 'true' }, { privacyReady: false }, { privacyReady: 'true' },
    { publisherId: '' }, { publisherId: 'pub-0000000000000000' },
    { origin: 'http://game.example' }, { origin: 'https://other.example', approvedOrigins: ['https://other.example'] },
    { approvedOrigins: ['https://*.example'] }, { approvedOrigins: [] }, { canLoad: () => false },
  ];
  for (const change of changes) {
    const fixture = sdkFixture();
    await assert.rejects(loadGoogleAdSdk(sdkArgs(fixture, change)), /not permitted/, JSON.stringify(change));
    assert.equal(fixture.created.length, 0);
    assert.equal(fixture.appended.length, 0);
    assert.equal(fixture.browser.adsbygoogle, undefined);
  }
});

test('unknown, unreviewed, minor, withdrawn, missing-CMP and native consent cannot load the SDK', async () => {
  const cases = [
    [config(), { ...consentState(), ageBand: 'unknown' }],
    [config(), { ...consentState(), ageBand: 'minor' }],
    [config(), { ...consentState(), optedIn: false }],
    [config(), { ...consentState(), cmpSuccess: false }],
    [config(), { ...consentState(), tcData: { ...consentData(), cmpId: 999 } }],
    [config(), { ...consentState(), native: true }],
    [{ ...config(), consent: { ...config().consent, region: 'unknown' } }, consentState()],
    [{ ...config(), consent: { ...config().consent, region: 'US' } }, consentState()],
    [{ ...config(), consent: { ...config().consent, cmpId: 0 } }, consentState()],
  ];
  for (const [policy, state] of cases) {
    const fixture = sdkFixture();
    await assert.rejects(loadGoogleAdSdk(sdkArgs(fixture, { canLoad: () => evaluateAdConsent(policy, state).allowed })), /not permitted/);
    assert.equal(fixture.appended.length, 0);
    assert.equal(fixture.browser.adsbygoogle, undefined);
  }
});

test('simultaneous Display/H5 SDK consumers share one script and never enqueue Auto Ads', async () => {
  const fixture = sdkFixture();
  const args = sdkArgs(fixture);
  const first = loadGoogleAdSdk(args), second = loadGoogleAdSdk(args);
  assert.equal(fixture.appended.length, 1);
  const script = fixture.appended[0];
  assert.equal(script.src, 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + PUBLISHER);
  assert.equal(script.dataset.zvtAdProvider, 'google-shared');
  assert.equal(script.crossOrigin, 'anonymous');
  script.onload();
  await Promise.all([first, second]);
  await loadGoogleAdSdk(args);
  assert.equal(fixture.appended.length, 1);
  assert.deepEqual(fixture.browser.adsbygoogle, [], 'the shared loader does not issue ad requests or Auto Ads commands');
  await assert.rejects(loadGoogleAdSdk(sdkArgs(fixture, { publisherId: 'ca-pub-1111111111111111' })), /configuration changed/);
  assert.equal(fixture.appended.length, 1);
});

test('each SDK waiter rechecks permission after loading and revocation creates no ad request', async () => {
  const fixture = sdkFixture();
  let firstAllowed = true;
  const first = loadGoogleAdSdk(sdkArgs(fixture, { canLoad: () => firstAllowed }));
  const second = loadGoogleAdSdk(sdkArgs(fixture));
  firstAllowed = false;
  const denied = assert.rejects(first, /permission was revoked/);
  fixture.appended[0].onload();
  await Promise.all([denied, second]);
  assert.deepEqual(fixture.browser.adsbygoogle, []);
  await assert.rejects(loadGoogleAdSdk(sdkArgs(fixture, { canLoad: () => firstAllowed })), /not permitted/);
  assert.equal(fixture.appended.length, 1);
});

test('revocation before insertion and unmanaged installations are rejected without a network surface', async () => {
  const fixture = sdkFixture();
  let checks = 0;
  await assert.rejects(loadGoogleAdSdk(sdkArgs(fixture, { canLoad: () => ++checks === 1 })), /permission changed/);
  assert.equal(fixture.appended.length, 0);
  assert.equal(fixture.created[0].removed, true);
  const unmanaged = sdkFixture({ unmanaged: true });
  await assert.rejects(loadGoogleAdSdk(sdkArgs(unmanaged)), /unmanaged/);
  assert.equal(unmanaged.created.length, 0);
  assert.equal(unmanaged.browser.adsbygoogle, undefined);
});

test('SDK failure removes its element and permits a later deliberate retry', async () => {
  const fixture = sdkFixture();
  const attempt = loadGoogleAdSdk(sdkArgs(fixture));
  const failed = assert.rejects(attempt, /unavailable/);
  fixture.appended[0].onerror(); await failed;
  assert.equal(fixture.appended[0].removed, true);
  const retry = loadGoogleAdSdk(sdkArgs(fixture));
  assert.equal(fixture.appended.length, 2);
  fixture.appended[1].onload(); await retry;
  assert.deepEqual(fixture.browser.adsbygoogle, []);
});

test('SDK timeout settles and removes the local fake script', async () => {
  const fixture = sdkFixture();
  await assert.rejects(loadGoogleAdSdk(sdkArgs(fixture, { loadTimeoutMs: 100 })), /timed out/);
  assert.equal(fixture.appended.length, 1);
  assert.equal(fixture.appended[0].removed, true);
  assert.equal(fixture.appended[0].onload, null);
  assert.deepEqual(fixture.browser.adsbygoogle, []);
});

test('one surface excludes overlapping formats and old leases cannot release a new ad', () => {
  releaseAllAdSurfaces();
  const events = [];
  const unsubscribe = subscribeAdSurface(owner => events.push(owner));
  const stopBrokenListener = subscribeAdSurface(() => { throw Error('isolated listener error'); });
  try {
    assert.equal(acquireAdSurface(''), null);
    const banner = acquireAdSurface('banner:banner_base');
    assert.equal(banner.isActive(), true);
    assert.equal(acquireAdSurface('h5:return_to_base'), null);
    releaseAllAdSurfaces();
    assert.equal(banner.isActive(), false);
    const h5 = acquireAdSurface('h5:return_to_base');
    banner.release();
    assert.equal(h5.isActive(), true, 'a stale banner callback cannot release the current H5 surface');
    releaseBannerAdSurface();
    assert.equal(h5.isActive(), true);
    h5.release();
    const nextBanner = acquireAdSurface('banner:banner_guide');
    releaseBannerAdSurface();
    assert.equal(nextBanner.isActive(), false);
    assert.ok(events.includes('banner:banner_base'));
    assert.ok(events.includes('h5:return_to_base'));
    assert.equal(events.at(-1), null);
  } finally { unsubscribe(); stopBrokenListener(); releaseAllAdSurfaces(); }
});
