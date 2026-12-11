export { TOWER_MUZZLE } from "./towerWeapons.js";

export const MAX_TOWER_LEVEL = 15;

// ===== BASE DEFINITIONS =====
const BASE_TOWERS = {
  normal: {
    cost: 20, range: 140, cooldown: 0.9, damage: 7, hp: 90,
    color: "#DFF3FF", target: "ground", rarity: 100,
  },
  rapid: {
    cost: 55, range: 115, cooldown: 0.22, damage: 3.5, hp: 70,
    critChance: 0.12, critDamage: 1.8, color: "lime", target: "both", rarity: 40,
  },
  diamond_cannon: {
    cost: 0, growth: "diamond", upgradeBudget: 8000, range: 160, cooldown: 1.8, damage: 80, hp: 750,
    color: "#4D9BFF", target: "both", maxLevel: 5, rarity: 30,
  },
  soldier: {
    cost: 90, range: 105, cooldown: 1.7, damage: 20, hp: 220,
    color: "#A50303", target: "ground", rarity: 25,
  },
  sharpshooter1: {
    cost: 220, range: 230, cooldown: 0.85, damage: 50, hp: 110,
    color: "orange", target: "air", rarity: 30,
  },
  gunner: {
    cost: 380, range: 135, cooldown: 0.6, damage: 24, hp: 260,
    color: "#4fd1c5", target: "ground", rarity: 25,
  },
  lightning: {
    cost: 650, range: 160, cooldown: 1.1, damage: 16, hp: 300,
    color: "#88f", target: "both", chainCount: 3, chainRange: 150, chainDecay: 0.75, rarity: 15,
  },
  healer: {
    cost: 0, growth: "diamond", upgradeBudget: 6000, range: 220, cooldown: 2.2, damage: 0, hp: 500, hpPerLevel: 50,
    color: "#3cff9e", target: "tower", healPercent: 0.045, healCount: 2, maxLevel: 5, rarity: 40,
  },
  glacial_core: {
    cost: 0, growth: "diamond", upgradeBudget: 12000, maxLevel: 5, rarity: 6,
    range: 210, cooldown: 6, damage: 0, hp: 450, color: "#77dfff", target: "both", special: "freeze",
  },
  chrono_rift: {
    cost: 0, growth: "diamond", upgradeBudget: 18000, maxLevel: 5, rarity: 3,
    range: 0, cooldown: 12, damage: 0, hp: 400, color: "#c399ff", target: "both", special: "rewind",
  },
  inferno_wall: {
    cost: 6800, upgradeBudget: 13000, maxLevel: 15, rarity: 6,
    range: 0, cooldown: 9, damage: 30, hp: 550, color: "#ff8b38", target: "both", special: "wall",
  },
  pulse_relay: {
    cost: 0, growth: "diamond", upgradeBudget: 7000, maxLevel: 5, rarity: 15,
    range: 160, cooldown: 3, damage: 3, hp: 350, color: "#62dce3", target: "both",
    pulse: { count: 3, duration: 1, gap: 1, slow: .30, slowPerLevel: .05 },
  },
  barrier_relay: {
    cost: 0, growth: "diamond", upgradeBudget: 8000, maxLevel: 5, rarity: 10,
    range: 175, cooldown: 4, damage: 0, hp: 400, color: "#85abff", target: "tower",
    shield: { count: 2, duration: 2, hpFraction: .15, cap: 40, capPerLevel: 10 },
  },
  sharpshooter2: {
    cost: 1400, upgradeBudget: 7500, range: 250, cooldown: 0.72, damage: 88, hp: 300,
    color: "orange", target: "air", rarity: 10,
  },
  crusher: {
    cost: 2200, upgradeBudget: 9000, range: 170, cooldown: 1.1, damage: 180, hp: 900,
    color: "#ff6b6b", target: "ground", armorPierce: true, rarity: 12,
  },
  storm: {
    cost: 5200, upgradeBudget: 12000, range: 210, cooldown: 0.8, damage: 70, hp: 900,
    color: "#667cff", target: "both", chainCount: 4, chainRange: 200, chainDecay: 0.7, rarity: 6,
  },
  executioner: {
    cost: 7800, upgradeBudget: 12500, range: 270, cooldown: 0.8, damage: 220, hp: 900,
    color: "#ff9f43", target: "air", executeBonus: 1.0, rarity: 5,
  },
  vanguard: {
    cost: 9500, upgradeBudget: 15000, range: 165, cooldown: 0.14, damage: 22, hp: 1000,
    color: "#e84393", target: "both", rarity: 4,
  },
  pomegranate_storm: {
    cost: 0, growth: "diamond", upgradeBudget: 18000, range: 180, cooldown: 2.4, damage: 90, hp: 500,
    color: "#FF0606", target: "both", maxLevel: 10,
    chainCount: 3, chainRange: 240, chainDecay: 0.75, rarity: 3,
  },

  sentinel: {
    // Keep the starting tank modest; level 15 reaches the tested 3,879.61 HP endpoint.
    cost: 150, upgradeBudget: 6000, range: 110, cooldown: 1.1, damage: 9, hp: 650, hpGrowth: 1.1361081095703527,
    color: "#5b7fa6", target: "both", rarity: 36,
  },
  coil: {
    cost: 300, range: 130, cooldown: 1.3, damage: 13, hp: 240,
    color: "#7fd4ff", target: "both", chainCount: 2, chainRange: 110, chainDecay: 0.75, rarity: 22,
  },
  flak: {
    cost: 500, range: 175, cooldown: 0.24, damage: 16, hp: 200,
    color: "#ffcc66", target: "air", rarity: 19,
  },
  cryo: {
    cost: 750, range: 150, cooldown: 1.0, damage: 9, hp: 320,
    color: "#8fe9ff", target: "both", slowFactor: 0.4, rarity: 16,
  },
  artillery: {
    cost: 1800, upgradeBudget: 8500, range: 200, cooldown: 1.6, damage: 130, hp: 380,
    color: "#8a9a5b", target: "ground", rarity: 11,
  },
  seismic: {
    cost: 3800, upgradeBudget: 10000, range: 150, cooldown: 3.2, damage: 420, hp: 550,
    color: "#c47a3d", target: "both", rarity: 8,
  },
  breacher: {
    cost: 6800, upgradeBudget: 11000, range: 260, cooldown: 0.9, damage: 200, hp: 850,
    color: "#d94040", target: "ground", executeBonus: 1.0, rarity: 6,
  },
  prism_cannon: {
    cost: 0, growth: "diamond", upgradeBudget: 14000, range: 190, cooldown: 2.1, damage: 180, hp: 650,
    color: "#c9a6ff", target: "both", maxLevel: 6, armorPierce: true, rarity: 8,
  },
};

