import { createCipheriv, createDecipheriv, createPublicKey, publicEncrypt, privateDecrypt, randomBytes, constants } from 'node:crypto';

export function validateBackupKey(pem) {
  if (typeof pem !== 'string' || pem.length > 16384 || !pem.includes('BEGIN PUBLIC KEY')) throw Error('Configure BACKUP_PUBLIC_KEY as a public SPKI PEM; never provide a private key');
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 3072) throw Error('Backup public key must use RSA with at least 3072 bits');
  return key;
}
export function encryptBackup(plaintext, publicPem, now = Date.now()) {
  const key = validateBackupKey(publicPem), secret = randomBytes(32), iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  const wrapped = publicEncrypt({ key, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING }, secret);
  secret.fill(0);
  return { format: 'zvt-encrypted-backup-v1', algorithm: 'RSA-OAEP-SHA256+AES-256-GCM', createdAt: now,
    wrappedKey: wrapped.toString('base64'), iv: iv.toString('base64'), ciphertext: ciphertext.toString('base64') };
}
export function decryptBackup(envelope, privatePem) {
  if (envelope.format !== 'zvt-encrypted-backup-v1' || envelope.algorithm !== 'RSA-OAEP-SHA256+AES-256-GCM') throw Error('Unsupported backup format');
  const key = privateDecrypt({ key: privatePem, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(envelope.wrappedKey, 'base64'));
  const data = Buffer.from(envelope.ciphertext, 'base64'), iv = Buffer.from(envelope.iv, 'base64');
  if (key.length !== 32 || iv.length !== 12 || data.length < 16) throw Error('Invalid backup envelope');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(data.subarray(-16));
  try { return Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]); }
  finally { key.fill(0); }
}
