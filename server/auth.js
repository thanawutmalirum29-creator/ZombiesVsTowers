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

const GITHUB_AUTHORIZE = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN = 'https://github.com/login/oauth/access_token';
const GITHUB_USER = 'https://api.github.com/user';
const OAUTH_LIFETIME = 300;

/** The token exists only in this server request and is never stored or sent to the browser. */
export function createGitHubVerifier(fetcher = fetch) {
  return async function verify(code, { env, redirectUri, codeVerifier }) {
    requireValue(typeof code === 'string' && /^[A-Za-z0-9_-]{1,512}$/.test(code), 'INVALID_CALLBACK', 'ข้อมูลตอบกลับจาก GitHub ไม่ถูกต้อง', 401);
    let accessToken;
    try {
      const response = await fetcher(GITHUB_TOKEN, {
        // Workers before the fetch_redirect_error flag reject redirect:'error'
        // before sending. Manual never follows Location; the 2xx check below
        // rejects every redirect without forwarding a code, secret, or token.
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000),
        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET,
          code, redirect_uri: redirectUri, code_verifier: codeVerifier }).toString(),
      });
      requireValue(response.ok, 'IDENTITY_UNAVAILABLE', 'ติดต่อระบบยืนยันตัวตน GitHub ไม่ได้ กรุณาเริ่มเข้าสู่ระบบอีกครั้ง', 503);
      const data = await response.json();
      requireValue(!data.error && data.token_type?.toLowerCase() === 'bearer' && typeof data.access_token === 'string'
        && /^[A-Za-z0-9_]{1,512}$/.test(data.access_token), 'GITHUB_AUTH_FAILED', 'GitHub ไม่สามารถยืนยันคำขอนี้ กรุณาเริ่มเข้าสู่ระบบอีกครั้ง', 401);
      // A reused OAuth App can inherit previously granted scopes. This game
      // must never silently accept a repository or private-profile grant.
      requireValue(typeof data.scope === 'string' && data.scope.trim() === '', 'GITHUB_SCOPE_REJECTED',
        'แอป GitHub นี้มีสิทธิ์เกินกว่าที่เกมใช้ กรุณาแจ้งผู้ดูแลและเริ่มด้วยแอปสำหรับเกมโดยเฉพาะ', 403);
      accessToken = data.access_token;
      const profileResponse = await fetcher(GITHUB_USER, {
        redirect: 'manual', signal: AbortSignal.timeout(5000),
        headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + accessToken,
          'X-GitHub-Api-Version': '2026-03-10', 'User-Agent': 'ZombiesVsTowers-Online' },
      });
      requireValue(profileResponse.ok, 'GITHUB_AUTH_FAILED', 'อ่านตัวตนที่ GitHub ยืนยันไม่ได้ กรุณาเริ่มเข้าสู่ระบบอีกครั้ง', 401);
      const profile = await profileResponse.json();
      requireValue(Number.isSafeInteger(profile.id) && profile.id > 0 && profile.type === 'User',
        'GITHUB_AUTH_FAILED', 'GitHub ไม่ได้ส่งรหัสบัญชีผู้ใช้ที่รองรับ', 401);
      // GitHub login/email/name/avatar can change and are not authorization.
      return { provider: 'github', subject: String(profile.id) };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError('IDENTITY_UNAVAILABLE', 'เชื่อมต่อ GitHub ไม่สำเร็จ กรุณาเริ่มเข้าสู่ระบบอีกครั้ง', 503);
    } finally { accessToken = undefined; }
  };
}

export const identityKey = ({ provider, subject }) => provider + ':' + subject;
const split = value => String(value || '').split(',').map(item => item.trim()).filter(Boolean);
function identitiesFromEnvironment(env, name, legacyGoogleName) {
  const values = split(env[name]).filter(value => /^(?:github:[1-9][0-9]{0,15}|google:[A-Za-z0-9_-]{1,255})$/.test(value));
  for (const subject of split(env[legacyGoogleName])) if (/^[A-Za-z0-9_-]{1,255}$/.test(subject)) values.push('google:' + subject);
  return new Set(values);
}
export const adminIdentities = env => identitiesFromEnvironment(env, 'ADMIN_IDENTITIES', 'ADMIN_GOOGLE_SUBS');
export const allowedIdentities = env => identitiesFromEnvironment(env, 'ALLOWED_IDENTITIES', 'ALLOWED_GOOGLE_SUBS');
function identityDetails(identity) {
  return { provider: identity.provider, subject: identity.subject, identity: identityKey(identity),
    ...(identity.provider === 'google' ? { googleSubject: identity.subject } : {}) };
}

