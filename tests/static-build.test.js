import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const publicConfig = await readFile(new URL('../android/app-config.properties', import.meta.url), 'utf8');
function publicValue(key) {
  const entry = publicConfig.split(/\r?\n/).find(line => line.trim().startsWith(key + '='));
  assert.ok(entry, 'Missing public Android identity field: ' + key);
  return entry.slice(entry.indexOf('=') + 1).trim();
}
const expectedLinks = [{
  relation: ['delegate_permission/common.handle_all_urls'],
  target: {
    namespace: 'android_app', package_name: publicValue('applicationId'),
    sha256_cert_fingerprints: [publicValue('appSigningCertificateSha256').replaceAll(':', '').toUpperCase().match(/.{2}/g).join(':')],
  },
}];

// All rejection fixtures contain synthetic markers, never real signing data.
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'zvt-static-build-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  async function put(path, value = 'synthetic fixture') {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), value);
  }
  await mkdir(join(root, 'scripts'));
  await mkdir(join(root, 'server'));
  for (const script of ['build.mjs']) {
    await copyFile(new URL('../scripts/' + script, import.meta.url), join(root, 'scripts', script));
  }
  // This fixture isolates the public-file audit. Real kernel generation and signed
  // manifest verification have their own tests; production build has no bypass.
  await put('scripts/build-battle-kernel.mjs', 'export async function buildBattleKernel() {}');
  await put('scripts/content-manifest.mjs', 'export async function verifyContentRelease() {}');
  await put('scripts/check-startup-assets.mjs', 'export async function verifyStartupArtwork() {}');
  for (const path of ['index.html', 'about.html', 'privacy.html', 'terms.html', '_headers', '404.html', 'sw.js', 'favicon.ico', 'content/manifest.json', 'assets/game.txt', 'scr/game.js']) await put(path);
  await put('ads.txt', await readFile(new URL('../ads.txt', import.meta.url), 'utf8'));
  await put('android/app-config.properties', publicConfig);
  await put('.well-known/assetlinks.json', await readFile(new URL('../.well-known/assetlinks.json', import.meta.url), 'utf8'));
  return { root, put, run: () => spawnSync(process.execPath, [join(root, 'scripts/build.mjs')], { encoding: 'utf8', timeout: 10000 }) };
}

test('website ships the original app certificate and only the required well-known asset', async t => {
  const build = await fixture(t);
  await build.put('.well-known/signing-password.txt');
  await build.put('android/private.jks');
  await build.put('release.apk');
  await build.put('admin/index.html');
  await build.put('backup-tools.html');
  await build.put('server/auth.js');
  const result = build.run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(await readFile(join(build.root, 'dist/.well-known/assetlinks.json'), 'utf8')), expectedLinks);
  assert.deepEqual(await readdir(join(build.root, 'dist/.well-known')), ['assetlinks.json']);
  assert.equal((await readFile(join(build.root, 'dist/ads.txt'), 'utf8')).trim(), 'google.com, pub-7010717484217313, DIRECT, f08c47fec0942fa0');
  assert.deepEqual((await readdir(join(build.root, 'dist'))).sort(), ['.well-known', '404.html', '_headers', 'about.html', 'ads.txt', 'assets', 'content', 'favicon.ico', 'index.html', 'privacy.html', 'scr', 'sw.js', 'terms.html'].sort());
});

test('signing keys, passwords, Android packages and sources cannot enter public assets', async t => {
  const build = await fixture(t);
  for (const path of ['assets/release.jks', 'assets/release.keystore.backup', 'assets/upload.p12', 'assets/private.key', 'assets/app.apk', 'assets/app.aab', 'assets/app.apks', 'assets/signing-password.txt', 'assets/keystore.properties', 'assets/.env.production', 'assets/android/AndroidManifest.xml', 'assets/admin/index.html', 'assets/control/auth.js', 'assets/console/admin.js', 'assets/backup-tools.js']) {
    await build.put(path);
    const result = build.run();
    assert.notEqual(result.status, 0, path);
    assert.match(result.stderr, /Private development artifact/);
    assert.equal(result.stderr.includes('synthetic fixture'), false);
    await assert.rejects(readdir(join(build.root, 'dist')), { code: 'ENOENT' });
    await rm(join(build.root, path), { force: true });
  }
});

test('a public-looking symlink cannot expose files outside the asset allowlist', async t => {
  const build = await fixture(t);
  await build.put('private.txt');
  await symlink(join(build.root, 'private.txt'), join(build.root, 'assets/texture.webp'));
  const result = build.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Symbolic link in static assets/);
  await assert.rejects(readdir(join(build.root, 'dist')), { code: 'ENOENT' });
});

test('malformed, mismatched or expanded Android associations fail before any public copy', async t => {
  const build = await fixture(t);
  const extraCertificate = structuredClone(expectedLinks);
  extraCertificate[0].target.sha256_cert_fingerprints.push('AA:'.repeat(31) + 'AA');
  const extraField = structuredClone(expectedLinks);
  extraField[0].target.private_key = 'synthetic fixture';
  const uploadCertificate = structuredClone(expectedLinks);
  uploadCertificate[0].target.sha256_cert_fingerprints = [publicValue('uploadCertificateSha256')];
  assert.match(uploadCertificate[0].target.sha256_cert_fingerprints[0], /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/);
  assert.notDeepEqual(uploadCertificate, expectedLinks);
  const wrongPackage = structuredClone(expectedLinks);
  wrongPackage[0].target.package_name = 'com.example.other';
  for (const links of [[], extraCertificate, extraField, uploadCertificate, wrongPackage, [{ ...expectedLinks[0], relation: ['delegate_permission/common.get_login_creds'] }]]) {
    await build.put('.well-known/assetlinks.json', JSON.stringify(links));
    const result = build.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Invalid Android Digital Asset Links/);
    await assert.rejects(readdir(join(build.root, 'dist')), { code: 'ENOENT' });
  }
});

test('AdSense ownership is passive and production ads stay disabled until provider approval', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
  const ads = await readFile(new URL('../ads.txt', import.meta.url), 'utf8');
  assert.ok(html.includes('<meta name="google-adsense-account" content="ca-pub-7010717484217313">'));
  assert.ok(!html.includes('pagead2.googlesyndication.com'), 'must not load third-party ads prior to approval');
  assert.equal(ads.trim(), 'google.com, pub-7010717484217313, DIRECT, f08c47fec0942fa0');
  assert.ok(ads.endsWith(String.fromCharCode(10)));
  assert.equal(config.vars.ADS_PUBLISHER_ID, 'ca-pub-7010717484217313');
  assert.equal(config.vars.ADS_MODE, 'OFF');
  assert.equal(config.vars.ADS_APPROVED, 'false');
  assert.equal(config.vars.ADS_PRIVACY_READY, 'false');
  assert.equal(config.env.staging.vars.ADS_PUBLISHER_ID, '');
});
