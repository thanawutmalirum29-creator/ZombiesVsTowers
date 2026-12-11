// src/systems/waveScaling.js
import { ENEMY_BASE, REWARD_CONFIG, CORE_WAVE_CURVE, SURVIVAL_WAVE_CURVE } from "../data/waveConfig.js";

// ไต่ความเร็วแบบเข้าใกล้เพดานเรื่อยๆ (asymptotic) แทนเส้นตรงที่พุ่งไม่หยุด — เกมยังเล่นได้จริงเวฟท้ายๆ
export function calcSpeed(base, max, wave, sharpness = 0.02) {
  return max - (max - base) * Math.exp(-sharpness * wave);
}

export function countByWave(wave, cfg) {
  if (wave < cfg.unlockWave) return 0;
  const steps = Math.floor((wave - cfg.unlockWave) / cfg.countEvery);
  return Math.min(cfg.countBase + steps, cfg.countMax);
}

export function getEnemyStats(key, wave) {
  const cfg = ENEMY_BASE[key];
  // Every tower has a finite level cap. Keep late opponents approaching a
  // field-tested combat budget while spawn counts and loot still use the real wave.
  if (wave > 120) wave = 120 + 22 * ((wave - 120) / (wave - 120 + 22));
  const { hpGrowthStart, hpGrowthCap, damageStart, damageEnd, damageMultiplier } = SURVIVAL_WAVE_CURVE;
  const hp = cfg.baseHp * (wave <= hpGrowthStart
    ? cfg.hpGrowth ** wave
    : cfg.hpGrowth ** hpGrowthStart * Math.min(cfg.hpGrowth, hpGrowthCap) ** (wave - hpGrowthStart));
  const damage = cfg.baseDmg * cfg.dmgGrowth ** wave;
  const speed = calcSpeed(cfg.baseSpeed, cfg.speedMax, wave);
  const armor = cfg.armorBase + Math.floor(wave / 10) * cfg.armorPer10;
  // ROADMAP.md หัวข้อ 7 เฟซ 2 — brute_ground ใช้ regenPercent (สัดส่วน maxHP ที่ฟื้นต่อวินาที ดู Zombie.js)
  // ไม่ scale ตามเวฟ (คงที่เป็น % เสมอ) ต่างจาก armor ที่เพิ่มทุก 10 เวฟ เพราะ % ของ maxHP ที่โตแบบทวีคูณอยู่แล้ว
  // ทำให้ regen ยังมีน้ำหนักสัมพัทธ์ใกล้เคียงเดิมไปเรื่อยๆ ไม่ต้องมีสูตรเพิ่มอีกชั้น
  const regenPercent = cfg.regenPercent || 0;
  const stats = { hp, damage, speed, armor, regenPercent };
  const { start, peak } = CORE_WAVE_CURVE;
  if (wave > start) {
    const weight = Math.min(1, (wave - start) / (peak - start));
    const target = key.startsWith("boss_") ? CORE_WAVE_CURVE.boss : CORE_WAVE_CURVE.enemy;
    stats.hp *= 1 + (target.hp - 1) * weight;
    stats.damage *= 1 + (target.damage - 1) * weight;
  }
  const damageBlend = Math.max(0, Math.min(1, (wave - damageStart) / (damageEnd - damageStart)));
  stats.damage *= 1 + (damageMultiplier - 1) * damageBlend;
  return wave === cfg.unlockWave ? { ...stats, ...cfg.firstEncounter } : stats;
}

export function calcExpFromReward(reward, isBoss) {
  let exp = reward * REWARD_CONFIG.expRatio;
  if (isBoss) exp *= 1.5;
  return Math.max(1, Math.floor(exp));
}


const FIRST_LEVEL_EXP = 35;
const LEVEL_EXP_RATE = 100;

export function expToNextLevel(level) {
  return level === 1 ? FIRST_LEVEL_EXP : level * LEVEL_EXP_RATE;
}

// Saves store the current level and unspent EXP. Sum the costs of completed levels.
export function cumulativePlayerExp({ level = 1, exp = 0 } = {}) {
  const n = Number.isFinite(Number(level)) ? Math.max(1, Math.trunc(level)) : 1;
  const completed = n === 1 ? 0 : FIRST_LEVEL_EXP + LEVEL_EXP_RATE * (n * (n - 1) / 2 - 1);
  return completed + (Number.isFinite(Number(exp)) ? Math.max(0, Number(exp)) : 0);
}
