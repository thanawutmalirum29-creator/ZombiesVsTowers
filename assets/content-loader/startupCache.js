import { STARTUP_ASSETS } from './startupCatalog.js';
import { sha256 } from './core.js';

// Optional public artwork has its own bounded cache. It never participates in
// installing a shell, activating signed game packs, or storing player data.
export const STARTUP_CACHE_NAME = 'zvt-startup-images-v1';
export const STARTUP_CACHE_LIMITS = Object.freeze({ entries: 16, imageBytes: 256 * 1024,
  installIconBytes: 384 * 1024, revalidateMs: 6 * 60 * 60 * 1000, timeoutMs: 6000, promoteURLs: 8 });
const CHECKED_AT = 'X-ZVT-Startup-Checked-At';
const publicPath = /^\/assets\/content-loader\/(?:outpost-strip\.webp|festivals\/[a-z][a-z0-9-]*\.webp|icons\/(?:pwa\/)?[a-z][a-z0-9-]*\.png)$/;
const privateHeaders = ['authorization', 'cookie', 'x-player-id', 'x-csrf-token', 'range'];
const kinds = new Set(['cover', 'favicon', 'touchIcon', 'installIcon', 'fallbackIcon']);
const mimes = new Set(['image/png', 'image/webp', 'image/x-icon']);
const normalizeMime = value => String(value || '').split(';')[0].trim().toLowerCase().replace(/^image\/vnd\.microsoft\.icon$/, 'image/x-icon');

export function startupImageRequest(request, origin, assets = STARTUP_ASSETS) {
  try {
    const method = typeof request === 'string' ? 'GET' : request?.method;
    const value = typeof request === 'string' ? request : request?.url;
    if (method !== 'GET' || typeof value !== 'string' || value.length > 2048
      || privateHeaders.some(name => request?.headers?.has?.(name))) return null;
    const url = new URL(value, origin);
    if (url.origin !== origin || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash
      || (url.pathname !== '/favicon.ico' && !publicPath.test(url.pathname))
      || !Object.hasOwn(assets, url.pathname)) return null;
    const asset = assets[url.pathname];
    const limit = asset?.kind === 'installIcon' && asset.width === 512 && asset.height === 512
      ? STARTUP_CACHE_LIMITS.installIconBytes : STARTUP_CACHE_LIMITS.imageBytes;
    if (!asset || !/^[0-9a-f]{64}$/.test(asset.sha256) || !Number.isSafeInteger(asset.bytes)
      || asset.bytes < 1 || asset.bytes > limit || !kinds.has(asset.kind) || !mimes.has(asset.mime)) return null;
    const query = '?v=' + asset.sha256;
    if (url.search !== query && !(url.pathname === '/favicon.ico' && !url.search)) return null;
    // The automatic /favicon.ico probe shares the verified, versioned cache key.
    const key = new URL(url.pathname + query, origin).href;
    return { url: url.href, key, asset, limit, versioned: Boolean(url.search) };
  } catch { return null; }
}

function imageHeaders(descriptor, checkedAt) {
  return { 'Content-Type': descriptor.asset.mime, 'Content-Length': String(descriptor.asset.bytes),
    'Cache-Control': descriptor.versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate',
    'X-Content-Type-Options': 'nosniff', ...(checkedAt === undefined ? {} : { [CHECKED_AT]: String(checkedAt) }) };
}

