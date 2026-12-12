import { ApiError } from './errors.js';
import { readPlayerCanaryConfig } from './playerBattleAccess.js';
import { readCommercePrices } from './commerceCatalog.js';
import { requestAppOrigin } from './appOrigins.js';
import { parseAdOrigins, parseDisplayUnits, parseAdRegions } from './adPolicy.js';

export const STATE_SCHEMA_VERSION = 1;
export const BUILD_VERSION = 'online-alpha-1';
export const API_VERSION = 'online-alpha-1';
export const FREE_BUDGET = Object.freeze({ requests: 100000, rowsRead: 5000000, rowsWritten: 100000, databaseBytes: 500000000 });
const enabled = value => value === true || value === 'true';
export function environment(env) {
  return ['development', 'staging'].includes(env.ENVIRONMENT) ? env.ENVIRONMENT : 'production';
}
export function getConfig(env, request) {
  const stage = environment(env);
  const origin = requestAppOrigin(env, stage, request);
  const isPages = stage === 'production' && origin === env.PAGES_ORIGIN;
  // The canonical Google client is already in use. A new Pages hostname must
  // be added to that client's authorized JavaScript origins and verified by an
  // operator before this separate gate is enabled; a hosting-plan change is
  // unrelated. Existing canonical sessions and Google login remain unchanged.
  const googleConfigured = Boolean(env.GOOGLE_CLIENT_ID) && (!isPages || enabled(env.PAGES_GOOGLE_ENABLED));
  const githubConfigured = Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);
  const commerceMode = ['TEST', 'LIVE'].includes(env.COMMERCE_MODE) ? env.COMMERCE_MODE : 'OFF';
  const commerceSecret = typeof env.STRIPE_SECRET_KEY === 'string' ? env.STRIPE_SECRET_KEY : '';
  const webhookSecret = typeof env.STRIPE_WEBHOOK_SECRET === 'string' ? env.STRIPE_WEBHOOK_SECRET : '';
  return {
    environment: stage,
    onlineEnabled: enabled(env.ONLINE_ENABLED),
    registrationOpen: enabled(env.REGISTRATION_OPEN),
    betaOnly: env.BETA_ONLY !== 'false',
    maxPlayers: Math.min(1000, Math.max(1, Number.parseInt(env.MAX_PLAYERS || '250', 10) || 250)),
    maintenance: enabled(env.MAINTENANCE),
    origin,
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    githubClientId: env.GITHUB_CLIENT_ID || '',
    authProviders: { github: githubConfigured, google: googleConfigured },
    turnstileSiteKey: env.TURNSTILE_SITE_KEY || '',
    sessionTtl: Math.min(604800, Math.max(900, Number(env.SESSION_TTL_SECONDS) || 604800)),
    adsMode: ['TEST', 'LIVE'].includes(env.ADS_MODE) ? env.ADS_MODE : 'OFF',
    adsProvider: env.ADS_PROVIDER === 'google-h5' ? 'google-h5' : 'mock',
    publisherId: env.ADS_PUBLISHER_ID || '',
    adsApproved: enabled(env.ADS_APPROVED),
    adsPrivacyReady: enabled(env.ADS_PRIVACY_READY),
    adRegion: typeof request?.cf?.country === 'string' && /^[A-Z]{2}$/.test(request.cf.country) ? request.cf.country : 'unknown',
    adCapabilities: {
      displayApproved: enabled(env.ADS_DISPLAY_APPROVED), h5Approved: enabled(env.ADS_H5_APPROVED),
      admobApproved: enabled(env.ADS_ADMOB_APPROVED), websiteApproved: enabled(env.ADS_WEBSITE_APPROVED),
      approvedOrigins: parseAdOrigins(env.ADS_APPROVED_ORIGINS_JSON, [env.APP_ORIGIN, env.PAGES_ORIGIN].filter(Boolean)),
      displayAdUnits: parseDisplayUnits(env.ADS_DISPLAY_AD_UNITS_JSON),
      cmpId: /^\d{1,6}$/.test(String(env.ADS_CMP_ID || '')) ? Number(env.ADS_CMP_ID) : 0,
      reviewedRegions: parseAdRegions(env.ADS_REVIEWED_REGIONS_JSON),
    },
    // Runtime release selection is pinned to the reviewed ruleset and kernel.
    // It also requires the private full-route DO and independent D1 switches.
    battlesEnabled: enabled(env.BATTLES_ENABLED), leaderboardEnabled: enabled(env.LEADERBOARD_ENABLED),
    // The separate kernel helper remains staging-only. Public production
    // replay runs directly inside the private full-route battle service.
    playerReplayMode: env.PLAYER_REPLAY_MODE || 'direct',
    playerBattleExecutionMode: env.PLAYER_BATTLE_EXECUTION_MODE || 'direct',
    publicBattleRelease: env.PUBLIC_BATTLE_RELEASE || '',
    battleServiceConfigured: Boolean(env.PLAYER_BATTLE_SERVICE
      && typeof env.PLAYER_BATTLE_SERVICE.idFromName === 'function' && typeof env.PLAYER_BATTLE_SERVICE.get === 'function'),
    playerBattleCanary: readPlayerCanaryConfig(env),
    purchasesEnabled: false, rewardedEconomyEnabled: false,
    commerce: { mode: commerceMode, approved: enabled(env.COMMERCE_APPROVED), legalReady: enabled(env.COMMERCE_LEGAL_READY),
      secretKey: commerceSecret, webhookSecret, prices: readCommercePrices(env.STRIPE_PRICES_JSON),
      credentialsReady: new RegExp('^sk_' + (commerceMode === 'LIVE' ? 'live' : 'test') + '_[A-Za-z0-9]{16,}$').test(commerceSecret)
        && /^whsec_[A-Za-z0-9]{16,}$/.test(webhookSecret) },
    configured: Boolean(env.DB && (googleConfigured || githubConfigured) && env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY && (env.APP_ORIGIN || stage === 'development')),
  };
}
export function requireOnline(env) {
  const config = getConfig(env);
  if (!config.onlineEnabled) throw new ApiError('ONLINE_DISABLED', 'ระบบบัญชีออนไลน์ยังไม่เปิดให้บริการ', 503);
  if (!env.DB) throw new ApiError('DATABASE_UNAVAILABLE', 'ยังไม่ได้ตั้งค่าฐานข้อมูลออนไลน์', 503);
  return config;
}
export function quotaPolicy(level, operation) {
  if (level === 'maintenance') return ['recover', 'logout', 'export'].includes(operation);
  if (level === 'reserve') return !['register', 'battle', 'analytics', 'ad', 'purchase'].includes(operation);
  if (level === 'degraded') return !['register', 'analytics', 'ad', 'purchase'].includes(operation);
  return true;
}
export function enforcePolicy(config, settings, operation) {
  if ((config.maintenance || settings.maintenance) && !['recover', 'logout', 'export'].includes(operation)) {
    throw new ApiError('MAINTENANCE', 'กำลังดูแลระบบ รายการที่บันทึกแล้วสามารถกู้คืนได้', 503);
  }
  if (!quotaPolicy(settings.budgetLevel, operation)) throw new ApiError('BUDGET_PROTECTION', 'ระบบกำลังสำรองโควตาเพื่อบันทึกรายการที่ค้างอยู่ กรุณากลับมาใหม่', 503);
}
