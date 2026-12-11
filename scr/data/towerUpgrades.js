import { TOWER_TYPES, MAX_TOWER_LEVEL } from "./towerTypes.js";
import { moduleBonuses } from "./modules.js";
import { specialStats } from "./specialTowers.js";

export const researchLimit = bestWave => Math.max(0, Math.floor((bestWave - 101) / 25) + 1);
export const researchCost = rank => 12000 + 1800 * rank;
export const researchFactor = rank => 1 + .5 * rank / (rank + 18);

// Rebuild from base stats and preserve the current health fraction.
export function setTowerStats(tower, level, modules = {}, research = tower.research || 0) {
  const cfg = TOWER_TYPES[tower.type];
  const healthFraction = tower.hp / tower.maxHp;
  const bonus = moduleBonuses(modules);
  let damage = cfg.damage, hp = cfg.hp, range = cfg.range, cooldown = cfg.cooldown;
  if (cfg.healPercent) {
    hp += (cfg.hpPerLevel || 0) * (level - 1);
    tower.healPercent = cfg.healPercent + .0125 * (level - 1);
    cooldown = Math.max(1.5, cooldown - .15 * (level - 1));
  } else if (cfg.growth === "diamond") {
    const early = Math.min(level - 1, 4), late = Math.max(0, level - 5);
    damage *= 1.204 ** early * 1.1075 ** late;
    hp *= 1.158 ** early * 1.1075 ** late;
    range += 5.5 * early + 4.7 * late;
    cooldown *= .968 ** early * .975 ** late;
  } else {
    const early = Math.min(level - 1, 14), late = Math.max(0, level - 15);
    damage *= 1.0295 ** early * 1.0471 ** late;
    hp *= 1.029 ** early * 1.035 ** late;
    range += 1.45 * early + 1.3 * late;
    cooldown *= .9925 ** (level - 1);
  }
  const ability = specialStats(tower.type, level);
  if (ability) {
    cooldown = ability.cooldown;
    if (ability.damage !== undefined) damage = ability.damage;
    if (cfg.special !== "freeze") range = 0; // Global/field-zone, not a local targeting radius.
  }
  // Support HP has its own curve; damage, range and cooldown keep their existing family.
  if (cfg.hpGrowth) hp = cfg.hp * cfg.hpGrowth ** (level - 1);
  tower.level = level;
  if (cfg.pulse) tower.pulseSlow = cfg.pulse.slow + cfg.pulse.slowPerLevel * (level - 1);
  if (cfg.shield) tower.shieldCap = cfg.shield.cap + cfg.shield.capPerLevel * (level - 1);
  tower.modules = { ...modules };
  tower.research = research;
  tower.damage = damage * bonus.damage * researchFactor(research);
  tower.bossDamageFactor = bonus.bossDamage / bonus.damage;
  tower.range = range * bonus.range;
  tower.aimRange = tower.range * 1.25;
  tower.maxHp = hp * bonus.hp * researchFactor(research);
  tower.hp = tower.maxHp * healthFraction;
  tower.cooldownMax = cooldown / bonus.speed;
  tower.rebuildTimeFactor = bonus.rebuild;
}

export function applyTowerUpgrade(tower) {
  if (tower.level < (TOWER_TYPES[tower.type].maxLevel || MAX_TOWER_LEVEL)) {
    setTowerStats(tower, tower.level + 1, tower.modules);
  }
}

// Round cumulative investment so each stage costs its exact advertised budget.
function stageInvestment(budget, steps, completed) {
  const f = completed / steps;
  return Math.round(budget * f * (0.75 + 0.25 * f));
}

export function upgradePrice(type, level) {
  const cfg = TOWER_TYPES[type];
  if (level >= (cfg.maxLevel || MAX_TOWER_LEVEL)) return 0;
  if (!cfg.upgradeBudget) return Math.floor(cfg.cost / 2 * level ** 0.1);
  const base = TOWER_TYPES[type.replace(/_evo1$/, "")];
  const baseCap = base.maxLevel || MAX_TOWER_LEVEL;
  const evolvedStage = level >= baseCap;
  const steps = evolvedStage ? cfg.maxLevel - baseCap : baseCap - 1;
  const completed = evolvedStage ? level - baseCap : level - 1;
  const budget = evolvedStage ? cfg.evolutionBudget : base.upgradeBudget;
  return stageInvestment(budget, steps, completed + 1) - stageInvestment(budget, steps, completed);
}

export function investmentAtLevel(type, level) {
  const max = Math.min(level, TOWER_TYPES[type].maxLevel || MAX_TOWER_LEVEL);
  let paid = 0;
  for (let n = 1; n < max; n++) paid += upgradePrice(type, n);
  return paid;
}
