import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { nativeContext, nativeUpdateDecision, validateNativePolicy, NATIVE_POLICY_PATH } from '../assets/content-loader/compatibility.js';
import { ContentUpdater, downloadConcurrency, partialCheckpointBytes } from '../assets/content-loader/updater.js';
import { ContentError, sha256, requireOnlineStatus } from '../assets/content-loader/core.js';
import { APP_BUILD, CANONICAL_ORIGIN, BOOTSTRAP_PATHS } from '../assets/content-loader/trust.js';
import { testIdentity, testRelease, statusFor } from './helpers/content-fixture.mjs';

const policy = { schema: 1, applicationId: 'com.zombiesvstowers.game', nativeMinVersionCode: 1,
  nativeMinProtocolVersion: 0, latestVersionCode: 2, downloads: {
    direct: { versionCode: 2, versionName: '2.0.3', url: 'https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/releases/download/unit-fixture/game.apk', sha256: 'a'.repeat(64) },
    play: { versionCode: 2, versionName: '2.0.3', url: 'https://play.google.com/store/apps/details?id=com.zombiesvstowers.game', sha256: null },
  } };
function storage() { const data = new Map(); return { getItem: key => data.get(key) || null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) }; }

test('native launch hints are bounded UX metadata and stripped while OAuth markers survive', () => {
  const tab = storage(); let cleaned;
  const result = nativeContext({ href: CANONICAL_ORIGIN + '/?zvt_native=android&zvt_native_build=2&zvt_native_protocol=1&zvt_native_channel=play&auth_result=ready#alpha',
    storage: tab, replaceURL: value => { cleaned = value; } });
  assert.deepEqual(result, { platform: 'android', versionCode: 2, protocolVersion: 1, channel: 'play', source: 'launch_hint' });
  assert.equal(cleaned.searchParams.has('zvt_native'), false); assert.equal(cleaned.searchParams.get('auth_result'), 'ready'); assert.equal(cleaned.hash, '#alpha');
  assert.deepEqual(nativeContext({ href: CANONICAL_ORIGIN, storage: tab }), result, 'same-tab auth reload retains only the UX hint');
  const oldLaunch = nativeContext({ href: CANONICAL_ORIGIN, referrer: 'android-app://com.zombiesvstowers.game/', storage: tab });
  assert.equal(oldLaunch.versionCode, null, 'an old launch never inherits the last installed-version claim');
  assert.equal(oldLaunch.source, 'android_referrer');
  assert.equal(nativeContext({ href: CANONICAL_ORIGIN, storage: tab }).platform, 'web');
  const invalid = nativeContext({ href: CANONICAL_ORIGIN + '/?zvt_native=android&zvt_native_build=Infinity&zvt_native_protocol=-1&zvt_native_channel=admin' });
  assert.equal(invalid.versionCode, null); assert.equal(invalid.protocolVersion, null); assert.equal(invalid.channel, 'unknown');
  assert.equal(nativeContext({ href: CANONICAL_ORIGIN, referrer: 'android-app://unrelated.app/' }).platform, 'web');
});

test('ordinary content updates do not require an APK; native minimum and delivery channel are separate', () => {
  assert.equal(nativeUpdateDecision(policy, { platform: 'web' }).kind, 'content');
  assert.equal(nativeUpdateDecision(policy, { platform: 'android', versionCode: 1, protocolVersion: 0, channel: 'direct' }).kind, 'content');
  assert.equal(nativeUpdateDecision(policy, { platform: 'android', versionCode: null, protocolVersion: null }).kind, 'content');
  const next = { ...policy, nativeMinVersionCode: 2, nativeMinProtocolVersion: 1 };
  assert.equal(nativeUpdateDecision(next, { platform: 'web' }).required, false);
  const direct = nativeUpdateDecision(next, { platform: 'android', versionCode: 1, protocolVersion: 0, channel: 'direct' });
  assert.equal(direct.kind, 'native_required'); assert.equal(direct.download, policy.downloads.direct);
  const play = nativeUpdateDecision(next, { platform: 'android', versionCode: 1, protocolVersion: 0, channel: 'play' });
  assert.equal(play.download, policy.downloads.play, 'Play users never receive a direct APK as their update route');
  const unknown = nativeUpdateDecision({ ...next, downloads: { direct: policy.downloads.direct, play: null } }, { platform: 'android', versionCode: null, protocolVersion: null, channel: 'unknown' });
  assert.equal(unknown.kind, 'native_version_unknown'); assert.equal(unknown.download, null);
  assert.equal(nativeUpdateDecision(next, { platform: 'android', versionCode: 2, protocolVersion: 1, channel: 'direct' }).kind, 'content');
});

test('signed native policy cannot introduce arbitrary installers, URLs, package IDs or fake version minima', () => {
  for (const change of [{ applicationId: 'other.app' }, { nativeMinVersionCode: 3 }, { nativeMinProtocolVersion: -1 }, { executable: 'native.so' }])
    assert.throws(() => validateNativePolicy({ ...policy, ...change }), { code: 'NATIVE_POLICY_INVALID' });
  for (const url of ['https://attacker.invalid/game.apk', 'http://github.com/thanawutmalirum29-creator/ZombiesVsTowers/releases/download/a/game.apk',
    'https://github.com/another-owner/ZombiesVsTowers/releases/download/a/game.apk',
    'https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/releases/latest',
    'https://github.com/thanawutmalirum29-creator/ZombiesVsTowers/releases/download/a/game.apk?redirect=other'])
    assert.throws(() => validateNativePolicy({ ...policy, downloads: { ...policy.downloads, direct: { ...policy.downloads.direct, url } } }), { code: 'NATIVE_POLICY_INVALID' });
  assert.throws(() => validateNativePolicy({ ...policy, downloads: { ...policy.downloads, play: { ...policy.downloads.play, url: 'https://play.google.com/store/apps/details?id=other.app' } } }), { code: 'NATIVE_POLICY_INVALID' });
});

