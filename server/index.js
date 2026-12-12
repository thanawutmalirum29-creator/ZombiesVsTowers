import { ApiError, requireValue, json, errorResponse } from './errors.js';
import { BUILD_VERSION, API_VERSION, STATE_SCHEMA_VERSION, getConfig, requireOnline, enforcePolicy, quotaPolicy } from './config.js';
import { authenticate, createGoogleVerifier, createGitHubVerifier, createTurnstileVerifier, issueNonce, login,
  beginGitHubLogin, finishGitHubLogin, takeGitHubResult } from './auth.js';
import { cookie, createBurstLimiter, onlyKeys, readJson, requireOrigin } from './security.js';
import { Repository } from './repository.js';
import { initialState, publicState, executeCommand, executeQuery } from './commands.js';
import { BATTLE_VERIFICATION, battleAvailability } from './battleMetadata.js';
import { battleRoute } from './battleRoutes.js';
import { CONTENT_VERSION, CONTENT_MANIFEST_URL } from './contentVersion.generated.js';
import { advertisementConfig, createAdClaim, rejectAdCallback } from './advertisements.js';
import { rewardedBoostAccount } from './rewardedBoosts.js';
import { recordClientEvents } from './analytics.js';
import { publicEvents } from './events.js';
import { resolvePlayerBattleAccess, publicPlayerBattleAccess, PLAYER_CANARY_SCOPE } from './playerBattleAccess.js';
import { dispatchPlayerBattle, isPlayerBattleServicePath } from './playerBattleDispatch.js';
import { publicResourcePolicy } from './resourcePolicy.js';
import { commerceReadiness, publicCommerceCatalog } from './commerceCatalog.js';
import { commerceAccount, equipCosmetic, purchaseIntent, purchaseStatus, stripeWebhook } from './commerce.js';
import { serveGamePage, serveStartupMetadata } from './festivalPage.js';
import { pagesOrigin } from './appOrigins.js';

