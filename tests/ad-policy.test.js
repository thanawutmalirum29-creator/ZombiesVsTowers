import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getConfig } from '../server/config.js';
import { adPolicy, parseAdOrigins, parseAdRegions, parseDisplayUnits } from '../server/adPolicy.js';
import { advertisementConfig, rejectAdCallback } from '../server/advertisements.js';
import {
  AD_CONTROL_SCHEMA_VERSION, AD_FORMATS, ALL_AD_PLACEMENTS, BANNER_PLACEMENTS, H5_PLACEMENTS,
  defaultAdControls, mergeAdControls, normalizeAdControls, validateAdControlsPatch,
} from '../scr/shared/adControlPolicy.js';

// These identifiers are local validation fixtures. No provider is loaded or called.
const ORIGIN = 'https://game.example';
const PAGES = 'https://zvt-test.pages.dev';
const PUBLISHER = 'ca-pub-0000000000000000';
const UNITS = Object.fromEntries(Object.keys(BANNER_PLACEMENTS).map((id, index) => [id, String(1000000000 + index)]));

function enabledControls() {
  const controls = defaultAdControls();
  controls.masterEnabled = true;
  controls.publisherId = PUBLISHER;
  controls.formats = Object.fromEntries(AD_FORMATS.map(id => [id, true]));
  controls.placements = Object.fromEntries(ALL_AD_PLACEMENTS.map(id => [id, true]));
  controls.bannerAdUnits = { ...UNITS };
  return controls;
}

function readyEnvironment(changes = {}) {
  return {
    ENVIRONMENT: 'production', APP_ORIGIN: ORIGIN, PAGES_ORIGIN: PAGES,
    ADS_MODE: 'LIVE', ADS_PROVIDER: 'google-h5', ADS_PUBLISHER_ID: PUBLISHER,
    ADS_APPROVED: 'true', ADS_DISPLAY_APPROVED: 'true', ADS_H5_APPROVED: 'true',
    ADS_ADMOB_APPROVED: 'true', ADS_WEBSITE_APPROVED: 'true', ADS_PRIVACY_READY: 'true',
    ADS_CMP_ID: '42', ADS_REVIEWED_REGIONS_JSON: '["TH","DE"]',
    ADS_APPROVED_ORIGINS_JSON: JSON.stringify([ORIGIN]),
    ADS_DISPLAY_AD_UNITS_JSON: JSON.stringify(UNITS),
    ...changes,
  };
}

function readyConfig(changes = {}, requestOrigin = ORIGIN) {
  return getConfig(readyEnvironment(changes), { url: requestOrigin + '/', cf: { country: 'TH' } });
}

function settings(changes = {}) {
  return { adsMode: 'LIVE', adDailyLimit: 3, adControls: enabledControls(), ...changes };
}

function assertClosed(policy, label) {
  assert.equal(policy.mode, 'OFF', label);
  assert.ok(Object.values(policy.effectiveFormats).every(value => value === false), label);
  assert.ok(Object.values(policy.placements).every(value => value === false), label);
  assert.ok(Object.values(policy.display.placements).every(value => value === false), label);
}

test('missing deployment and saved controls leave every channel and placement OFF', () => {
  const controls = defaultAdControls();
  assert.equal(controls.schemaVersion, AD_CONTROL_SCHEMA_VERSION);
  assert.equal(controls.masterEnabled, false);
  assert.ok(Object.values(controls.formats).every(value => value === false));
  assert.ok(Object.values(controls.placements).every(value => value === false));
  assert.equal(Object.keys(BANNER_PLACEMENTS).length, 7);
  assert.equal(H5_PLACEMENTS.after_battle.type, 'next');
  assert.equal(H5_PLACEMENTS.return_to_base.type, 'browse');
  assertClosed(adPolicy(getConfig({}), {}), 'empty environment');
  assertClosed(adPolicy(readyConfig(), { adsMode: 'LIVE', adDailyLimit: 3 }), 'missing saved controls');
  assertClosed(adPolicy(readyConfig(), settings({ adControls: controls })), 'default owner switches');
});

