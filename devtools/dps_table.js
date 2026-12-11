// devtools/dps_table.js — ตาราง DPS ตอนป้อมเลเวลสูงสุด (คำนวณตรงจากสูตรจริง ไม่ผ่านซิมูเลชัน เพราะ
// ต้องการตัวเลขแม่นยำไม่มี noise จากการยิงจริง/ระยะเดินทางกระสุน) ใช้ Tower class จริง + applyTowerUpgrade
// ที่คัดลอกมาให้ตรงเป๊ะกับ scr/systems/towerSystem.js เพื่อเทียบตำแหน่งป้อมใหม่ 8 ตัวกับของเดิม 22 ตัว
import { Tower } from "../scr/entities/Tower.js";
import { TOWER_TYPES } from "../scr/data/towerTypes.js";
import { investmentAtLevel } from "../scr/data/towerUpgrades.js";
import { maxOutTower } from "./balance_sim.js";

const NEW_TOWERS = new Set(["sentinel", "coil", "flak", "cryo", "artillery", "seismic", "breacher", "prism_cannon"]);

function analyze(type) {
  const cfg = TOWER_TYPES[type];
  const t = new Tower(0, 0, type);
  maxOutTower(t);

  if (t.isHealer) {
    return { type, isHealer: true, level: t.level, healPercent: t.healPercent, healCount: t.healCount, cooldown: t.cooldownMax, hp: Math.round(t.maxHp) };
  }

  // Bullet.js ธรรมดา: มี crit bonus (สูตรจริงในไฟล์นั้น) / LightningBullet (chain): ไม่มีการสุ่ม crit เลย
  // (ดู scr/entities/Bullet.js LightningBullet.applyChain — ไม่มี critChance/critDamage ใช้เลยจริงๆ)
  const critBonus = 1 + t.critChance * (t.critDamage - 1);
  const singleDps = cfg.chainCount ? (t.damage / t.cooldownMax) : (t.damage / t.cooldownMax) * critBonus;

  let chainDps = null;
  if (cfg.chainCount) {
    let totalDmg = 0, hop = t.damage;
    for (let i = 0; i <= cfg.chainCount; i++) { totalDmg += hop; hop *= cfg.chainDecay; }
    chainDps = totalDmg / t.cooldownMax;
  }

  return {
    type, isHealer: false, level: t.level, budget: investmentAtLevel(type, t.level),
    target: cfg.target, damage: Math.round(t.damage * 10) / 10, cooldown: Math.round(t.cooldownMax * 1000) / 1000,
    hp: Math.round(t.maxHp), range: Math.round(t.aimRange),
    singleDps: Math.round(singleDps * 10) / 10, chainDps: chainDps ? Math.round(chainDps * 10) / 10 : null,
    executeBonus: cfg.executeBonus || 0, armorPierce: !!cfg.armorPierce, slowFactor: cfg.slowFactor || 0,
  };
}

const rows = Object.keys(TOWER_TYPES).map(analyze);

console.log("=".repeat(100));
console.log("ตาราง DPS ป้อมเลเวลสูงสุด (เรียงตาม single-target DPS) — * = ป้อมใหม่ ROADMAP หัวข้อ 7");
console.log("=".repeat(100));

const attackers = rows.filter(r => !r.isHealer).sort((a, b) => a.singleDps - b.singleDps);
for (const r of attackers) {
  const mark = NEW_TOWERS.has(r.type) ? "*" : " ";
  const priceStr = `${r.budget}g`;
  const chainStr = r.chainDps ? ` chainDPS=${r.chainDps}` : "";
  const extra = [
    r.executeBonus ? `execute+${Math.round(r.executeBonus * 100)}%` : "",
    r.armorPierce ? "armorPierce" : "",
    r.slowFactor ? `slow->${r.slowFactor}x` : "",
  ].filter(Boolean).join(" ");
  console.log(
    `${mark} ${r.type.padEnd(20)} upgrades=${priceStr.padEnd(8)} target=${r.target.padEnd(6)} ` +
    `dmg=${String(r.damage).padEnd(8)} cd=${String(r.cooldown).padEnd(7)} range=${String(r.range).padEnd(5)} ` +
    `hp=${String(r.hp).padEnd(6)} singleDPS=${String(r.singleDps).padEnd(8)}${chainStr} ${extra}`
  );
}

console.log("-".repeat(100));
const healers = rows.filter(r => r.isHealer);
for (const r of healers) {
  console.log(`  ${r.type.padEnd(20)} [healer] healPercent=${r.healPercent} healCount=${r.healCount} cooldown=${Math.round(r.cooldown * 100) / 100} hp=${r.hp}`);
}
console.log("=".repeat(100));
