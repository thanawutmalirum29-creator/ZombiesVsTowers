import { zombieAttackProfile } from "../data/zombieCombat.js";
import { REWARD_CONFIG } from "../data/waveConfig.js";
import { blueprintDrops, rollBlueprint } from "../data/blueprints.js";
import { calcExpFromReward, getEnemyStats } from "./waveScaling.js";

// Compare each issued combatant to the walker at the same wave. Log ratios
// keep HP, damage and armor growth from multiplying each other indefinitely.
export function threatMultiplier(group, wave) {
  if (group.key === "ground_melee") return 1;
  const ref = getEnemyStats("ground_melee", wave);
  const profile = zombieAttackProfile(group.attackMode);
  const dpsRatio = (group.damage / profile.cooldown) / (ref.damage / .5);
  const ranged = Math.log2(profile.range / 40);
  const durability = .44 * Math.log2(group.hp / ref.hp) + .13 * Math.log2(1 + (group.armor || 0) / 3);
  const pressure = .19 * Math.log2(dpsRatio) + .14 * Math.log2(group.speed / ref.speed) + .23 * ranged;
  const traits = (group.type === "air" ? .31 : 0) + (group.regenPercent || 0) * 14 + (group.attackMode === "lightning" ? .65 : 0);
  const value = Math.max(.55, 1 + durability + pressure + traits);
  // Bosses occupy a single roster slot and change attack pressure between phases.
  return group.isBoss ? Math.min(12, value * 2.65) : Math.min(4.3, value);
}

export function coinReward(group, wave, multiplier = 1, ticket = .5, challenge = false) {
  const base = challenge
    ? 50 - 44 * Math.exp(-.012 * wave)
    : 30 - 23.5 * Math.exp(-.013 * wave);
  const threat = challenge ? (group.isBoss ? 3 : 1) : threatMultiplier(group, wave);
  const variance = challenge ? .25 : .12;
  return Math.max(1, Math.floor(Math.round(base * threat * (1 + (2 * ticket - 1) * variance)) * multiplier));
}

export function killLoot(group, wave, { multiplier = 1, challenge = false } = {}, random = Math.random) {
  const money = coinReward(group, wave, multiplier, random(), challenge);
  const blueprint = challenge ? null : rollBlueprint(blueprintDrops(group.key, wave), random);
  return { money, exp: challenge ? 0 : calcExpFromReward(money, group.isBoss), blueprint };
}

export function milestoneLoot(wave, firstClear) {
  const boss = wave % 10 === 0;
  return {
    firstDiamonds: firstClear ? (boss ? REWARD_CONFIG.bossDiamonds : REWARD_CONFIG.milestoneDiamonds) : 0,
    repeatDiamonds: !firstClear && boss ? 2 : 0,
    gold: firstClear ? REWARD_CONFIG.trainingGold[wave] || 0 : 0,
    tower: firstClear ? ({ 5: "coil", 40: "sharpshooter1" }[wave] || null) : null,
  };
}
