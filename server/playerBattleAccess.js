// Player release authorization only. This module grants no administration or
// public readiness and must never be controlled by request JSON or headers.
import { allowedIdentities, identityKey } from './auth.js';
import { ApiError, requireValue } from './errors.js';
import { BATTLE_RULESET_VERSION } from './battleMetadata.js';

export const PLAYER_CANARY_SCOPE = 'staging-canary-v1';
export const PLAYER_CANARY_ORIGIN = 'https://zombiesvstowers-staging.thanawutmalirum29.workers.dev';
export const PLAYER_CANARY_MAX_WINDOW = 72 * 60 * 60 * 1000;
const identityPattern = /^(github:[1-9][0-9]{0,15}|google:[A-Za-z0-9_-]{1,255})$/;
const enabled = value => value === true || value === 'true';
function utc(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const result = Date.parse(value);
  return Number.isSafeInteger(result) && result >= 0
    && new Date(result).toISOString().replace('.000Z', 'Z') === value.replace('.000Z', 'Z') ? result : null;
}
export function readPlayerCanaryConfig(env) {
  const raw = env.PLAYER_BATTLE_CANARY_IDENTITIES;
  // The initial release scope is exactly one verified tester, not a broad
  // invitation mechanism. Malformed/multiple identities close the scope.
  const key = typeof raw === 'string' && raw.length <= 270 ? raw.trim() : '';
  const validIdentity = identityPattern.test(key) && allowedIdentities(env).has(key);
  const startsAt = utc(env.PLAYER_BATTLE_CANARY_START_AT), expiresAt = utc(env.PLAYER_BATTLE_CANARY_END_AT);
  const validWindow = startsAt !== null && expiresAt !== null && expiresAt > startsAt
    && expiresAt - startsAt <= PLAYER_CANARY_MAX_WINDOW;
  const split = key.indexOf(':');
  return {
    enabled: enabled(env.PLAYER_BATTLE_CANARY_ENABLED),
    configured: validIdentity && validWindow,
    startsAt, expiresAt,
    identity: validIdentity ? { provider: key.slice(0, split), subject: key.slice(split + 1) } : null,
  };
}
export function resolvePlayerBattleAccess({ config, settings, auth, now, requestOrigin, replayBinding }) {
  const canary = config.playerBattleCanary;
  if (!canary?.enabled || !canary.configured || config.environment !== 'staging'
    || config.origin !== PLAYER_CANARY_ORIGIN || requestOrigin !== PLAYER_CANARY_ORIGIN
    || config.onlineEnabled !== true || config.configured !== true || config.betaOnly !== true || config.registrationOpen !== false
    || config.battlesEnabled !== false || config.leaderboardEnabled !== false
    || config.playerReplayMode !== 'durable-object' || !replayBinding
    || typeof replayBinding.idFromName !== 'function' || typeof replayBinding.get !== 'function'
    || config.maintenance || settings.maintenance || settings.registrationOpen !== false
    || !['normal', 'warn', 'degraded'].includes(settings.budgetLevel)
    || settings.battlesEnabled !== false || settings.leaderboardEnabled !== false
    || !Number.isSafeInteger(settings.revision) || settings.revision < 0
    || !Number.isSafeInteger(now) || now < canary.startsAt || now >= canary.expiresAt
    || !auth?.player_id || !Array.isArray(auth.identities)
    || !auth.identities.some(identity => identityKey(identity) === identityKey(canary.identity))) return null;
  return Object.freeze({ scope: PLAYER_CANARY_SCOPE, startsAt: canary.startsAt, expiresAt: canary.expiresAt,
    identity: { ...canary.identity }, settingsRevision: settings.revision });
}
export function publicPlayerBattleAccess(access) {
  return access ? { scope: PLAYER_CANARY_SCOPE, canStart: true, startsAt: access.startsAt, expiresAt: access.expiresAt,
    rulesetVersion: BATTLE_RULESET_VERSION, economy: 'staging-persistent', leaderboard: false }
    : { scope: null, canStart: false, leaderboard: false };
}
export function canaryClosed() {
  return new ApiError('BATTLE_CANARY_CLOSED', 'สิทธิ์ทดสอบการต่อสู้ Staging ปิดหรือเปลี่ยนแล้ว รายการที่ยืนยันและการถอนกำลังยังคงกู้คืนได้', 403);
}
export function assertPlayerCanaryWindow(access, now) {
  requireValue(access?.scope === PLAYER_CANARY_SCOPE && Number.isSafeInteger(now)
    && Number.isSafeInteger(access.startsAt) && Number.isSafeInteger(access.expiresAt)
    && access.startsAt <= now && now < access.expiresAt && access.expiresAt - access.startsAt <= PLAYER_CANARY_MAX_WINDOW
    && identityPattern.test(identityKey(access.identity || {}))
    && Number.isSafeInteger(access.settingsRevision) && access.settingsRevision >= 0,
  'BATTLE_CANARY_CLOSED', canaryClosed().message, 403);
}
// Used in BOTH the attempt reservation and the final atomic reward commit.
// Deployment environment values are fixed for an invocation; DB identity,
// session and configuration revision remain revocable while the DO is awaited.
export function playerCanaryEligibility(access, auth, now) {
  if (!access) return { sql: '1', args: [] };
  assertPlayerCanaryWindow(access, now);
  return { sql: `EXISTS(SELECT 1 FROM auth_identities WHERE player_id=? AND provider=? AND subject=?)
    AND EXISTS(SELECT 1 FROM game_configuration WHERE id=1 AND revision=?
      AND json_extract(value_json,'$.maintenance')=0
      AND json_extract(value_json,'$.registrationOpen')=0
      AND json_extract(value_json,'$.budgetLevel') IN ('normal','warn','degraded')
      AND json_extract(value_json,'$.battlesEnabled')=0 AND json_extract(value_json,'$.leaderboardEnabled')=0)`,
  args: [auth.player_id, access.identity.provider, access.identity.subject, access.settingsRevision] };
}