export function createApp({ fetcher = fetch, now = () => Date.now(), observe = () => {},
  logCanary = record => console.log(JSON.stringify(record)), internalBattleService = false } = {}) {
  const verifyGoogle = createGoogleVerifier(fetcher), verifyGitHub = createGitHubVerifier(fetcher), verifyTurnstile = createTurnstileVerifier(fetcher);
  const limit = createBurstLimiter();
  async function handle(request, env, context, metric) {
    const path = new URL(request.url).pathname;
    if (path === '/startup.json') return serveStartupMetadata(request, now());
    if (path === '/' && env.ASSETS) return serveGamePage(request, env.ASSETS, now());
    // Retired control routes cannot fall through to a static SPA or consume
    // player authentication/database work, including encoded path aliases.
    let decodedPath = path;
    for (let n = 0; n < 3; n++) {
      if (/^\/(?:admin|console|api\/admin)(?:\/|$)|^\/backup-tools(?:\.html)?(?:\/|$)|^\/assets\/backup-tools\.js$/i.test(decodedPath))
        return json({ error: { code: 'NOT_FOUND', message: 'ไม่พบหน้านี้' } }, 404);
      try { const next = decodeURIComponent(decodedPath); if (next === decodedPath) break; decodedPath = next; }
      catch { return new Response('Not found', { status: 404 }); }
    }
    const config = getConfig(env, request), timestamp = now();
    if (!path.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
    if (!internalBattleService && isPlayerBattleServicePath(path) && config.playerBattleExecutionMode !== 'direct') {
      requireOnline(env);
      limit('battle-front:' + (request.headers.get('CF-Connecting-IP') || 'local'), timestamp, 600);
      return dispatchPlayerBattle(request, config, env.PLAYER_BATTLE_SERVICE);
    }
    const repository = env.DB ? new Repository(env.DB, meta => { metric.rowsRead += meta.rows_read || 0; metric.rowsWritten += meta.rows_written || 0; }) : null;
    if (path === '/api/payments/stripe/webhook') {
      requireOnline(env);
      limit('payment-webhook:' + (request.headers.get('CF-Connecting-IP') || 'local'), timestamp, 120);
      return json(await stripeWebhook(request, { config, repository, now: timestamp, fetcher }));
    }
    if (request.method === 'GET' && path === '/api/events') {
      return json(await publicEvents(config.onlineEnabled ? repository : null, timestamp));
    }
    if (request.method === 'GET' && (path === '/api/config' || path === '/api/status')) {
      const settings = config.onlineEnabled && repository ? await repository.settings() : {};
      const authProviders = Object.fromEntries(Object.entries(config.authProviders).map(([provider, configured]) =>
        [provider, config.onlineEnabled && config.configured && configured]));
      const maintenance = config.maintenance || Boolean(settings.maintenance) || settings.budgetLevel === 'maintenance';
      const battle = battleAvailability(config, settings);
      // Owner monitoring uses one fixed service binding. Advertising readiness
      // describes the designated Pages website, even when status is read through
      // the canonical Worker. The player's /api/config remains origin-specific.
      const advertisingSiteOrigin = path === '/api/status' && config.environment === 'production'
        ? pagesOrigin(env.PAGES_ORIGIN) || config.origin : config.origin;
      const commerce = commerceReadiness(config, settings), ads = advertisementConfig({ ...config, origin: advertisingSiteOrigin }, settings);
      if (path === '/api/status') return json({ ok: true, apiVersion: API_VERSION, buildVersion: BUILD_VERSION,
        stateSchemaVersion: STATE_SCHEMA_VERSION, serverTime: timestamp, environment: config.environment,
        maintenance, onlineEnabled: config.onlineEnabled, configured: config.configured,
        registrationOpen: config.registrationOpen && Boolean(settings.registrationOpen) && !maintenance
          && ['normal', 'warn'].includes(settings.budgetLevel),
        appMinVersion: 1, rulesetVersion: BATTLE_VERIFICATION.rulesetVersion || BATTLE_VERIFICATION.version,
        contentVersion: CONTENT_VERSION, contentManifestUrl: CONTENT_MANIFEST_URL,
        resourcePolicy: publicResourcePolicy(settings),
        monetization: { purchases: commerce, ads: { advertisingSiteOrigin, mode: ads.mode, provider: ads.provider, configurationReady: ads.configurationReady,
          reason: ads.reason, minimumIntervalSeconds: ads.minimumIntervalSeconds, dailyLimit: ads.dailyLimit,
          masterEnabled: ads.masterEnabled, emergencyDisabled: ads.emergencyDisabled,
          effectiveFormats: ads.effectiveFormats, readiness: ads.readiness,
          rewardVerificationAvailable: ads.rewardVerificationAvailable, rewardedEconomyEnabled: false,
          rewardedOffers: { schemaVersion: 1, available: ads.rewardedOffers.available, battleIntegrationReady: ads.rewardedOffers.battleIntegrationReady,
            reason: ads.rewardedOffers.reason, offerCount: ads.rewardedOffers.offers.length,
            providerVerificationRequired: ads.rewardedOffers.providerVerificationRequired,
            requiresH5GamesAdsApproval: ads.rewardedOffers.requiresH5GamesAdsApproval, verificationAdapter: null } } },
        endpoints: { auth: authProviders, state: config.onlineEnabled && config.configured,
          commands: config.onlineEnabled && config.configured && !maintenance && quotaPolicy(settings.budgetLevel, 'command'),
          battles: battle.battles, leaderboard: battle.leaderboard } });
      return json({ version: BUILD_VERSION, serverTime: timestamp, environment: config.environment, onlineEnabled: config.onlineEnabled, configured: config.configured,
        authProviders, accountLinking: false,
        googleClientId: authProviders.google ? config.googleClientId : '',
        turnstileSiteKey: config.onlineEnabled && config.configured ? config.turnstileSiteKey : '',
        maintenance,
        features: { battles: battle.battles, leaderboard: battle.leaderboard, purchases: commerce.checkoutReady, rewardedEconomy: false },
        resourcePolicy: publicResourcePolicy(settings), commerce: publicCommerceCatalog(config, settings),
        battleVerification: battle, ads });
    }
    requireOnline(env);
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
      const access = auth && config.playerBattleCanary.enabled ? resolvePlayerBattleAccess({ config, auth,
        settings: await repository.settings(), now: timestamp, requestOrigin: new URL(request.url).origin,
        replayBinding: env.PLAYER_REPLAY }) : null;
      return json(auth ? { authenticated: true, player: { id: auth.player_id, name: auth.display_name,
        providers: auth.identities.map(item => item.provider) }, csrfToken: auth.csrfToken,
        battleAccess: publicPlayerBattleAccess(access) } : { authenticated: false });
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
    if (path === '/api/ads/boost' && !write) return json(await rewardedBoostAccount({ repository, auth, now: timestamp }));
    if (path === '/api/commerce/catalog' && !write) return json(publicCommerceCatalog(config, settings));
    if (path === '/api/commerce/account' && !write) return json(await commerceAccount({ repository, auth, config, settings }));
    if (path === '/api/commerce/equip' && write) {
      enforcePolicy(config, settings, 'command');
      return json(await equipCosmetic(body, { repository, auth, now: timestamp }));
    }
    if (path === '/api/purchases/intents' && write) {
      enforcePolicy(config, settings, 'purchase');
      return json(await purchaseIntent(body, { repository, auth, config, settings, now: timestamp, fetcher }));
    }
    if (path === '/api/purchases/status' && !write) return json(await purchaseStatus(new URL(request.url).searchParams.get('intentId'), { repository, auth }));
    if (path === '/api/commands' && write) return json(await executeCommand(body, { repository, auth, config, settings, now: timestamp }));
    if (path.startsWith('/api/battles') || path.startsWith('/api/leaderboard')) {
      const battleAccess = resolvePlayerBattleAccess({ config, auth, settings, now: timestamp,
        requestOrigin: new URL(request.url).origin, replayBinding: env.PLAYER_REPLAY });
      if (battleAccess && write && ['/api/battles/start', '/api/battles/checkpoint', '/api/battles/resume', '/api/battles/abandon'].includes(path))
        metric.canaryRoute = path;
      const response = await battleRoute(request, path, body, { repository, auth, config, settings, now: timestamp,
        clock: now, replayBinding: env.PLAYER_REPLAY, battleAccess });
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
    if (path === '/' && env.ASSETS) return serveGamePage(request, env.ASSETS, now());
      const event = { route: path.startsWith('/api/') ? path.split('/').slice(0, 4).join('/') : 'assets',
        status: response.status, latencyMs: performance.now() - started, rowsRead: metric.rowsRead, rowsWritten: metric.rowsWritten };
      observe(event);
      if (metric.canaryRoute && [event.latencyMs, event.rowsRead, event.rowsWritten].every(value => Number.isFinite(value) && value >= 0)) {
        const ray = request.headers.get('CF-Ray');
        // Fixed private record only: no request/body/SQL/account/session data.
        // This is wall time and full-request D1 metadata, never edge CPU.
        try { logCanary({ kind: 'player_canary_d1_v1', environment: 'staging', scope: PLAYER_CANARY_SCOPE,
          route: metric.canaryRoute, status: event.status, rowsRead: event.rowsRead, rowsWritten: event.rowsWritten,
          latencyMs: event.latencyMs, ...(typeof ray === 'string' && /^[a-f0-9]{16}(?:-[A-Z]{3})?$/.test(ray) ? { cfRay: ray } : {}) }); }
        catch { /* Observability failure must not change an already committed response. */ }
      }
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
