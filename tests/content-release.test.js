import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { testIdentity } from './helpers/content-fixture.mjs';
import { CONTENT_PUBLIC_JWK } from '../assets/content-loader/trust.js';

async function fixture(t) {
  const temporary = await mkdtemp(join(tmpdir(), 'zvt-content-release-unit-')), root = join(temporary, 'project');
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const identity = testIdentity();
  async function put(path, body) { const target = join(root, path); await mkdir(dirname(target), { recursive: true }); await writeFile(target, body); }
  for (const path of ['scripts/content-release.mjs', 'scripts/content-manifest.mjs', 'assets/content-loader/core.js']) {
    await mkdir(dirname(join(root, path)), { recursive: true }); await copyFile(new URL('../' + path, import.meta.url), join(root, path));
  }
  let trust = await readFile(new URL('../assets/content-loader/trust.js', import.meta.url), 'utf8');
  // Only this disposable fixture trusts a new ephemeral unit-test identity.
  for (const field of ['x', 'y', 'kid']) trust = trust.replaceAll(CONTENT_PUBLIC_JWK[field], identity.publicJwk[field]);
  await put('assets/content-loader/trust.js', trust);
  await put('scripts/build-battle-kernel.mjs', 'export async function buildBattleKernel() {} // kernel generation tested separately');
  await put('package.json', '{"type":"module"}');
  await put('scr/main.js', 'export async function init() {}');
  await put('assets/game.css', 'body {color: green}');
  const config = JSON.parse(await readFile(new URL('../content/release.json', import.meta.url), 'utf8'));
  await put('content/release.json', JSON.stringify(config));
  const keyPath = join(temporary, 'ephemeral-test-key.pem'), passwordPath = join(temporary, 'unit-password.txt');
  const password = 'synthetic-unit-password-only';
  await writeFile(keyPath, identity.privateKey.export({ format: 'pem', type: 'pkcs8', cipher: 'aes-256-cbc', passphrase: password }));
  await writeFile(passwordPath, password);
  const run = (action, env = {}) => spawnSync(process.execPath, [join(root, 'scripts/content-release.mjs'), action], {
    encoding: 'utf8', timeout: 15000, env: { ...process.env, ZVT_CONTENT_SIGNING_KEY_FILE: keyPath, ZVT_CONTENT_SIGNING_PASSWORD_FILE: passwordPath, ...env },
  });
  return { root, temporary, put, config, run, password };
}

test('release build verification rejects unsigned content and writes metadata only after correct signing', async t => {
  const item = await fixture(t);
  const missing = item.run('verify'); assert.notEqual(missing.status, 0); assert.match(missing.stderr, /missing or malformed/);
  const absentKey = item.run('sign', { ZVT_CONTENT_SIGNING_KEY_FILE: '' });
  assert.notEqual(absentKey.status, 0); assert.match(absentKey.stderr, /existing external encrypted content key/);
  const signed = item.run('sign'); assert.equal(signed.status, 0, signed.stderr);
  assert.equal(signed.stdout.includes(item.password), false); assert.equal(signed.stderr.includes(item.password), false);
  const verified = item.run('verify', { ZVT_CONTENT_SIGNING_KEY_FILE: '', ZVT_CONTENT_SIGNING_PASSWORD_FILE: '' });
  assert.equal(verified.status, 0, verified.stderr);
  const metadata = await readFile(join(item.root, 'server/contentVersion.generated.js'), 'utf8');
  assert.match(metadata, /CONTENT_MANIFEST_SHA256 = "[a-f0-9]{64}"/);
  assert.equal(metadata.includes('PRIVATE KEY'), false);
  const manifest = JSON.parse(await readFile(join(item.root, 'content/manifest.json'), 'utf8'));
  assert.equal(manifest.signature.value.length, 86); assert.equal(manifest.manifest.packs.flatMap(pack => pack.files).length, 2);
});

test('changed content fails strict verification and cannot reuse the previous version or sequence', async t => {
  const item = await fixture(t); assert.equal(item.run('sign').status, 0);
  const original = await readFile(join(item.root, 'content/manifest.json'), 'utf8');
  await item.put('scr/main.js', 'export async function init() { return "changed"; }');
  const stale = item.run('verify'); assert.notEqual(stale.status, 0); assert.match(stale.stderr, /manifest is stale/);
  const conflict = item.run('sign'); assert.notEqual(conflict.status, 0); assert.match(conflict.stderr, /higher sequence and a new content version/);
  assert.equal(await readFile(join(item.root, 'content/manifest.json'), 'utf8'), original);
  await item.put('content/release.json', JSON.stringify({ ...item.config, sequence: item.config.sequence + 1, version: 'unit-next-release' }));
  assert.equal(item.run('sign').status, 0); assert.equal(item.run('verify').status, 0);
});

test('a different signing key cannot replace the pinned identity or overwrite the public manifest', async t => {
  const item = await fixture(t); assert.equal(item.run('sign').status, 0);
  const original = await readFile(join(item.root, 'content/manifest.json'), 'utf8');
  const otherPath = join(item.temporary, 'different-unit-key.pem');
  await writeFile(otherPath, testIdentity().privateKey.export({ format: 'pem', type: 'pkcs8', cipher: 'aes-256-cbc', passphrase: item.password }));
  const rejected = item.run('sign', { ZVT_CONTENT_SIGNING_KEY_FILE: otherPath });
  assert.notEqual(rejected.status, 0); assert.match(rejected.stderr, /does not match the pinned public key/);
  assert.equal(rejected.stderr.includes(item.password), false);
  assert.equal(await readFile(join(item.root, 'content/manifest.json'), 'utf8'), original);
});

test('private artifacts and symlinks cannot become signed public content', async t => {
  const item = await fixture(t);
  await item.put('assets/private.key', 'synthetic-private-marker');
  const rejected = item.run('sign'); assert.notEqual(rejected.status, 0); assert.match(rejected.stderr, /Private artifact/);
  assert.equal(rejected.stderr.includes('synthetic-private-marker'), false);
  await rm(join(item.root, 'assets/private.key'));
  const { symlink } = await import('node:fs/promises');
  await symlink(join(item.temporary, 'unit-password.txt'), join(item.root, 'assets/public.txt'));
  const linked = item.run('sign'); assert.notEqual(linked.status, 0); assert.match(linked.stderr, /symbolic link/);
});