test('the effective server policy requires every deployment approval and privacy capability', () => {
  const ready = adPolicy(readyConfig(), settings());
  assert.equal(ready.mode, 'LIVE');
  assert.equal(ready.effectiveFormats.banner, true);
  assert.equal(ready.effectiveFormats.interstitial, true);
  for (const change of [
    { ADS_MODE: 'OFF' }, { ADS_MODE: 'TEST' }, { ADS_MODE: 'broken' },
    { ADS_APPROVED: 'false' }, { ADS_APPROVED: 'TRUE' }, { ADS_APPROVED: 1 },
    { ADS_WEBSITE_APPROVED: 'false' }, { ADS_APPROVED_ORIGINS_JSON: '[]' },
    { ADS_PUBLISHER_ID: '' }, { ADS_PUBLISHER_ID: 'ca-pub-1111111111111111' },
    { ADS_PRIVACY_READY: 'false' }, { ADS_CMP_ID: '' }, { ADS_CMP_ID: '0' },
    { ADS_CMP_ID: 'not-a-cmp' }, { ADS_REVIEWED_REGIONS_JSON: '[]' },
    { ADS_REVIEWED_REGIONS_JSON: '["TH",5]' },
  ]) assertClosed(adPolicy(readyConfig(change), settings()), JSON.stringify(change));
});

test('saved OFF, missing or malformed modes never inherit a LIVE deployment', () => {
  for (const adsMode of ['OFF', 'TEST', 'LIVE ', 'broken', '', null, undefined, 7, true, {}, []]) {
    const policy = adPolicy(readyConfig(), settings({ adsMode }));
    assertClosed(policy, 'saved mode ' + JSON.stringify(adsMode));
    if (!['OFF', 'TEST'].includes(adsMode)) assert.equal(policy.requestedMode, 'OFF');
  }
  const missing = settings(); delete missing.adsMode;
  assertClosed(adPolicy(readyConfig(), missing), 'absent saved mode');
});

test('Display, H5 and native approval states remain separate', () => {
  const displayOnly = adPolicy(readyConfig({ ADS_H5_APPROVED: 'false' }), settings());
  assert.equal(displayOnly.effectiveFormats.banner, true);
  assert.equal(displayOnly.effectiveFormats.interstitial, false);
  const h5Only = adPolicy(readyConfig({ ADS_DISPLAY_APPROVED: 'false' }), settings());
  assert.equal(h5Only.effectiveFormats.banner, false);
  assert.equal(h5Only.effectiveFormats.interstitial, true);
  const mockName = adPolicy(readyConfig({ ADS_PROVIDER: 'mock' }), settings());
  assert.equal(mockName.effectiveFormats.interstitial, false);
  for (const policy of [displayOnly, h5Only, mockName, adPolicy(readyConfig(), settings())]) {
    assert.equal(policy.effectiveFormats.android, false);
    assert.equal(policy.readiness.admob.configurationReady, false);
    assert.equal(policy.readiness.admob.reason, 'native_sdk_missing');
    assert.equal(policy.effectiveFormats.rewarded, false);
    assert.equal(policy.readiness.rewardVerification.available, false);
  }
});

test('owner reports of approval cannot supply missing deployment permissions', () => {
  const controls = enabledControls();
  Object.assign(controls.reported, { website: 'approved', display: 'approved', h5: 'approved',
    admob: 'approved', privacy: 'ready', adsTxt: 'detected' });
  const policy = adPolicy(readyConfig({ ADS_APPROVED: 'false', ADS_PRIVACY_READY: 'false',
    ADS_DISPLAY_APPROVED: 'false', ADS_H5_APPROVED: 'false', ADS_ADMOB_APPROVED: 'false' }), settings({ adControls: controls }));
  assertClosed(policy, 'reported approval is informational');
  assert.equal(policy.readiness.privacy.ready, false);
  assert.equal(policy.readiness.display.approved, false);
  assert.equal(policy.readiness.h5.approved, false);
});

test('master, format, individual placement and emergency switches intersect', () => {
  for (const patch of [{ masterEnabled: false }, { emergencyDisabled: true }]) {
    assertClosed(adPolicy(readyConfig(), settings({ adControls: mergeAdControls(enabledControls(), patch) })), JSON.stringify(patch));
  }
  for (const placementId of ALL_AD_PLACEMENTS) {
    const controls = mergeAdControls(enabledControls(), { placements: { [placementId]: false } });
    const policy = adPolicy(readyConfig(), settings({ adControls: controls }));
    const output = Object.hasOwn(BANNER_PLACEMENTS, placementId) ? policy.display.placements : policy.placements;
    assert.equal(output[placementId], false, placementId);
  }
  const noBanner = adPolicy(readyConfig(), settings({ adControls: mergeAdControls(enabledControls(), { formats: { banner: false } }) }));
  assert.equal(noBanner.display.enabled, false);
  assert.equal(noBanner.effectiveFormats.interstitial, true);
  const noH5 = adPolicy(readyConfig(), settings({ adControls: mergeAdControls(enabledControls(), { formats: { interstitial: false } }) }));
  assert.equal(noH5.effectiveFormats.interstitial, false);
  assert.equal(noH5.effectiveFormats.banner, true);
});

