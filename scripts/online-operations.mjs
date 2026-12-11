import { execFileSync } from 'node:child_process';
import { readFile, mkdir, writeFile, unlink } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { encryptBackup, validateBackupKey } from './backup-crypto.mjs';

const operation = process.env.OPERATION;
const environment = process.env.ONLINE_ENVIRONMENT;
const database = process.env.D1_DATABASE_NAME;
if (!['migrate', 'export', 'restore-check'].includes(operation) || !['staging', 'production'].includes(environment)) throw Error('Unsupported operation/environment');
if (process.env.CONFIRM_DATABASE !== database) throw Error('Type the exact database name to confirm this operation');
if (!process.env.CLOUDFLARE_ACCOUNT_ID || !process.env.CLOUDFLARE_API_TOKEN) throw Error('Configure matching STAGING_* or PRODUCTION_* repository Actions secrets, never credentials in workflow inputs');
if (environment === 'production' && operation === 'restore-check') throw Error('Restore tests must use staging/local data, never production');
validateBackupKey(process.env.BACKUP_PUBLIC_KEY);
await import('./configure-online.mjs');
const configPath = fileURLToPath(new URL('../wrangler.online.json', import.meta.url));
const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const run = (args, stdio = 'inherit') => execFileSync(process.execPath, [wrangler, ...args, '--config', configPath, ...(environment === 'staging' ? ['--env', 'staging'] : [])], { stdio, timeout: 240000 });
await mkdir(new URL('../operation-output/', import.meta.url), { recursive: true });
const backupPath = fileURLToPath(new URL('../operation-output/database.sql', import.meta.url));
if (operation === 'migrate') {
  // The workflow uploaded an encrypted export in the preceding successful step.
  if (process.env.BACKUP_PREPARED !== 'true') throw Error('Export and upload an encrypted backup before migration');
  const envelope = JSON.parse(await readFile(new URL('../operation-output/database.zvtbackup', import.meta.url), 'utf8'));
  if (envelope.format !== 'zvt-encrypted-backup-v1' || Date.now() - envelope.createdAt > 3600000) throw Error('A recent encrypted backup is required');
  run(['d1', 'time-travel', 'info', database, '--json']);
  run(['d1', 'migrations', 'apply', database, '--remote']);
} else {
  // The export can briefly block the DB. The owner must announce/enable
  // maintenance before a production migration, then check the backup.
  // Wrangler prints a temporary bearer URL for the plaintext SQL export.
  // Capture both streams, including on failure; never attach the original
  // child-process error, whose stdout/stderr can contain that private URL.
  try {
    run(['d1', 'export', database, '--remote', '--output', backupPath], ['ignore', 'pipe', 'pipe']);
  } catch {
    throw Error('Database export failed. Provider output was suppressed to protect private download URLs.');
  }
  const encrypted = encryptBackup(await readFile(backupPath), process.env.BACKUP_PUBLIC_KEY);
  await writeFile(new URL('../operation-output/database.zvtbackup', import.meta.url), JSON.stringify(encrypted));
}
if (operation === 'restore-check') {
  // A successful SQLite restore proves export portability, not remote Time
  // Travel recovery. Production restore remains a deliberate owner operation.
  const restored = new DatabaseSync(':memory:');
  restored.exec(await readFile(backupPath, 'utf8'));
  const integrity = restored.prepare('PRAGMA integrity_check').get();
  if (integrity.integrity_check !== 'ok') throw Error('Restored export failed integrity check');
  const foreignKeys = restored.prepare('PRAGMA foreign_key_check').all();
  if (foreignKeys.length) throw Error('Restored export contains invalid foreign keys');
  const counts = Object.fromEntries(['players', 'player_state', 'auth_identities', 'transactions'].map(table => [table, restored.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count]));
  await writeFile(new URL('../operation-output/restore-check.json', import.meta.url), JSON.stringify({ environment, database, localSQLiteOnly: true, integrity: 'ok', counts }, null, 2));
  restored.close();
}
if (operation !== 'migrate') await unlink(backupPath);
console.log('Operation completed. Only the encrypted backup may be uploaded; keep its private key offline. No plan was upgraded.');
