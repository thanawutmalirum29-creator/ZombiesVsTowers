import { ApiError, requireValue } from './errors.js';
import { base64url, cookie, cookieName, cookies, decode64, encoder, randomToken, sameString, sha256 } from './security.js';

const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

export function createGoogleVerifier(fetcher = fetch) {
  let cache = { expiresAt: 0, keys: [] }, pending;
  async function loadKeys(now) {
    if (cache.expiresAt > now) return cache.keys;
    if (!pending) pending = (async () => {
      const response = await fetcher(GOOGLE_JWKS, { signal: AbortSignal.timeout(5000) });
      requireValue(response.ok, 'IDENTITY_UNAVAILABLE', 'ติดต่อระบบยืนยันตัวตน Google ไม่ได้', 503);
      const data = await response.json();
      requireValue(Array.isArray(data.keys) && data.keys.length <= 20, 'IDENTITY_UNAVAILABLE', 'คีย์ยืนยันตัวตนยังไม่พร้อม', 503);
      const maxAge = Number(/max-age=(\d+)/i.exec(response.headers.get('Cache-Control') || '')?.[1]) || 300;
      cache = { keys: data.keys, expiresAt: now + Math.min(maxAge, 86400) * 1000 };
      return cache.keys;
    })().finally(() => { pending = undefined; });
    return pending;
  }
  return async function verify(credential, { audience, nonce, now }) {
    requireValue(typeof credential === 'string' && credential.length <= 12000, 'INVALID_TOKEN', 'ข้อมูล Google ไม่ถูกต้อง', 401);
    const pieces = credential.split('.');
    requireValue(pieces.length === 3, 'INVALID_TOKEN', 'ข้อมูล Google ไม่ถูกต้อง', 401);
    let header, claims;
    try { header = JSON.parse(new TextDecoder().decode(decode64(pieces[0]))); claims = JSON.parse(new TextDecoder().decode(decode64(pieces[1]))); }
    catch { throw new ApiError('INVALID_TOKEN', 'ข้อมูล Google ไม่ถูกต้อง', 401); }
    requireValue(header.alg === 'RS256' && typeof header.kid === 'string' && header.kid.length <= 128 && !header.jku && !header.jwk && !header.x5u,
      'INVALID_TOKEN', 'รูปแบบลายเซ็นไม่ถูกต้อง', 401);
    const keys = await loadKeys(now);
    // Unknown kids cannot force an external fetch on every attacker request.
    const jwk = keys.find(key => key.kid === header.kid && key.kty === 'RSA' && (!key.alg || key.alg === 'RS256') && (!key.use || key.use === 'sig'));
    requireValue(jwk, 'INVALID_TOKEN', 'ไม่พบคีย์ยืนยันตัวตน', 401);
    let valid = false;
    try {
      const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
      valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decode64(pieces[2]), encoder.encode(pieces[0] + '.' + pieces[1]));
    } catch { /* A malformed signature is authentication failure, not a 500. */ }
    const seconds = Math.floor(now / 1000);
    requireValue(valid && GOOGLE_ISSUERS.has(claims.iss) && typeof audience === 'string' && audience.length > 0 && claims.aud === audience &&
      (!claims.azp || claims.azp === audience) && Number.isSafeInteger(claims.exp) && claims.exp > seconds &&
      Number.isSafeInteger(claims.iat) && claims.iat <= seconds + 60 && claims.exp > claims.iat &&
      (claims.nbf == null || (Number.isSafeInteger(claims.nbf) && claims.nbf <= seconds + 60)) &&
      typeof claims.sub === 'string' && /^[A-Za-z0-9_-]{1,255}$/.test(claims.sub) && sameString(claims.nonce, nonce),
    'INVALID_TOKEN', 'ข้อมูล Google หมดอายุหรือไม่ตรงกับคำขอเข้าสู่ระบบ', 401);
    // Email/name/picture are not used as account identity or authorization.
    return { subject: claims.sub };
  };
}

export function createTurnstileVerifier(fetcher = fetch) {
  return async function verify(token, { env, origin, now }) {
    requireValue(typeof token === 'string' && token.length > 0 && token.length <= 2048, 'TURNSTILE_REQUIRED', 'กรุณายืนยันว่าเป็นผู้เล่นจริง', 403);
    requireValue(env.TURNSTILE_SECRET_KEY, 'AUTH_NOT_CONFIGURED', 'ยังไม่ได้ตั้งค่าการยืนยันผู้เล่น', 503);
    const response = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token, idempotency_key: crypto.randomUUID() }),
    });
    requireValue(response.ok, 'IDENTITY_UNAVAILABLE', 'ระบบยืนยันผู้เล่นไม่พร้อม', 503);
    const data = await response.json();
    const issued = Date.parse(data.challenge_ts);
    requireValue(data.success === true && data.hostname === new URL(origin).hostname && data.action === 'login' &&
      Number.isFinite(issued) && issued <= now + 60000 && issued >= now - 300000,
    'TURNSTILE_FAILED', 'การยืนยันผู้เล่นหมดอายุ กรุณาลองอีกครั้ง', 403);
  };
}

export function adminSubjects(env) {
  return new Set(String(env.ADMIN_GOOGLE_SUBS || '').split(',').map(x => x.trim()).filter(Boolean));
}