// ===== EVOLVE OVERRIDES =====
// key = base type, value = { rarity, ...override } สำหรับตัว _evo1
// ค่าที่ไม่ระบุ = สืบทอดจาก base ทั้งหมด (evolve ไม่ต้องพิมพ์ stat ซ้ำ)
const EVOLVE_OVERRIDES = {
  normal: { rarity: 25, maxLevel: 30 },
  rapid: { rarity: 20, maxLevel: 30 },
  diamond_cannon: { maxLevel: 10, evolutionBudget: 8000 },
  soldier: { rarity: 15, maxLevel: 30 },
  sharpshooter1: { rarity: 20, maxLevel: 30 },
  gunner: { rarity: 18, maxLevel: 30 },
  lightning: { rarity: 10, maxLevel: 30 },
  sharpshooter2: { rarity: 8, maxLevel: 30, evolutionBudget: 6000 },
};

function buildTowerTypes() {
  const result = {};
  for (const [key, cfg] of Object.entries(BASE_TOWERS)) {
    result[key] = { ...cfg };
    const evo = EVOLVE_OVERRIDES[key];
    if (evo) {
      result[`${key}_evo1`] = {
        ...cfg, ...evo,
        damage: Math.round(cfg.damage * 1.15 * 100) / 100,
        hp: Math.round(cfg.hp * 1.15 * 100) / 100,
      };
    }
  }
  return result;
}

export const TOWER_TYPES = buildTowerTypes();

export function canAttackAir(type) {
  const target = TOWER_TYPES[type]?.target;
  return target === "both" || target === "air";
}
