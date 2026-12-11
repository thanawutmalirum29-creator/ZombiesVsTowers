import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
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
