import { ApiError, requireValue, json, errorResponse } from './errors.js';
import { BUILD_VERSION, API_VERSION, STATE_SCHEMA_VERSION, getConfig, requireOnline, enforcePolicy, quotaPolicy } from './config.js';
import { authenticate, createGoogleVerifier, createGitHubVerifier, createTurnstileVerifier, issueNonce, login,
  beginGitHubLogin, finishGitHubLogin, takeGitHubResult } from './auth.js';
import { cookie, createBurstLimiter, onlyKeys, readJson, requireOrigin } from './security.js';
import { Repository } from './repository.js';
import { initialState, publicState, executeCommand, executeQuery } from './commands.js';
import { BATTLE_VERIFICATION, battleAvailability } from './battle.js';
import { battleRoute } from './battleRoutes.js';
import { battleVerificationRoute } from './battleVerification.js';
import { CONTENT_VERSION, CONTENT_MANIFEST_URL } from './contentVersion.generated.js';
import { advertisementConfig, createAdClaim, rejectAdCallback } from './advertisements.js';
import { recordClientEvents } from './analytics.js';
import { adminRoute } from './admin.js';
import { adminAssets } from './adminAssets.generated.js';

export function createApp({ fetcher = fetch, now = () => Date.now(), observe = () => {} } = {}) {
  const verifyGoogle = createGoogleVerifier(fetcher), verifyGitHub = createGitHubVerifier(fetcher), verifyTurnstile = createTurnstileVerifier(fetcher);
  const limit = createBurstLimiter();
  async function handle(request, env, context, metric) {
    const path = new URL(request.url).pathname, config = getConfig(env), timestamp = now();
    const adminPage = path === '/admin' || path.startsWith('/admin/');
    if (!path.startsWith('/api/') && !adminPage) return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
    const repository = env.DB ? new Repository(env.DB, meta => { metric.rowsRead += meta.rows_read || 0; metric.rowsWritten += meta.rows_written || 0; }) : null;
    if (request.method === 'GET' && (path === '/api/config' || path === '/api/status')) {
      const settings = config.onlineEnabled && repository ? await repository.settings() : {};
      const authProviders = Object.fromEntries(Object.entries(config.authProviders).map(([provider, configured]) =>
        [provider, config.onlineEnabled && config.configured && configured]));
      const maintenance = config.maintenance || Boolean(settings.maintenance) || settings.budgetLevel === 'maintenance';
      const battle = battleAvailability(config, settings);
      if (path === '/api/status') return json({ ok: true, apiVersion: API_VERSION, buildVersion: BUILD_VERSION,
        stateSchemaVersion: STATE_SCHEMA_VERSION, serverTime: timestamp, environment: config.environment,
        maintenance, onlineEnabled: config.onlineEnabled, configured: config.configured,
        registrationOpen: config.registrationOpen && Boolean(settings.registrationOpen) && !maintenance
          && ['normal', 'warn'].includes(settings.budgetLevel),
        appMinVersion: 1, rulesetVersion: BATTLE_VERIFICATION.rulesetVersion || BATTLE_VERIFICATION.version,
        contentVersion: CONTENT_VERSION, contentManifestUrl: CONTENT_MANIFEST_URL,
        endpoints: { auth: authProviders, state: config.onlineEnabled && config.configured,
          commands: config.onlineEnabled && config.configured && !maintenance && quotaPolicy(settings.budgetLevel, 'command'),
          battles: battle.battles, leaderboard: battle.leaderboard } });
      return json({ version: BUILD_VERSION, serverTime: timestamp, environment: config.environment, onlineEnabled: config.onlineEnabled, configured: config.configured,
        authProviders, accountLinking: false,
        googleClientId: authProviders.google ? config.googleClientId : '',
        turnstileSiteKey: config.onlineEnabled && config.configured ? config.turnstileSiteKey : '',
        maintenance,
        features: { battles: battle.battles, leaderboard: battle.leaderboard, purchases: false, rewardedEconomy: false },
        battleVerification: battle, ads: advertisementConfig(config, settings) });
    }
    requireOnline(env);
    if (adminPage) {
      const auth = await authenticate(request, env, config, repository, timestamp, { optional: true });
      if (!auth?.isAdmin) return new Response('<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>ผู้ดูแลเกม</title><h1>ต้องเข้าสู่บัญชีผู้ดูแล</h1><p><a href="/">กลับไปเข้าสู่ระบบในเกม</a></p></html>',
        { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' } });
      requireValue(['GET', 'HEAD'].includes(request.method), 'METHOD_NOT_ALLOWED', 'ไม่รองรับวิธีเรียกนี้', 405);
      const assetPath = path === '/admin' || path === '/admin/' ? '/admin/index.html' : path;
      const asset = adminAssets[assetPath];
      if (!asset) return new Response('Not found', { status: 404 });
      const headers = new Headers({ 'Content-Type': asset.type });
      headers.set('Cache-Control', 'no-store'); headers.set('X-Frame-Options', 'DENY');
      headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      return new Response(request.method === 'HEAD' ? null : asset.body, { headers });
    }
    requireValue(['GET', 'POST'].includes(request.method), 'METHOD_NOT_ALLOWED', 'ไม่รองรับวิธีเรียกนี้', 405);
    const write = request.method === 'POST';
    if (write) requireOrigin(request, config);
    const body = write ? await readJson(request, path === '/api/auth/google' ? 16384 : 16384) : null;
    if (path === '/api/auth/github/start' && write) {
      requireValue(config.configured && config.authProviders.github, 'AUTH_NOT_CONFIGURED', 'ยังไม่ได้ตั้งค่าการเข้าสู่ระบบด้วย GitHub', 503);
      onlyKeys(body, ['turnstileToken']);
      limit('login:' + (request.headers.get('CF-Connecting-IP') || 'local'), timestamp, 15);
      const issued = await beginGitHubLogin(request, body, env, config, repository, { now: timestamp, verifyTurnstile });
      return json(issued.body, 200, { 'Set-Cookie': issued.cookie });
    }
    if (path === '/api/auth/github/callback' && !write) {
      requireValue(config.configured && config.authProviders.github, 'AUTH_NOT_CONFIGURED', 'ยังไม่ได้ตั้งค่าการเข้าสู่ระบบด้วย GitHub', 503);
      limit('oauth:' + (request.headers.get('CF-Connecting-IP') || 'local'), timestamp, 30);
      const completed = await finishGitHubLogin(request, env, config, repository, { now: timestamp, verifyGitHub,
        initialState: playerId => initialState(playerId, timestamp) });
      const response = new Response(null, { status: 303, headers: { Location: completed.location, 'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" } });
      for (const value of completed.cookies) response.headers.append('Set-Cookie', value);
      return response;
    }
    if (path === '/api/auth/github/result' && !write) {
      requireValue(new URL(request.url).origin === config.origin && !['cross-site', 'none'].includes(request.headers.get('Sec-Fetch-Site')),
        'INVALID_ORIGIN', 'คำขอนี้ไม่ได้มาจากเว็บไซต์เกม', 403);
      const result = await takeGitHubResult(request, config, repository, timestamp);
      return json(result.body, 200, { 'Set-Cookie': result.cookie });
    }
    if (path === '/api/auth/nonce' && write) {
      requireValue(config.configured && config.authProviders.google, 'AUTH_NOT_CONFIGURED', 'ยังไม่ได้ตั้งค่าการเข้าสู่ระบบด้วย Google', 503);
      onlyKeys(body, []);
      limit('login:' + (request.headers.get('CF-Connecting-IP') || 'local'), timestamp, 15);
      const issued = await issueNonce(request, env, config, repository, timestamp);
      return json(issued.body, 200, { 'Set-Cookie': issued.cookie });
    }
    if (path === '/api/auth/google' && write) {
      requireValue(config.configured && config.authProviders.google, 'AUTH_NOT_CONFIGURED', 'ยังไม่ได้ตั้งค่าการเข้าสู่ระบบด้วย Google', 503);
      onlyKeys(body, ['credential', 'nonce', 'csrfToken', 'turnstileToken']);
      limit('verify:' + (request.headers.get('CF-Connecting-IP') || 'local'), timestamp, 15);
      const authenticated = await login(request, body, env, config, repository, { now: timestamp, verifyGoogle, verifyTurnstile,
        initialState: playerId => initialState(playerId, timestamp) });
      const response = json(authenticated.body);
      for (const value of authenticated.cookies) response.headers.append('Set-Cookie', value);
      return response;
    }
    if (path === '/api/auth/session' && !write) {
      const auth = await authenticate(request, env, config, repository, timestamp, { optional: true });
      return json(auth ? { authenticated: true, player: { id: auth.player_id, name: auth.display_name, role: auth.isAdmin ? 'admin' : 'player',
        providers: auth.identities.map(item => item.provider) }, csrfToken: auth.csrfToken } : { authenticated: false });
    }
    const auth = await authenticate(request, env, config, repository, timestamp, { csrf: write });
    requireValue(request.headers.get('X-Player-ID') === auth.player_id, 'ACCOUNT_CHANGED', 'กรุณายืนยันบัญชีปัจจุบันก่อนทำรายการ', 409);
    limit('player:' + auth.player_id, timestamp, 120);
    if (path === '/api/auth/logout' && write || path === '/api/auth/logout-all' && write) {
      onlyKeys(body, []);
      await repository.revokeSession(auth, timestamp, path.endsWith('-all'));
      return json({ ok: true }, 200, { 'Set-Cookie': cookie('session', '', config, 0) });
    }
    if (path === '/api/state' && !write) return json(publicState(auth.player_id, await repository.state(auth.player_id), timestamp));
    if (path === '/api/query' && write) return json(await executeQuery(body, { repository, auth, now: timestamp }));
    if (path === '/api/account/export' && !write) return json({ exportedAt: timestamp, ...await repository.exportAccount(auth.player_id) }, 200,
      { 'Content-Disposition': 'attachment; filename="zvt-online-account.json"' });
    if (path === '/api/account/delete' && write) {
      onlyKeys(body, ['confirmPlayerId']);
      requireValue(body.confirmPlayerId === auth.player_id, 'CONFIRMATION_REQUIRED', 'กรุณายืนยันรหัสบัญชีที่จะลบ');
      await repository.deleteAccount(auth, timestamp);
      return json({ deleted: true, backupRetentionDays: 7 }, 200, { 'Set-Cookie': cookie('session', '', config, 0) });
    }
    const settings = await repository.settings();
    if (path === '/api/admin/battle-verification' || path.startsWith('/api/admin/battle-verification/')) {
      requireValue(auth.isAdmin === true, 'ADMIN_REQUIRED', 'ต้องใช้บัญชีผู้ดูแล', 403);
      return battleVerificationRoute(request, path, body, { repository, auth, config, settings, now: timestamp });
    }
    if (path.startsWith('/api/admin/')) return adminRoute(request, path, body, { repository, auth, config, now: timestamp });
    if (path === '/api/commands' && write) return json(await executeCommand(body, { repository, auth, config, settings, now: timestamp }));
    if (path.startsWith('/api/battles') || path.startsWith('/api/leaderboard')) {
      const response = await battleRoute(request, path, body, { repository, auth, config, settings, now: timestamp });
      if (response) return response;
    }
    if (path.startsWith('/api/purchases')) throw new ApiError('PURCHASES_DISABLED', 'ยังไม่เปิดการซื้อด้วยเงินจริง', 503);
    if (path === '/api/analytics' && write) {
      enforcePolicy(config, settings, 'analytics');
      return json(await recordClientEvents(body, { repository, auth, now: timestamp }));
    }
    if (path === '/api/ads/claims' && write) {
      enforcePolicy(config, settings, 'ad');
      return json(await createAdClaim(body, { repository, auth, config, settings, now: timestamp }));
    }
    if (path.startsWith('/api/ads/') && write) rejectAdCallback();
    throw new ApiError('NOT_FOUND', 'ไม่พบคำสั่งนี้', 404);
  }
  return {
    async fetch(request, env, context = {}) {
      const started = performance.now(), metric = { rowsRead: 0, rowsWritten: 0 };
      let response;
      try { response = await handle(request, env, context, metric); }
      catch (error) { response = errorResponse(error); }
      const path = new URL(request.url).pathname;
      const event = { route: path.startsWith('/api/admin/') ? '/api/admin/*' : path.startsWith('/api/') ? path.split('/').slice(0, 4).join('/') : 'assets',
        status: response.status, latencyMs: performance.now() - started, ...metric };
      observe(event);
      if (env.ANALYTICS_ENABLED === 'true' && env.ANALYTICS && Math.random() < 0.02) {
        try { env.ANALYTICS.writeDataPoint({ indexes: [new Date(now()).toISOString().slice(0, 10)], blobs: [event.route, 'server_sample'], doubles: [event.status, event.latencyMs, event.rowsRead, event.rowsWritten] }); }
        catch { /* Optional telemetry cannot block committed player state. */ }
      }
      return response;
    },
    async scheduled(_controller, env) {
      if (env.DB && env.ONLINE_ENABLED === 'true') await new Repository(env.DB).purgeExpired(now());
    },
  };
}

export default createApp();
