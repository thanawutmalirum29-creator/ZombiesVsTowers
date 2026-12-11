// Acquisition rules are versioned independently from combat/economy balance.
// Retired points stay available in exported saves as history, never as currency.
export const GACHA_RULES_VERSION = 1;
export const GACHA_BACKUP_KEY = "tvz_before_independent_gacha";

function record(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function migrateIndependentGacha(row, raw, storage = globalThis.localStorage) {
  const previousVersion = Number(row.gacha_rules_version) || 0;
  const hasPoints = Object.hasOwn(row, "supply_points");
  const hasFirstDraw = Object.hasOwn(row, "first_diamond_used");
  if (previousVersion >= GACHA_RULES_VERSION && !hasPoints && !hasFirstDraw) return false;

  if (previousVersion < GACHA_RULES_VERSION && storage.getItem(GACHA_BACKUP_KEY) === null) {
    storage.setItem(GACHA_BACKUP_KEY, raw);
  }
  const history = { ...record(row.retired_gacha) };
  const points = new Map(Object.entries(record(history.supplyPoints)));
  for (const [pool, value] of Object.entries(record(row.supply_points))) {
    const count = Number(value);
    if (!Number.isFinite(count) || count < 0) continue;
    // A stale snapshot may contain both formats. Never add the same history twice.
    points.set(pool, Math.max(Number(points.get(pool)) || 0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(count))));
  }
  history.supplyPoints = Object.fromEntries(points);
  if (hasFirstDraw) history.firstDiamondUsed = Boolean(history.firstDiamondUsed || row.first_diamond_used);
  row.retired_gacha = history;
  delete row.supply_points;
  delete row.first_diamond_used;
  row.gacha_rules_version = Math.max(previousVersion, GACHA_RULES_VERSION);
  return true;
}
