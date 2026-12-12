export const REWARD_TIME_UNITS_PER_SECOND = 360;
export const REWARD_BOOST_VERSION = 1;
// Keep translated UI copy out of the combat-source hash. This small rules
// catalog is checked against the display catalog in tests before publishing.
export const REWARD_BATTLE_RULES = Object.freeze({
  speed_x3_5m: Object.freeze({ effect: 'battle_speed', multiplier: 3, activePlaySeconds: 300, waves: 0 }),
  attack_10_1wave: Object.freeze({ effect: 'tower_damage', multiplier: 1.1, activePlaySeconds: 0, waves: 1 }),
  shield_10_1wave: Object.freeze({ effect: 'tower_health', multiplier: 1.1, activePlaySeconds: 0, waves: 1 }),
});
const rewardOffer = id => Object.hasOwn(REWARD_BATTLE_RULES, id) ? REWARD_BATTLE_RULES[id] : null;
const id = value => typeof value === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(value);
const count = (value, max) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const fields = ["schemaVersion", "grantId", "grantRevision", "offerId", "remainingUnits", "remainingWaves"];

/** A structural check, NOT authorization. Only the server may select this
 * snapshot from its reward ledger after the account and battle CAS succeed. */
export function validRewardBoost(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).length !== fields.length || fields.some(key => !Object.hasOwn(value, key)) ||
    value.schemaVersion !== REWARD_BOOST_VERSION || !id(value.grantId) ||
    !count(value.grantRevision, Number.MAX_SAFE_INTEGER)) return false;
  const offer = rewardOffer(value.offerId);
  return Boolean(offer && count(value.remainingUnits, offer.activePlaySeconds * REWARD_TIME_UNITS_PER_SECOND)
    && count(value.remainingWaves, offer.waves) &&
    (offer.effect === "battle_speed" ? value.remainingUnits > 0 && value.remainingWaves === 0
      : value.remainingUnits === 0 && value.remainingWaves === 1));
}

/** Battle-only effects never edit the persistent inventory or tower level. */
export function rewardBattleEffects(boost, mode) {
  const none = { speedLimit: 1, damageMultiplier: 1, healthMultiplier: 1, remainingUnits: 0, assisted: false };
  if (boost == null) return none;
  if (mode !== "practice" || !validRewardBoost(boost)) throw Error("Reward boosts require a server-authorized farming battle");
  const offer = rewardOffer(boost.offerId);
  return { speedLimit: offer.effect === "battle_speed" ? 3 : 1,
    damageMultiplier: offer.effect === "tower_damage" ? offer.multiplier : 1,
    healthMultiplier: offer.effect === "tower_health" ? offer.multiplier : 1,
    remainingUnits: boost.remainingUnits, assisted: true };
}

export function applyRewardTowerStats(tower, effects) {
  if (!effects?.assisted) return;
  // A kernel applies this once while constructing each fresh battle tower.
  // Multiplying maxHP and hp equally preserves a pre-existing HP ratio.
  if (effects.damageMultiplier !== 1 && Number.isFinite(tower.damage)) tower.damage *= effects.damageMultiplier;
  if (effects.healthMultiplier !== 1) {
    if (Number.isFinite(tower.maxHp)) tower.maxHp *= effects.healthMultiplier;
    if (Number.isFinite(tower.hp)) tower.hp *= effects.healthMultiplier;
  }
}

export function advanceRewardClock(remainingUnits, elapsedUnits) {
  if (!count(remainingUnits, 108000) || !count(elapsedUnits, 3600)) throw Error("Invalid reward clock");
  return Math.max(0, remainingUnits - elapsedUnits);
}

export function rewardSpeedLimit(boost, remainingUnits, ordinaryLimit = 1) {
  const base = ordinaryLimit === 2 ? 2 : 1;
  return validRewardBoost(boost) && boost.offerId === "speed_x3_5m" && count(remainingUnits, 108000) && remainingUnits > 0 ? 3 : base;
}