async function fixture(native, required = policy) {
  const identity = testIdentity();
  const content = await testRelease(identity, { sequence: 9, values: { '/scr/main.js': 'export async function init() {}', [NATIVE_POLICY_PATH]: JSON.stringify(required) } });
  const blobs = new Map(), downloaded = []; let activated = 0;
  const state = { active: 'previous-release', previous: null, highestSequence: 8, highestDigest: null };
  const store = { state: async () => ({ ...state }), partial: async () => null, remove: async () => {},
    readBlob: async file => blobs.get(file.sha256) || null,
    writeBlob: async (file, bytes) => { if (bytes.length !== file.bytes || await sha256(bytes) !== file.sha256) throw new ContentError('HASH_MISMATCH', 'test hash rejected'); blobs.set(file.sha256, bytes); },
    stage: async () => {}, cleanup: async () => {}, assertSpace: async () => {},
    activate: async release => { activated++; state.active = release.id; return state; },
  };
  const updater = new ContentUpdater({ store, native, requireNativePolicy: true, origin: CANONICAL_ORIGIN, publicJwk: identity.publicJwk, acquireLock: fn => fn(),
    fetcher: async url => { if (url.pathname === '/api/status') return Response.json(statusFor(content.release));
      downloaded.push(url.pathname); return new Response(content.bodies.get(url.pathname)); },
  });
  return { ...content, updater, store, state, downloaded, get activated() { return activated; } };
}

test('native requirement is checked from hashed signed content before game download or activation', async () => {
  const f = await fixture({ platform: 'android', versionCode: 1, protocolVersion: 0, channel: 'direct' }, { ...policy, nativeMinVersionCode: 2 });
  await assert.rejects(f.updater.install(f.release), { code: 'NATIVE_UPDATE_REQUIRED' });
  assert.deepEqual(f.downloaded, [NATIVE_POLICY_PATH]); assert.equal(f.activated, 0); assert.equal(f.state.active, 'previous-release');
  const web = await fixture({ platform: 'web' }, { ...policy, nativeMinVersionCode: 2 });
  await web.updater.install(web.release); assert.equal(web.activated, 1); assert.equal(web.state.active, web.release.id);
});

test('tampered native policy fails its signed hash, and a missing policy never means compatible', async () => {
  const f = await fixture({ platform: 'web' });
  const bytes = f.bodies.get(NATIVE_POLICY_PATH); bytes[10] ^= 1;
  await assert.rejects(f.updater.compatibility(f.release), { code: 'HASH_MISMATCH' }); assert.equal(f.activated, 0);
  await assert.rejects(f.updater.compatibility({ files: [] }), { code: 'NATIVE_POLICY_MISSING' });
});

test('native preflight uses verified download bytes when cache entries are evicted, while activation still requires stored files', async () => {
  const f = await fixture({ platform: 'web' });
  f.store.readBlob = async () => null; // A successful write does not promise permanent retention.
  const compatibility = await f.updater.compatibility(f.release);
  assert.equal(compatibility.decision.kind, 'content');
  assert.deepEqual(f.downloaded, [NATIVE_POLICY_PATH]);
  assert.equal(f.activated, 0);
  await assert.rejects(f.updater.install(f.release), { code: 'CACHE_INCOMPLETE' });
  assert.equal(f.activated, 0);
  assert.equal(f.state.active, 'previous-release');
});

test('bootstrap minimum remains a web reload, separate from installed Android build', async () => {
  const f = await fixture({ platform: 'web' });
  assert.throws(() => requireOnlineStatus(statusFor(f.release, { appMinVersion: APP_BUILD + 1 })), { code: 'BOOTSTRAP_UPDATE_REQUIRED' });
  assert.ok(BOOTSTRAP_PATHS.includes('/assets/content-loader/compatibility.js'));
  const deployed = JSON.parse(await readFile(new URL('../assets/native-compatibility.json', import.meta.url), 'utf8'));
  assert.equal(validateNativePolicy(deployed).nativeMinVersionCode, 1, 'current release keeps the existing APK compatible');
});

test('large-file or data-saver downloads serialize memory and cap checkpoint rewrite frequency', () => {
  assert.equal(downloadConcurrency([{ bytes: 1000 }], {}), 3);
  assert.equal(downloadConcurrency([{ bytes: 8 * 1024 * 1024 }], {}), 1);
  assert.equal(downloadConcurrency([{ bytes: 1000 }], { saveData: true }), 1);
  assert.equal(downloadConcurrency([{ bytes: 1000 }], { effectiveType: 'slow-2g' }), 1);
  assert.equal(partialCheckpointBytes(1024 * 1024), 512 * 1024);
  assert.equal(partialCheckpointBytes(64 * 1024 * 1024), 4 * 1024 * 1024);
});