test('mock policy exists only in explicitly selected development or staging', () => {
  for (const environment of ['development', 'staging']) {
    const config = getConfig({ ENVIRONMENT: environment, APP_ORIGIN: ORIGIN, ADS_MODE: 'TEST', ADS_PROVIDER: 'mock' });
    const policy = adPolicy(config, settings({ adsMode: 'TEST' }));
    assert.equal(policy.mode, 'TEST', environment);
    assert.equal(policy.test, true);
    assert.equal(policy.display.provider, 'mock');
    assert.equal(policy.display.approved, false);
    assert.ok(Object.values(policy.display.adUnits).every(value => value === ''));
    assert.equal(policy.effectiveFormats.rewarded, true);
    assert.equal(policy.effectiveFormats.android, false);
    assert.equal(policy.readiness.rewardVerification.available, false);
  }
  for (const change of [
    { ENVIRONMENT: 'production' }, { ENVIRONMENT: 'unknown' },
    { ENVIRONMENT: 'staging', ADS_PROVIDER: 'google-h5' },
    { ENVIRONMENT: 'staging', ADS_MODE: 'OFF' },
  ]) {
    const config = getConfig({ APP_ORIGIN: ORIGIN, ADS_MODE: 'TEST', ADS_PROVIDER: 'mock', ...change });
    assertClosed(adPolicy(config, settings({ adsMode: 'TEST' })), JSON.stringify(change));
  }
});

test('only an exact approved application origin and matched unit can enable a banner', () => {
  assertClosed(adPolicy(readyConfig({}, PAGES), settings()), 'unapproved Pages origin');
  const pagesReady = readyConfig({ ADS_APPROVED_ORIGINS_JSON: JSON.stringify([PAGES]) }, PAGES);
  assert.equal(adPolicy(pagesReady, settings()).display.enabled, true);
  assert.throws(() => readyConfig({}, 'https://preview.zvt-test.pages.dev'), { code: 'INVALID_ORIGIN' });
  const controls = enabledControls();
  controls.bannerAdUnits.banner_base = '1999999999';
  const mismatch = adPolicy(readyConfig(), settings({ adControls: controls }));
  assert.equal(mismatch.display.placements.banner_base, false);
  assert.equal(mismatch.display.adUnits.banner_base, '');
  assert.equal(mismatch.display.placements.banner_guide, true);
  const noUnits = adPolicy(readyConfig({ ADS_DISPLAY_AD_UNITS_JSON: '{}' }), settings());
  assert.equal(noUnits.effectiveFormats.banner, false);
  assert.equal(noUnits.effectiveFormats.interstitial, true);
});

test('daily limits fail closed and longer owner intervals reach both public formats', () => {
  for (const [input, expected] of [[0, 0], [1, 1], [3, 3], [99, 3], [-1, 0],
    ['0', 0], ['3', 0], ['bad', 0], [null, 0], [undefined, 0], [1.5, 0], [Infinity, 0]]) {
    assert.equal(adPolicy(readyConfig(), settings({ adDailyLimit: input })).dailyLimit, expected, String(input));
  }
  for (const minimumIntervalSeconds of [600, 7200, 86400]) {
    const controls = mergeAdControls(enabledControls(), { minimumIntervalSeconds, dailyLimit: 1 });
    const policy = advertisementConfig(readyConfig(), settings({ adControls: controls }));
    assert.equal(policy.minimumIntervalSeconds, minimumIntervalSeconds);
    assert.equal(policy.display.minimumIntervalSeconds, minimumIntervalSeconds);
    assert.equal(policy.dailyLimit, 1);
  }
});

test('schema rejects unknown permission fields, coercion, unsafe IDs and out-of-range limits', () => {
  const invalid = [
    { approved: true }, { privacyReady: true }, { rewardVerificationAvailable: true },
    { schemaVersion: 2 }, { masterEnabled: 'true' }, { emergencyDisabled: 0 },
    { formats: { autoAds: true } }, { formats: { banner: 1 } },
    { placements: { unknown: true } }, { placements: { banner_base: 'true' } },
    { bannerAdUnits: { banner_base: '<script>' } }, { bannerAdUnits: { banner_base: 1234567890 } },
    { bannerAdUnits: { return_to_base: '1234567890' } },
    { publisherId: 'pub-0000000000000000' }, { publisherId: PUBLISHER + '\n' },
    { androidAppId: 'ca-app-pub-0000000000000000/1234567890' },
    { androidAdUnits: { rewarded: 'ca-app-pub-0000000000000000~1234567890' } },
    { reported: { privacy: 'approved' } }, { reported: { rewardVerification: 'approved' } },
    ...[599, 86401, 600.5, '600', NaN].map(minimumIntervalSeconds => ({ minimumIntervalSeconds })),
    ...[-1, 4, 1.5, '3', NaN].map(dailyLimit => ({ dailyLimit })),
    JSON.parse('{"__proto__":{"masterEnabled":true}}'),
  ];
  for (const patch of invalid) {
    assert.throws(() => validateAdControlsPatch(patch), TypeError, JSON.stringify(patch));
    const malformed = { ...enabledControls(), ...patch };
    const policy = adPolicy(readyConfig(), settings({ adControls: malformed }));
    assertClosed(policy, JSON.stringify(patch));
    assert.equal(policy.emergencyDisabled, true);
  }
  for (const value of [null, undefined, false, [], 'LIVE']) {
    assertClosed(adPolicy(readyConfig(), settings({ adControls: value })), JSON.stringify(value));
  }
});

