// Shared by the combat entity and preparation intelligence. These are
// configured attack parameters, not an estimate of effective DPS.
export function zombieAttackProfile(attackMode) {
  return {
    range: attackMode === "melee" ? 40 : attackMode === "ranged" ? 160 : 185,
    cooldown: attackMode === "lightning" ? 2.1 : attackMode === "ranged" ? 1.5 : 0.5,
  };
}

// All timings are simulation seconds. The first call is charged on approach.
export const BOSS_ROAR = Object.freeze({
  firstDelay: 4, cooldown: 8, engageRange: 85, radius: 140,
  windup: .75, pulses: 4, interval: .45, damageFactor: .55, recovery: .35,
});
export const ROAR_END = BOSS_ROAR.windup + BOSS_ROAR.pulses * BOSS_ROAR.interval + BOSS_ROAR.recovery;

export const BRUTE_POISON = Object.freeze({
  radius: 70, poolSeconds: 4, lingerSeconds: 2, tickSeconds: 1,
  blastFactor: .65, tickFactor: .16,
});
