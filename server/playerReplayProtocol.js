// Private game-owned binding protocol. Its digests bind a response to the exact
// server input; they are not client proofs or independent proofs of reward math.
import { ApiError } from './errors.js';
import { BATTLE_RULESET_VERSION, BATTLE_MATH_VERSION, KERNEL_SNAPSHOT_VERSION, KERNEL_SOURCE_HASH } from './battleMetadata.js';
export const PLAYER_REPLAY = Object.freeze({ protocol: 'zvt-player-replay-1',
  rulesetVersion: BATTLE_RULESET_VERSION, mathVersion: BATTLE_MATH_VERSION,
  kernelHash: KERNEL_SOURCE_HASH, kernelSnapshotVersion: KERNEL_SNAPSHOT_VERSION,
  accountBytes: 262144, kernelBytes: 262144, sessionBytes: 524288,
  // Separate transport headroom, not an increase to any persisted component.
  envelopeBytes: 1048576, resultBytes: 32768, deadlineMs: 6500,
  globalAttemptsPerDay: 2000, playerAttemptsPerDay: 500, playerAttemptsPerMinute: 60 });
export const SYNTHETIC_OWNER = 'private-replay-owner';
const encoder = new TextEncoder();
export const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
export const exact = (value, names, optional = []) => plain(value) && names.every(name => Object.hasOwn(value, name))
  && Object.keys(value).every(name => names.includes(name) || optional.includes(name));
export const integer = (value, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max;
export const finite = value => typeof value === 'number' && Number.isFinite(value);
export const nonnegative = value => finite(value) && value >= 0;
export const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(value);
export function invalid(condition, code = 'PLAYER_REPLAY_INVALID') {
  if (!condition) throw new ApiError(code, 'ตัวตรวจการต่อสู้ตอบข้อมูลไม่ครบหรือไม่ตรงรายการ กรุณาลองรายการเดิมหรือถอนกำลัง', 503);
}
export function bytesOf(value) { return encoder.encode(JSON.stringify(value)); }
export function limit(value, max, code = 'PLAYER_REPLAY_TOO_LARGE') {
  const bytes = bytesOf(value); invalid(bytes.length <= max, code); return bytes;
}
// Byte limits bound the total work. No fixture-only map/array limit restricts
// a legitimate progression history that still fits the existing account cap.
const forbidden = new Set(['__proto__', 'constructor', 'prototype', 'cookie', 'authorization', 'csrf', 'csrftoken',
  'tokenhash', 'ownersessionid', 'ownersessionhash', 'access_token', 'refresh_token', 'client_secret', 'password']);
export function safeTree(value) {
  const stack = [[value, 0]]; let visited = 0;
  while (stack.length) {
    const [item, depth] = stack.pop(); invalid(++visited <= PLAYER_REPLAY.envelopeBytes && depth <= 32);
    if (item === null || typeof item === 'string' || typeof item === 'boolean') continue;
    if (typeof item === 'number') { invalid(Number.isFinite(item) && !Object.is(item, -0)); continue; }
    invalid(Array.isArray(item) || plain(item));
    for (const key of Object.keys(item)) {
      invalid(!forbidden.has(key.toLowerCase())); stack.push([item[key], depth + 1]);
    }
  }
  return value;
}
export async function digestBytes(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
}
export async function digest(value) { return digestBytes(bytesOf(value)); }
export async function encode(value) {
  safeTree(value); const bytes = limit(value, PLAYER_REPLAY.envelopeBytes); return { bytes, digest: await digestBytes(bytes) };
}
export async function readBounded(message, { signal } = {}) {
  invalid(message.headers.get('Content-Type')?.split(';')[0].trim() === 'application/json');
  const declared = message.headers.get('Content-Length');
  invalid(declared === null || (/^\d+$/.test(declared) && Number(declared) <= PLAYER_REPLAY.envelopeBytes));
  const reader = message.body?.getReader(); invalid(reader);
  const abort = () => { reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  const chunks = []; let size = 0;
  try {
    while (true) {
      invalid(!signal?.aborted, 'PLAYER_REPLAY_TIMEOUT');
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength; invalid(size <= PLAYER_REPLAY.envelopeBytes, 'PLAYER_REPLAY_TOO_LARGE'); chunks.push(value);
    }
    const bytes = chunks.length === 1 ? chunks[0] : new Uint8Array(size);
    if (chunks.length !== 1) { let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; } }
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    safeTree(value); return { value, digest: await digestBytes(bytes) };
  } catch (error) {
    try { await reader.cancel(); } catch { /* Closed body. */ }
    if (error instanceof ApiError) throw error;
    throw new ApiError('PLAYER_REPLAY_INVALID', 'ตัวตรวจการต่อสู้ตอบข้อมูลไม่ถูกต้อง', 503);
  } finally { signal?.removeEventListener('abort', abort); }
}
export const version = () => ({ protocol: PLAYER_REPLAY.protocol, rulesetVersion: PLAYER_REPLAY.rulesetVersion,
  mathVersion: PLAYER_REPLAY.mathVersion, kernelHash: PLAYER_REPLAY.kernelHash, kernelSnapshotVersion: PLAYER_REPLAY.kernelSnapshotVersion });
export function validVersion(value) { return Object.entries(version()).every(([key, expected]) => value?.[key] === expected); }