export async function issueNonce(request, env, config, repository, now) {
  const nonce = randomToken(), csrfToken = randomToken();
  // Rotates daily, never stores/logs the raw IP. This is a coarse abuse limit.
  const hmac = await crypto.subtle.importKey('raw', encoder.encode(env.TURNSTILE_SECRET_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const addressKey = base64url(new Uint8Array(await crypto.subtle.sign('HMAC', hmac,
    encoder.encode('nonce-abuse:' + new Date(now).toISOString().slice(0, 10) + ':' + (request.headers.get('CF-Connecting-IP') || 'local')))));
  await repository.createNonce({ nonceHash: await sha256(nonce), csrfHash: await sha256(csrfToken), addressKey, now });
  return { body: { nonce, csrfToken, expiresAt: now + 300000 }, cookie: cookie('login', nonce, config, 300) };
}

export async function login(request, body, env, config, repository, { now, verifyGoogle, verifyTurnstile, initialState }) {
  const { credential, nonce, csrfToken, turnstileToken } = body;
  requireValue(typeof nonce === 'string' && nonce.length <= 64 && sameString(cookies(request)[cookieName('login', config)], nonce),
    'LOGIN_EXPIRED', 'กรุณาเริ่มเข้าสู่ระบบใหม่', 401);
  requireValue(typeof csrfToken === 'string' && csrfToken.length <= 64, 'CSRF_REJECTED', 'คำขอเข้าสู่ระบบไม่ถูกต้อง', 403);
  const nonceHash = await sha256(nonce);
  const stored = await repository.readNonce(nonceHash);
  requireValue(stored && !stored.consumed_by && stored.expires_at > now && sameString(stored.csrf_hash, await sha256(csrfToken)),
    'LOGIN_EXPIRED', 'คำขอเข้าสู่ระบบถูกใช้แล้วหรือหมดอายุ', 401);
  const identity = await verifyGoogle(credential, { audience: config.googleClientId, nonce, now });
  await verifyTurnstile(turnstileToken, { env, origin: config.origin, now });
  const isAdmin = adminSubjects(env).has(identity.subject);
  const allowed = new Set(String(env.ALLOWED_GOOGLE_SUBS || '').split(',').map(x => x.trim()).filter(Boolean));
  if (config.betaOnly && !isAdmin && !allowed.has(identity.subject)) throw new ApiError('BETA_ACCESS_REQUIRED',
    'บัญชียังไม่ได้รับสิทธิ์ทดสอบ แจ้งรหัสบัญชีนี้แก่ผู้ดูแลเพื่อขอเข้าร่วม', 403, { googleSubject: identity.subject });
  const token = randomToken(), tokenHash = await sha256(token), playerId = crypto.randomUUID();
  const role = isAdmin ? 'admin' : 'player';
  const settings = await repository.settings();
  const registrationAllowed = config.registrationOpen && settings.registrationOpen && !config.maintenance && !settings.maintenance && ['normal', 'warn'].includes(settings.budgetLevel);
  const result = await repository.signIn({ nonceHash, tokenHash, subject: identity.subject, playerId, role, now,
    expiresAt: now + config.sessionTtl * 1000, registrationAllowed, initialState: await initialState(playerId), maxPlayers: config.maxPlayers });
  if (!result) throw new ApiError('LOGIN_DENIED', 'ยังไม่เปิดรับบัญชีใหม่ บัญชีถูกระงับ หรือคำขอถูกใช้แล้ว', 403, { googleSubject: identity.subject });
  return { body: { authenticated: true, player: { id: result.player_id, name: result.display_name, role: isAdmin ? 'admin' : 'player' },
    csrfToken: await sha256('csrf:' + token) }, cookies: [cookie('session', token, config, config.sessionTtl), cookie('login', '', config, 0)] };
}

export async function authenticate(request, env, config, repository, now, { optional = false, csrf = false } = {}) {
  const token = cookies(request)[cookieName('session', config)];
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    if (optional) return null;
    throw new ApiError('AUTH_REQUIRED', 'กรุณาเข้าสู่ระบบ', 401);
  }
  const tokenHash = await sha256(token);
  const session = await repository.readSession(tokenHash, now);
  if (!session) {
    if (optional) return null;
    throw new ApiError('SESSION_EXPIRED', 'หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบอีกครั้ง', 401);
  }
  if (config.betaOnly && !adminSubjects(env).has(session.google_subject) &&
      !new Set(String(env.ALLOWED_GOOGLE_SUBS || '').split(',').map(x => x.trim())).has(session.google_subject)) {
    throw new ApiError('BETA_ACCESS_REQUIRED', 'สิทธิ์ทดสอบของบัญชีนี้ถูกปิด กรุณาติดต่อผู้ดูแล', 403);
  }
  const expectedPlayer = request.headers.get('X-Player-ID');
  if (expectedPlayer && expectedPlayer !== session.player_id) throw new ApiError('ACCOUNT_CHANGED', 'บัญชีถูกเปลี่ยนในอีกแท็บ กรุณาเข้าสู่หน้าบัญชีอีกครั้ง', 409);
  const csrfToken = await sha256('csrf:' + token);
  if (csrf) requireValue(sameString(request.headers.get('X-CSRF-Token'), csrfToken), 'CSRF_REJECTED', 'คำขอไม่ผ่านการตรวจสอบเซสชัน', 403);
  return { ...session, tokenHash, csrfToken, isAdmin: adminSubjects(env).has(session.google_subject) };
}

export function cryptoRandom() {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
}