function imageFailure() {
  return new Response('Optional startup image is unavailable.', { status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

async function verifiedBytes(response, descriptor) {
  if (!response || response.status !== 200 || !response.ok || response.redirected
    || ['opaque', 'opaqueredirect', 'error'].includes(response.type)
    || /(?:private|no-store)/i.test(response.headers.get('Cache-Control') || '')
    || /(?:^|,)\s*(?:\*|cookie|authorization)\s*(?:,|$)/i.test(response.headers.get('Vary') || '')
    || response.headers.has('Set-Cookie') || normalizeMime(response.headers.get('Content-Type')) !== descriptor.asset.mime) {
    throw new Error('Unsafe startup image response.');
  }
  const declared = response.headers.get('Content-Length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > descriptor.limit)) throw new Error('Startup image is too large.');
  // Bound the decoded stream as well as Content-Length; a compressed or dishonest
  // response must not allocate an unbounded body before it can be checked.
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Startup image is empty.');
  const chunks = []; let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > descriptor.asset.bytes || length > descriptor.limit) throw new Error('Startup image byte count changed.');
      chunks.push(value);
    }
  } catch (error) {
    try { await reader.cancel(); } catch {}
    throw error;
  } finally { reader.releaseLock(); }
  if (length !== descriptor.asset.bytes) throw new Error('Startup image byte count changed.');
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  if (await sha256(bytes) !== descriptor.asset.sha256) throw new Error('Startup image hash changed.');
  return bytes;
}

export function createStartupImageCache({ origin = globalThis.location?.origin, assets = STARTUP_ASSETS,
  cacheStorage = globalThis.caches, fetcher = globalThis.fetch?.bind(globalThis), now = Date.now,
  maxEntries = STARTUP_CACHE_LIMITS.entries, timeoutMs = STARTUP_CACHE_LIMITS.timeoutMs } = {}) {
  const limit = Number.isSafeInteger(maxEntries) && maxEntries > 0 ? Math.min(maxEntries, STARTUP_CACHE_LIMITS.entries) : STARTUP_CACHE_LIMITS.entries;
  const deadline = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, STARTUP_CACHE_LIMITS.timeoutMs) : STARTUP_CACHE_LIMITS.timeoutMs;
  const inflight = new Map();
  // Keys can only come from the finite public catalogue. Remember attempts as
  // well as in-flight work, because a slow cache read may finish just after a
  // concurrent revalidation has already completed and left the in-flight map.
  const attempts = new Map();
  let mutations = Promise.resolve();
  const match = request => startupImageRequest(request, origin, assets);
  const timestamp = () => { const value = now(); return Number.isSafeInteger(value) && value >= 0 ? value : Date.now(); };
  const serialize = operation => {
    const pending = mutations.then(operation);
    mutations = pending.catch(() => {});
    return pending;
  };
  const openCache = async () => {
    try { return await cacheStorage?.open(STARTUP_CACHE_NAME) || null; } catch { return null; }
  };

  async function remove(cache, key) {
    if (!cache) return;
    try { await serialize(() => cache.delete(key)); } catch {}
  }

  async function write(cache, descriptor, bytes, checkedAt) {
    if (!cache) return false;
    try {
      return await serialize(async () => {
        await cache.put(descriptor.key, new Response(bytes, { headers: imageHeaders({ ...descriptor, versioned: true }, checkedAt) }));
        const rows = [];
        for (const key of await cache.keys()) {
          const candidate = match(key);
          if (!candidate) { await cache.delete(key); continue; }
          const response = await cache.match(key);
          const stamp = Number(response?.headers.get(CHECKED_AT));
          rows.push({ key, stamp: Number.isSafeInteger(stamp) && stamp >= 0 ? stamp : 0 });
        }
        rows.sort((a, b) => a.stamp - b.stamp);
        for (const row of rows.slice(0, Math.max(0, rows.length - limit))) await cache.delete(row.key);
        return true;
      });
    } catch { return false; }
  }

  async function read(cache, descriptor) {
    if (!cache) return null;
    try {
      const response = await cache.match(descriptor.key);
      if (!response) return null;
      const bytes = await verifiedBytes(response, descriptor);
      const rawStamp = response.headers.get(CHECKED_AT);
      const stamp = rawStamp === null ? NaN : Number(rawStamp);
      const checkedAt = Number.isSafeInteger(stamp) && stamp >= 0 && stamp <= timestamp() ? stamp : null;
      return { bytes, checkedAt, cached: true };
    } catch { await remove(cache, descriptor.key); return null; }
  }

  async function network(descriptor, revalidate) {
    const controller = new AbortController();
    let timer;
    try {
      return await Promise.race([
        (async () => {
          const response = await fetcher(descriptor.key, { method: 'GET', credentials: 'omit', mode: 'same-origin',
            // A first-control promotion can reuse the HTTP image already loaded
            // by HTML. Only a due six-hour revalidation checks the network.
            cache: revalidate ? 'no-cache' : 'force-cache', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal });
          if (response.url && response.url !== descriptor.key) throw new Error('Startup image URL changed.');
          return await verifiedBytes(response, descriptor);
        })(),
        new Promise((_, reject) => {
          timer = setTimeout(() => { controller.abort(); reject(new Error('Startup image timed out.')); }, deadline);
        }),
      ]);
    } finally { clearTimeout(timer); controller.abort(); }
  }

  function refresh(descriptor, cache, previous) {
    if (inflight.has(descriptor.key)) return inflight.get(descriptor.key);
    const checkedAt = timestamp();
    attempts.set(descriptor.key, checkedAt);
    const pending = (async () => {
      // Persist the attempt before networking so offline reloads and worker
      // restarts do not turn a stale image into a request on every page load.
      if (previous) await write(cache, descriptor, previous.bytes, checkedAt);
      const bytes = await network(descriptor, Boolean(previous));
      const cached = await write(cache, descriptor, bytes, checkedAt);
      return { bytes, checkedAt, cached };
    })();
    inflight.set(descriptor.key, pending);
    void pending.finally(() => { if (inflight.get(descriptor.key) === pending) inflight.delete(descriptor.key); }).catch(() => {});
    return pending;
  }

  async function obtain(request, waitUntil) {
    const descriptor = match(request);
    if (!descriptor) throw new Error('Startup image is not allowlisted.');
    const cache = await openCache();
    const previous = await read(cache, descriptor);
    if (previous) {
      const current = timestamp(), attempt = attempts.get(descriptor.key);
      const recentAttempt = Number.isSafeInteger(attempt) && attempt <= current ? attempt : null;
      const checkedAt = previous.checkedAt === null && recentAttempt === null ? null
        : Math.max(previous.checkedAt ?? 0, recentAttempt ?? 0);
      if (checkedAt === null || current - checkedAt >= STARTUP_CACHE_LIMITS.revalidateMs) {
        const background = refresh(descriptor, cache, previous).catch(() => null);
        if (typeof waitUntil === 'function') waitUntil(background);
      }
      return { ...previous, descriptor };
    }
    return { ...await refresh(descriptor, cache, null), descriptor };
  }

  async function serve(request, { waitUntil } = {}) {
    try {
      const value = await obtain(request, waitUntil);
      return new Response(value.bytes, { headers: imageHeaders(value.descriptor) });
    } catch { return imageFailure(); }
  }

  async function promote(urls) {
    if (!Array.isArray(urls) || urls.length > STARTUP_CACHE_LIMITS.promoteURLs
      || urls.some(url => typeof url !== 'string' || !match(url))) throw new Error('Invalid public startup image promotion.');
    const unique = [...new Map(urls.map(url => [match(url).key, url])).values()];
    const background = [];
    const results = await Promise.allSettled(unique.map(url => obtain(url, pending => background.push(pending))));
    await Promise.allSettled(background);
    return { ok: true, ready: results.filter(result => result.status === 'fulfilled').length,
      cached: results.filter(result => result.status === 'fulfilled' && result.value.cached).length,
      failed: results.filter(result => result.status === 'rejected').length };
  }

  return Object.freeze({ match, serve, promote });
}
