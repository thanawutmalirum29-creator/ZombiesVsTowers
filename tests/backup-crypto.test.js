import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encryptBackup, decryptBackup, validateBackupKey } from '../scripts/backup-crypto.mjs';

const pair = generateKeyPairSync('rsa', { modulusLength: 3072, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
test('private account SQL only leaves the runner as authenticated ciphertext', () => {
  const sql = Buffer.from("INSERT INTO players VALUES ('private-player','ผู้เล่น');");
  const envelope = encryptBackup(sql, pair.publicKey, 123456);
  assert.equal(JSON.stringify(envelope).includes('private-player'), false);
  assert.deepEqual(decryptBackup(envelope, pair.privateKey), sql);
  assert.notEqual(encryptBackup(sql, pair.publicKey).ciphertext, envelope.ciphertext);
  assert.equal(envelope.createdAt, 123456);
});
test('tampering, private keys in public configuration and weak RSA are rejected', () => {
  const envelope = encryptBackup(Buffer.from('private SQL'), pair.publicKey);
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64'); ciphertext[0] ^= 1;
  assert.throws(() => decryptBackup({ ...envelope, ciphertext: ciphertext.toString('base64') }, pair.privateKey));
  assert.throws(() => validateBackupKey(pair.privateKey));
  const weak = generateKeyPairSync('rsa', { modulusLength: 1024, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  assert.throws(() => validateBackupKey(weak.publicKey));
});

test('mock export subprocess output stays private on success and failure while migration logs and backup gate remain', async () => {
  // Exercise the real operations script in an isolated local fixture. This
  // fake Wrangler never contacts Cloudflare or reads real provider credentials.
  const root = await mkdtemp(join(tmpdir(), 'zvt-private-export-'));
  const sql = 'CREATE TABLE backup_test (value TEXT);';
  const stdoutCanary = 'PRIVATE_EXPORT_STDOUT_CANARY';
  const stderrCanary = 'PRIVATE_EXPORT_STDERR_CANARY';
  try {
    await mkdir(join(root, 'scripts'), { recursive: true });
    await mkdir(join(root, 'node_modules/wrangler/bin'), { recursive: true });
    for (const name of ['online-operations.mjs', 'configure-online.mjs', 'backup-crypto.mjs']) {
      await copyFile(new URL(`../scripts/${name}`, import.meta.url), join(root, 'scripts', name));
    }
    await writeFile(join(root, 'wrangler.jsonc'), JSON.stringify({
      vars: { APP_ORIGIN: 'https://production.example.test' },
      env: { staging: { vars: { APP_ORIGIN: 'https://staging.example.test' } } },
    }));
    await writeFile(join(root, 'node_modules/wrangler/bin/wrangler.js'), `
      const { appendFileSync, writeFileSync } = require('node:fs');
      const args = process.argv.slice(2);
      appendFileSync(process.env.FIXTURE_CALLS, JSON.stringify(args) + '\\n');
      if (args[1] === 'export') {
        console.log(${JSON.stringify(stdoutCanary)});
        console.error(${JSON.stringify(stderrCanary)});
        if (process.env.FIXTURE_EXPORT_FAIL === 'true') process.exit(23);
        writeFileSync(args[args.indexOf('--output') + 1], ${JSON.stringify(sql)});
      } else {
        console.log('PUBLIC_MIGRATION_OUTPUT:' + args[1]);
      }
    `);
    const environment = {
      OPERATION: 'export', ONLINE_ENVIRONMENT: 'staging',
      D1_DATABASE_NAME: 'fixture-staging', CONFIRM_DATABASE: 'fixture-staging',
      D1_DATABASE_ID: '11111111-1111-4111-8111-111111111111',
      PRODUCTION_DATABASE_ID: '22222222-2222-4222-8222-222222222222',
      PRODUCTION_DATABASE_NAME: 'fixture-production',
      CLOUDFLARE_ACCOUNT_ID: 'local-fixture-only', CLOUDFLARE_API_TOKEN: 'local-fixture-only',
      BACKUP_PUBLIC_KEY: pair.publicKey, FIXTURE_CALLS: join(root, 'calls.jsonl'),
    };
    const run = overrides => spawnSync(process.execPath, [join(root, 'scripts/online-operations.mjs')], {
      cwd: root, env: { ...environment, ...overrides }, encoding: 'utf8', timeout: 30000,
    });
    const successfulExport = run({});
    assert.equal(successfulExport.status, 0, successfulExport.stderr);
    assert.doesNotMatch(successfulExport.stdout + successfulExport.stderr, /PRIVATE_EXPORT_(?:STDOUT|STDERR)_CANARY/);
    const encryptedPath = join(root, 'operation-output/database.zvtbackup');
    const encrypted = JSON.parse(await readFile(encryptedPath, 'utf8'));
    assert.equal(decryptBackup(encrypted, pair.privateKey).toString(), sql);
    await assert.rejects(readFile(join(root, 'operation-output/database.sql')), { code: 'ENOENT' });

    const deniedMigration = run({ OPERATION: 'migrate' });
    assert.notEqual(deniedMigration.status, 0);
    assert.match(deniedMigration.stderr, /Export and upload an encrypted backup before migration/);
    assert.equal((await readFile(environment.FIXTURE_CALLS, 'utf8')).trim().split('\n').length, 1);
    const allowedMigration = run({ OPERATION: 'migrate', BACKUP_PREPARED: 'true' });
    assert.equal(allowedMigration.status, 0, allowedMigration.stderr);
    assert.match(allowedMigration.stdout, /PUBLIC_MIGRATION_OUTPUT:time-travel/);
    assert.match(allowedMigration.stdout, /PUBLIC_MIGRATION_OUTPUT:migrations/);

    await unlink(encryptedPath);
    const failedExport = run({ FIXTURE_EXPORT_FAIL: 'true' });
    assert.equal(failedExport.status, 1);
    assert.match(failedExport.stderr, /Database export failed\. Provider output was suppressed/);
    assert.doesNotMatch(failedExport.stdout + failedExport.stderr, /PRIVATE_EXPORT_(?:STDOUT|STDERR)_CANARY/);
    await assert.rejects(readFile(encryptedPath), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
