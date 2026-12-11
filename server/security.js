import { ApiError, requireValue } from './errors.js';

export const encoder = new TextEncoder();
export const randomToken = (bytes = 32) => base64url(crypto.getRandomValues(new Uint8Array(bytes)));
export function base64url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export function decode64(value) {
  requireValue(typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value), 'INVALID_TOKEN', 'ข้อมูลยืนยันตัวตนไม่ถูกต้อง', 401);
  try { return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0)); }
  catch { throw new ApiError('INVALID_TOKEN', 'ข้อมูลยืนยันตัวตนไม่ถูกต้อง', 401); }
}
export async function sha256(value) {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}
export function sameString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
export function cookies(request) {
  return Object.fromEntries((request.headers.get('Cookie') || '').split(';').map(part => {
    const i = part.indexOf('=');
    return i < 0 ? ['', ''] : [part.slice(0, i).trim(), part.slice(i + 1)];
  }).filter(([key]) => key));
}
export function cookieName(kind, config) {
  return (config.environment === 'development' && config.origin.startsWith('http://') ? 'tvz_' : '__Host-tvz_') + kind;
}
export function cookie(kind, value, config, maxAge) {
  const secure = cookieName(kind, config).startsWith('__Host-') ? '; Secure' : '';
  // Only this short-lived browser binding crosses the GitHub redirect. The
  // account session and completed-login result never need cross-site cookies.
  const sameSite = kind === 'oauth_github' ? 'Lax' : 'Strict';
  return `${cookieName(kind, config)}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${Math.max(0, maxAge)}${secure}`;
}
export function requireOrigin(request, config) {
  const url = new URL(request.url);
  requireValue(config.origin && url.origin === config.origin && request.headers.get('Origin') === config.origin,
    'INVALID_ORIGIN', 'คำขอนี้ไม่ได้มาจากเว็บไซต์เกม', 403);
  requireValue(!['cross-site', 'none'].includes(request.headers.get('Sec-Fetch-Site')), 'CSRF_REJECTED', 'คำขอไม่ผ่านการตรวจสอบเว็บไซต์', 403);
}
export async function readJson(request, maxBytes = 16384) {
  requireValue(request.headers.get('Content-Type')?.split(';')[0].trim() === 'application/json', 'INVALID_CONTENT_TYPE', 'ต้องส่งข้อมูล JSON', 415);
  const declared = Number(request.headers.get('Content-Length'));
  requireValue(!declared || declared <= maxBytes, 'BODY_TOO_LARGE', 'ข้อมูลคำขอใหญ่เกินกำหนด', 413);
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError('INVALID_JSON', 'ไม่มีข้อมูลคำขอ');
  let bytes = 0;
  const chunks = [];
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    bytes += part.value.byteLength;
    if (bytes > maxBytes) { await reader.cancel(); throw new ApiError('BODY_TOO_LARGE', 'ข้อมูลคำขอใหญ่เกินกำหนด', 413); }
    chunks.push(part.value);
  }
  const all = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.length; }
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(all)); }
  catch { throw new ApiError('INVALID_JSON', 'ข้อมูล JSON ไม่ถูกต้อง'); }
  requireValue(data && typeof data === 'object' && !Array.isArray(data), 'INVALID_JSON', 'คำขอต้องเป็นอ็อบเจกต์');
  rejectUnsafeKeys(data);
  return data;
}
export function rejectUnsafeKeys(value, depth = 0) {
  requireValue(depth <= 12, 'BODY_TOO_COMPLEX', 'ข้อมูลซ้อนกันมากเกินกำหนด');
  if (!value || typeof value !== 'object') return;
  requireValue(Object.keys(value).length <= 256, 'BODY_TOO_COMPLEX', 'ข้อมูลมีรายการมากเกินกำหนด');
  for (const [key, item] of Object.entries(value)) {
    requireValue(!['__proto__', 'prototype', 'constructor'].includes(key), 'INVALID_FIELD', 'ชื่อฟิลด์ไม่ถูกต้อง');
    rejectUnsafeKeys(item, depth + 1);
  }
}
export function onlyKeys(value, keys) {
  requireValue(Object.keys(value).every(key => keys.includes(key)), 'UNKNOWN_FIELD', 'คำขอมีฟิลด์ที่ไม่อนุญาต');
}
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
// Per-isolate prefilter only. Durable per-account limits are enforced in D1.
// This is not an account-wide edge rate limiter or a quota guarantee.
export function createBurstLimiter({ maxEntries = 2048 } = {}) {
  const buckets = new Map();
  return (key, now, capacity = 60) => {
    const bucket = Math.floor(now / 60000);
    const previous = buckets.get(key);
    const value = previous?.bucket === bucket ? previous : { bucket, count: 0 };
    value.count++;
    buckets.delete(key); buckets.set(key, value);
    if (buckets.size > maxEntries) buckets.delete(buckets.keys().next().value);
    if (value.count > capacity) throw new ApiError('RATE_LIMITED', 'ส่งคำขอถี่เกินไป กรุณารอสักครู่', 429);
  };
}