async function addressKeyFor(request, env, now) {
  // Rotates daily, never stores/logs the raw IP. This is a coarse abuse limit.
  const hmac = await crypto.subtle.importKey('raw', encoder.encode(env.TURNSTILE_SECRET_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', hmac,
    encoder.encode('nonce-abuse:' + new Date(now).toISOString().slice(0, 10) + ':' + (request.headers.get('CF-Connecting-IP') || 'local')))));
}

export async function issueNonce(request, env, config, repository, now) {
  const nonce = randomToken(), csrfToken = randomToken();
  const addressKey = await addressKeyFor(request, env, now);
  await repository.createNonce({ nonceHash: await sha256(nonce), csrfHash: await sha256(csrfToken), addressKey, now });
  return { body: { nonce, csrfToken, expiresAt: now + 300000 }, cookie: cookie('login', nonce, config, 300) };
}

export async function beginGitHubLogin(request, body, env, config, repository, { now, verifyTurnstile }) {
  await verifyTurnstile(body.turnstileToken, { env, origin: config.origin, now });
  const state = randomToken(), binding = randomToken(), codeVerifier = randomToken();
  const redirectUri = config.origin + '/api/auth/github/callback';
  await repository.createNonce({ nonceHash: await sha256(state), csrfHash: await sha256(binding),
    addressKey: await addressKeyFor(request, env, now), now, oauth: { codeVerifier, redirectUri } });
  const url = new URL(GITHUB_AUTHORIZE);
  url.search = new URLSearchParams({ client_id: config.githubClientId, redirect_uri: redirectUri, state,
    code_challenge: await sha256(codeVerifier), code_challenge_method: 'S256', scope: '', prompt: 'select_account' }).toString();
  return { body: { authorizationUrl: url.href, expiresAt: now + OAUTH_LIFETIME * 1000 },
    cookie: cookie('oauth_github', binding, config, OAUTH_LIFETIME) };
}

async function establishSession(identity, env, config, repository, { nonceHash, token, now, initialState }) {
  const isAdmin = adminIdentities(env).has(identityKey(identity));
  if (config.betaOnly && !isAdmin && !allowedIdentities(env).has(identityKey(identity))) throw new ApiError('BETA_ACCESS_REQUIRED',
    'บัญชียังไม่ได้รับสิทธิ์ทดสอบ แจ้งรหัสบัญชีนี้แก่ผู้ดูแลเพื่อขอเข้าร่วม', 403, identityDetails(identity));
  const tokenHash = await sha256(token), playerId = crypto.randomUUID();
  const role = isAdmin ? 'admin' : 'player';
  const settings = await repository.settings();
  const registrationAllowed = config.registrationOpen && settings.registrationOpen && !config.maintenance && !settings.maintenance && ['normal', 'warn'].includes(settings.budgetLevel);
  const result = await repository.signIn({ nonceHash, tokenHash, provider: identity.provider, subject: identity.subject, playerId, role, now,
    expiresAt: now + config.sessionTtl * 1000, registrationAllowed, initialState: await initialState(playerId), maxPlayers: config.maxPlayers });
  if (!result) throw new ApiError('LOGIN_DENIED', 'ยังไม่เปิดรับบัญชีใหม่ บัญชีถูกระงับ หรือคำขอถูกใช้แล้ว', 403, identityDetails(identity));
  return { body: { authenticated: true, player: { id: result.player_id, name: result.display_name,
    role: isAdmin ? 'admin' : 'player', providers: result.identities.map(item => item.provider) }, csrfToken: await sha256('csrf:' + token) },
    cookies: [cookie('session', token, config, config.sessionTtl), cookie('login', '', config, 0)] };
}