test('partial updates retain unrelated switches without clearing a corruption emergency', () => {
  const before = enabledControls();
  const after = mergeAdControls(before, { placements: { banner_base: false }, reported: { adsTxt: 'detected' } });
  assert.equal(after.placements.banner_base, false);
  assert.equal(after.placements.banner_guide, true);
  assert.equal(after.reported.adsTxt, 'detected');
  assert.equal(after.reported.website, before.reported.website);
  assert.equal(before.placements.banner_base, true, 'merge does not mutate the saved input');
  const corrupt = { ...before, formats: { banner: 'true' } };
  const repairedPart = mergeAdControls(corrupt, { masterEnabled: true, formats: { banner: true } });
  assert.equal(repairedPart.emergencyDisabled, true);
  assertClosed(adPolicy(readyConfig(), settings({ adControls: repairedPart })), 'incomplete repair');
  const copy = normalizeAdControls(before); copy.placements.banner_guide = false;
  assert.equal(before.placements.banner_guide, true);
});

test('deployment parsers reject untrusted origins, injected units and malformed region lists', () => {
  assert.deepEqual(parseAdOrigins(JSON.stringify([ORIGIN, ORIGIN, PAGES, 'https://evil.example', 'https://preview.zvt-test.pages.dev']), [ORIGIN, PAGES]), [ORIGIN, PAGES]);
  for (const value of ['not json', '{}', 'null', JSON.stringify(Array(9).fill(ORIGIN))])
    assert.deepEqual(parseAdOrigins(value, [ORIGIN]), [], value);
  for (const origin of ['http://game.example', ORIGIN + '/', ORIGIN + '/path', 'https://user:pass@game.example', ORIGIN + '?x=1'])
    assert.deepEqual(parseAdOrigins(JSON.stringify([origin]), [origin]), [], origin);
  assert.deepEqual(parseDisplayUnits(JSON.stringify({ banner_base: UNITS.banner_base, banner_guide: 1234567890 })), { banner_base: UNITS.banner_base });
  for (const value of ['null', '[]', 'not json', '{"unknown":"1234567890"}', '{"__proto__":{"polluted":true}}'])
    assert.deepEqual(parseDisplayUnits(value), {}, value);
  assert.deepEqual(parseDisplayUnits('{"banner_base":"<script>","banner_guide":"123"}'), {});
  assert.equal({}.polluted, undefined);
  assert.deepEqual(parseAdRegions('["TH","DE","TH"]'), ['TH', 'DE']);
  for (const value of ['not json', '{}', 'null', '["th"]', '["Thailand"]', '["TH",null]', '["TH",5]', JSON.stringify(Array(251).fill('TH'))])
    assert.deepEqual(parseAdRegions(value), [], value);
});

test('public configuration never claims verified reward or native economy availability', () => {
  const ads = advertisementConfig(readyConfig(), settings());
  assert.equal(ads.rewardVerificationAvailable, false);
  assert.equal(ads.rewardedEconomyEnabled, false);
  assert.equal(ads.rewardedOffers.available, false);
  assert.equal(ads.effectiveFormats.rewarded, false);
  assert.equal(ads.effectiveFormats.android, false);
  for (const [id, placement] of Object.entries(H5_PLACEMENTS))
    if (placement.type === 'reward') assert.equal(ads.placements[id], false, id);
  assert.throws(rejectAdCallback, { code: 'UNVERIFIED_AD_CALLBACK', status: 403 });
  const off = advertisementConfig(readyConfig({ ADS_MODE: 'OFF' }), settings());
  assert.equal(off.publisherId, '');
  assert.equal(off.display.publisherId, '');
  assert.equal(off.mode, 'OFF');
});
