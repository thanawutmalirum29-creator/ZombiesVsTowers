import { ApiError } from './errors.js';

// A single explicitly configured Pages production hostname shares the existing
// account authority. Preview aliases, forwarded headers and arbitrary tenants
// are never accepted as additional application origins.
export function pagesOrigin(value) {
  if (typeof value !== 'string' || !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.pages\.dev$/.test(value)) return '';
  try { return new URL(value).origin === value ? value : ''; } catch { return ''; }
}

export function requestAppOrigin(env, stage, request) {
  const canonical = env.APP_ORIGIN || (stage === 'development' ? 'http://localhost:8787' : '');
  if (!request) return canonical;
  const actual = new URL(request.url).origin;
  const pages = stage === 'production' ? pagesOrigin(env.PAGES_ORIGIN) : '';
  if (actual === canonical || (pages && actual === pages)) return actual;
  throw new ApiError('INVALID_ORIGIN', 'คำขอนี้ไม่ได้มาจากเว็บไซต์เกม', 403);
}