/** Validates and consumes state before any token exchange. No request can exchange twice. */
export async function finishGitHubLogin(request, env, config, repository, { now, verifyGitHub, initialState }) {
  const url = new URL(request.url), state = url.searchParams.get('state');
  const binding = cookies(request)[cookieName('oauth_github', config)];
  const expired = { location: '/?auth=github&result=expired', cookies: [] };
  if (url.origin !== config.origin || url.searchParams.getAll('state').length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(state || '')
    || !/^[A-Za-z0-9_-]{43}$/.test(binding || '')) return expired;
  const stateHash = await sha256(state), bindingHash = await sha256(binding);
  const stored = await repository.readOAuthState(stateHash);
  if (!stored || stored.consumed_by || stored.expires_at <= now || !stored.code_verifier || !sameString(stored.binding_hash, bindingHash)
    || stored.redirect_uri !== config.origin + '/api/auth/github/callback') return expired;
  const token = randomToken(), tokenHash = await sha256(token);
  if (!await repository.consumeOAuthState({ stateHash, bindingHash, tokenHash, now })) return expired;
  let result, sessionCookies = [];
  try {
    const cancellation = url.searchParams.get('error');
    requireValue(url.searchParams.getAll('code').length <= 1 && url.searchParams.getAll('error').length <= 1
      && !(cancellation && url.searchParams.has('code')), 'INVALID_CALLBACK', 'ข้อมูลตอบกลับจาก GitHub ไม่ถูกต้อง', 401);
    if (cancellation === 'access_denied') throw new ApiError('OAUTH_CANCELLED', 'ยกเลิกการเข้าสู่ระบบด้วย GitHub แล้ว คุณสามารถลองใหม่หรือเล่นเซฟในเครื่องได้', 401);
    requireValue(!cancellation, 'GITHUB_AUTH_FAILED', 'GitHub ยังไม่อนุญาตคำขอนี้ กรุณาลองใหม่', 401);
    const identity = await verifyGitHub(url.searchParams.get('code'), { env, redirectUri: stored.redirect_uri, codeVerifier: stored.code_verifier });
    const session = await establishSession(identity, env, config, repository, { nonceHash: stateHash, token, now, initialState });
    sessionCookies = session.cookies;
    result = { authenticated: true, provider: 'github' };
  } catch (error) {
    const safe = error instanceof ApiError ? error : new ApiError('SERVICE_UNAVAILABLE', 'ระบบบันทึกบัญชียังไม่พร้อม กรุณาเริ่มเข้าสู่ระบบอีกครั้ง', 503);
    result = { authenticated: false, provider: 'github', error: { code: safe.code, message: safe.message, status: safe.status,
      ...(safe.details ? { details: safe.details } : {}) } };
  }
  await repository.completeOAuthResult(stateHash, tokenHash, result, now);
  return { location: '/?auth=github', cookies: [...sessionCookies,
    cookie('oauth_github', '', config, 0), cookie('oauth_result', binding, config, OAUTH_LIFETIME)] };
}

export async function takeGitHubResult(request, config, repository, now) {
  const binding = cookies(request)[cookieName('oauth_result', config)];
  const result = /^[A-Za-z0-9_-]{43}$/.test(binding || '') ? await repository.takeOAuthResult(await sha256(binding), now) : null;
  return { body: result || { authenticated: false, provider: 'github', error: {
    code: 'LOGIN_EXPIRED', message: 'คำขอเข้าสู่ระบบหมดอายุหรือถูกใช้แล้ว กรุณาเริ่มเข้าสู่ระบบอีกครั้ง', status: 401 } },
  cookie: cookie('oauth_result', '', config, 0) };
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
  const identity = { ...await verifyGoogle(credential, { audience: config.googleClientId, nonce, now }), provider: 'google' };
  await verifyTurnstile(turnstileToken, { env, origin: config.origin, now });
  return establishSession(identity, env, config, repository, { nonceHash, token: randomToken(), now, initialState });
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
  const admins = adminIdentities(env), allowed = allowedIdentities(env);
  const isAdmin = session.identities.some(identity => admins.has(identityKey(identity)));
  if (config.betaOnly && !isAdmin && !session.identities.some(identity => allowed.has(identityKey(identity)))) {
    throw new ApiError('BETA_ACCESS_REQUIRED', 'สิทธิ์ทดสอบของบัญชีนี้ถูกปิด กรุณาติดต่อผู้ดูแล', 403);
  }
  const expectedPlayer = request.headers.get('X-Player-ID');
  if (expectedPlayer && expectedPlayer !== session.player_id) throw new ApiError('ACCOUNT_CHANGED', 'บัญชีถูกเปลี่ยนในอีกแท็บ กรุณาเข้าสู่หน้าบัญชีอีกครั้ง', 409);
  const csrfToken = await sha256('csrf:' + token);
  if (csrf) requireValue(sameString(request.headers.get('X-CSRF-Token'), csrfToken), 'CSRF_REJECTED', 'คำขอไม่ผ่านการตรวจสอบเซสชัน', 403);
  return { ...session, tokenHash, csrfToken, isAdmin };
}

export function cryptoRandom() {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
}
