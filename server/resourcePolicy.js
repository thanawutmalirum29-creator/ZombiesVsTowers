// Application safety budgets, not Cloudflare's account-wide billing limits.
// Billing detection never raises these certified ceilings automatically.
import { ApiError } from './errors.js';

export const RESOURCE_POLICY_DEFAULTS = Object.freeze({ schemaVersion: 1, checkpointTicks: 600,
  globalAttemptsPerDay: 3000, playerAttemptsPerDay: 1500, playerAttemptsPerMinute: 90,
  leaderboardRefreshSeconds: 60 });
export const RESOURCE_POLICY_CEILINGS = Object.freeze({ checkpointTicks: 600,
  globalAttemptsPerDay: 3000, playerAttemptsPerDay: 1500, playerAttemptsPerMinute: 90,
  leaderboardRefreshSeconds: 300 });
const ranges = { globalAttemptsPerDay: [100, 3000], playerAttemptsPerDay: [20, 1500],
  playerAttemptsPerMinute: [5, 90], leaderboardRefreshSeconds: [30, 300] };

export function resourcePolicy(settings = {}) {
  const stored = settings.resourcePolicy;
  if (stored === undefined) return { ...RESOURCE_POLICY_DEFAULTS };
  const invalid = () => { throw new ApiError('RESOURCE_POLICY_INVALID', 'งบทรัพยากรยังไม่ถูกต้อง กรุณาติดต่อผู้ดูแล', 503); };
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)
    || Object.keys(stored).length !== Object.keys(RESOURCE_POLICY_DEFAULTS).length
    || Object.keys(stored).some(key => !Object.hasOwn(RESOURCE_POLICY_DEFAULTS, key))) invalid();
  const value = { ...stored };
  if (value.schemaVersion !== 1 || ![120, 300, 600].includes(value.checkpointTicks)) invalid();
  for (const [key, [min, max]] of Object.entries(ranges))
    if (!Number.isSafeInteger(value[key]) || value[key] < min || value[key] > max) invalid();
  if (value.playerAttemptsPerDay > value.globalAttemptsPerDay || value.playerAttemptsPerMinute > value.playerAttemptsPerDay) invalid();
  return value;
}

export function publicResourcePolicy(settings = {}) {
  return { ...resourcePolicy(settings), ceilings: { ...RESOURCE_POLICY_CEILINGS },
    scope: 'environment-database', checkpointUnit: 'simulation-ticks', ticksPerSecond: 60,
    paidPlanRaisesBudgetsAutomatically: false };
}
