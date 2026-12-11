import { ENEMY_BASE } from "./waveConfig.js";
import { getEnemyStats } from "../systems/waveScaling.js";

// Each row is one arena wave. The third column is the mission's specialist enemy.
const formations = [
  [3, 0, 0], [3, 1, 0], [2, 2, 1], [3, 2, 1], [3, 3, 1],
  [4, 2, 2], [3, 4, 2], [4, 3, 2], [4, 4, 3], [3, 3, 2], [4, 3, 3], [4, 4, 3],
];

// One cleared wave is one level; each mission has its own persistent checkpoint.
export function challengeLevelFor(wavesCleared) {
  const cleared = Number(wavesCleared);
  return Number.isSafeInteger(cleared) && cleared >= 0
    ? Math.min(Number.MAX_SAFE_INTEGER - 1, cleared) + 1 : 1;
}

export function getTowerLimit(session, slotCount) {
  return session?.id === "one_tower" ? 1 : slotCount;
}

export const CHALLENGES = {
  one_tower: {
    name: "One Tower", description: "เลือกป้อมชนิดเดียว วางได้ครั้งละ 1 ป้อมตลอดรอบ",
    specialist: "ground_melee",
    rewardMultiplier: 1.75, rewardMoney: 1000, scoreBase: 12000,
  },
  no_upgrade: {
    name: "No Upgrade", description: "จัดแนวรับด้วยป้อมเลเวล 1 ตลอดทั้งภารกิจ",
    specialist: "air_melee",
    rewardMultiplier: 1.75, rewardMoney: 1200, scoreBase: 13000,
  },
  speedrun: {
    name: "Speedrun",
    specialist: "swarm_fast",
    timeLimitSeconds: 45, rewardMultiplier: 2, rewardMoney: 1800, scoreBase: 15000,
  },
};

export function getChallengeDefinition(id, level = 1) {
  if (!Object.hasOwn(CHALLENGES, id) || !Number.isSafeInteger(level) || level < 1) return null;
  const mission = CHALLENGES[id];
  const steps = level - 1;
  const boss = level % 10 === 0;
  const timeLimitSeconds = mission.timeLimitSeconds ? mission.timeLimitSeconds + (boss ? 10 : 0) : null;
  // Gentle, uncapped growth: enemy strength rises while keeping the on-screen army bounded.
  const payout = 1 + steps * 0.012;
  return {
    ...mission, id, level, boss, timeLimitSeconds,
    description: timeLimitSeconds ? `ผ่านเลเวลนี้ภายใน ${timeLimitSeconds} วินาที` : mission.description,
    hpScale: 0.8 * (1 + steps * 0.015), damageScale: 0.85 * (1 + steps * 0.008),
    rewardMoney: Math.round(mission.rewardMoney / 10 * payout),
    rewardDiamonds: boss ? 2 : 0,
    scoreBase: Math.round(mission.scoreBase / 10 * payout),
    // Re-entering an advanced checkpoint does not require farming the early levels again.
    startingMoney: Math.round(100 + steps * 25),
  };
}

export function generateChallengeWave(session, wave) {
  const mission = getChallengeDefinition(session.id, wave);
  if (!mission) throw new RangeError("Invalid challenge wave");
  // Cycle late formations forever; the early ten waves keep their familiar sequence.
  const index = wave <= formations.length ? wave - 1 : 8 + (wave - 13) % 4;
  const [walkers, runners, specialists] = formations[index];
  const extra = wave - 1;
  const counts = {
    ground_melee: walkers + Math.min(8, Math.floor(extra / 15)),
    swarm_fast: runners + Math.min(6, Math.floor(extra / 25)),
  };
  counts[mission.specialist] = (counts[mission.specialist] || 0) + specialists + Math.min(4, Math.floor(extra / 30));
  if (mission.boss) counts.boss_ground = 1;
  return Object.entries(counts).filter(([, count]) => count > 0).map(([key, count]) => {
    const { type, attackMode } = ENEMY_BASE[key];
    const isBoss = key === "boss_ground";
    // Use the original boss introduction and a bounded early-wave stat curve.
    // The separate linear level multiplier never resets when formations repeat.
    const stats = getEnemyStats(key, isBoss ? ENEMY_BASE.boss_ground.unlockWave : Math.min(wave, 9));
    return {
      ...stats, key, type, attackMode, count, isBoss, rewardWave: wave, rewardIsBoss: isBoss,
      hp: stats.hp * mission.hpScale, damage: stats.damage * mission.damageScale,
    };
  });
}
