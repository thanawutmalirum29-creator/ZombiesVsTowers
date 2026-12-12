// Private transport for complete player battle requests. Routing is not an
// authorization decision: the service repeats account, CSRF and policy checks.
import { ApiError, requireValue } from './errors.js';
import { cookieName, cookies, requireOrigin } from './security.js';

export const PLAYER_BATTLE_SERVICE = Object.freeze({ shards: 32, deadlineMs: 11000 });
const methods = Object.freeze({
  '/api/battles/active': 'GET', '/api/leaderboard': 'GET',
  '/api/battles/start': 'POST', '/api/battles/checkpoint': 'POST',
  '/api/battles/resume': 'POST', '/api/battles/abandon': 'POST',
  '/api/battles/challenge-start': 'POST', '/api/battles/challenge-exit': 'POST',
});
export const isPlayerBattleServicePath = path => Object.hasOwn(methods, path);

export function assertPlayerBattleServiceRequest(request, config) {
  const url = new URL(request.url);
  requireValue(isPlayerBattleServicePath(url.pathname), 'NOT_FOUND', 'ไม่พบคำสั่งนี้', 404);
  requireValue(request.method === methods[url.pathname], 'METHOD_NOT_ALLOWED', 'วิธีเรียกคำสั่งไม่ถูกต้อง', 405);
  requireValue(config.origin && url.origin === config.origin, 'INVALID_ORIGIN', 'คำขอนี้ไม่ได้มาจากเว็บไซต์เกม', 403);
  if (request.method === 'POST') requireOrigin(request, config);
}

function unavailable(code = 'PLAYER_BATTLE_SERVICE_UNAVAILABLE') {
  return new ApiError(code, 'ยังยืนยันรายการต่อสู้ไม่ได้ กรุณาลองรายการเดิมภายหลัง ข้อมูลที่บันทึกแล้วยังคงอยู่', 503);
}

export async function dispatchPlayerBattle(request, config, namespace) {
  assertPlayerBattleServiceRequest(request, config);
  requireValue(config.playerBattleExecutionMode === 'durable-object', 'PLAYER_BATTLE_SERVICE_UNAVAILABLE', unavailable().message, 503);
  const token = cookies(request)[cookieName('session', config)];
  requireValue(typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token), 'AUTH_REQUIRED', 'กรุณาเข้าสู่ระบบ', 401);
  const playerId = request.headers.get('X-Player-ID');
  requireValue(typeof playerId === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(playerId), 'ACCOUNT_CHANGED', 'กรุณายืนยันบัญชีปัจจุบันก่อนทำรายการ', 409);
  requireValue(namespace && typeof namespace.idFromName === 'function' && typeof namespace.get === 'function',
    'PLAYER_BATTLE_SERVICE_UNAVAILABLE', unavailable().message, 503);
  // Fixed bounded shards prevent arbitrary cookie/account headers from
  // creating an unbounded object namespace. This nonsecret hash only routes;
  // every request still authenticates against D1 inside the private service.
  let hash = 2166136261;
  for (const letter of playerId) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619) >>> 0;
  const stub = namespace.get(namespace.idFromName('player-battles:' + (hash % PLAYER_BATTLE_SERVICE.shards)));
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => {
    controller.abort(); reject(unavailable('PLAYER_BATTLE_SERVICE_TIMEOUT'));
  }, PLAYER_BATTLE_SERVICE.deadlineMs); });
  try {
    const response = await Promise.race([timeout, stub.fetch(new Request(request, { signal: controller.signal, redirect: 'manual' }))]);
    requireValue(response && (response.status === 200 || response.status >= 400) && !response.headers?.has('Location')
      && response.headers?.get('Content-Type')?.split(';')[0] === 'application/json',
      'PLAYER_BATTLE_SERVICE_UNAVAILABLE', unavailable().message, 503);
    return response;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw unavailable();
  } finally { clearTimeout(timer); }
}
