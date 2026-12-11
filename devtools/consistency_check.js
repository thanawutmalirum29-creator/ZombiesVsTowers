// devtools/consistency_check.js — เช็คว่าทุกป้อม/ซอมบี้ใหม่ต่อสายครบทุกจุดจริง (รันครั้งเดียวตอนจบงาน)
import { existsSync } from "node:fs";
import { TOWER_TYPES } from "../scr/data/towerTypes.js";
import { SPECIAL_TYPES, isSpecialTower } from "../scr/data/specialTowers.js";
import { TOWER_HEADS } from "../scr/data/towerWeapons.js";
import { BLUEPRINTS, blueprintDrops } from "../scr/data/blueprints.js";
import { ENEMY_BASE } from "../scr/data/waveConfig.js";
import { SKIN_DATABASE, TOWER_DRAW_REGISTRY } from "../scr/render/towerSkins/index.js";

let problems = 0;
function check(cond, msg) { if (!cond) { console.log("  ✗ " + msg); problems++; } }

console.log("1) ตรวจสูตร ภาพ และแหล่งพิมพ์เขียวทุกป้อม");
for (const type of Object.keys(TOWER_TYPES).filter(t => !t.includes("_evo"))) {
  const recipe = BLUEPRINTS[type];
  check(recipe?.sources.length && recipe.sheets > 0 && recipe.diamonds > 0, type);
  check(existsSync(new URL(`../assets/art/blueprints/${type}.webp`, import.meta.url)), type + " art");
}
for (const enemy of Object.keys(ENEMY_BASE)) {
  const drops = blueprintDrops(enemy, Number.MAX_SAFE_INTEGER);
  check(drops.length && drops.reduce((sum,d) => sum + d.percent, 0) <= 100, enemy);
}

console.log("2) ทุกป้อมต้องวาดได้และมีภาพตอนเสียหายครบทุกสกิน");
for (const type of Object.keys(TOWER_TYPES)) {
  check(typeof TOWER_DRAW_REGISTRY[type] === "function", `"${type}" ไม่มี draw function ใน TOWER_DRAW_REGISTRY`);
  for (const { id } of SKIN_DATABASE[type] ?? []) {
    if (isSpecialTower(type)) check(existsSync(new URL(`../assets/art/special-towers/${id}/${type}.webp`, import.meta.url)), type + "/" + id + " head");
    const sheet = new URL(`../assets/art/tower-condition/${id}/${type}.webp`, import.meta.url);
    check(existsSync(sheet), `ไม่มีภาพตอนเสียหายของ ${type}/${id}`);
  }
}

console.log("3) ป้อมทุกรุ่นต้องมีจุดปล่อยเอฟเฟกต์ตรงกับภาพของแต่ละสกิน");
for (const type of Object.keys(TOWER_TYPES)) {
  const head = TOWER_HEADS[type];
  for (const art of ["base", "festival", "fallback", "festivalFallback"]) {
    check(head?.[art]?.length && head[art].every(p => Number.isFinite(p.x) && Number.isFinite(p.y)), type + "/" + art);
  }
}

console.log("4) ประเภทการเคลื่อนที่ของซอมบี้ต้องตรงกับกลุ่มในสนาม");
const expectedMove = { brute_ground: "ground", air_swarm: "air", siege_ground: "ground", air_gunship: "air" };
for (const [key, expected] of Object.entries(expectedMove)) {
  check(ENEMY_BASE[key]?.type === expected, `"${key}" ต้องเป็นประเภท ${expected}`);
}

console.log("5) ทุกป้อมใหม่ต้องมี rarity ที่สมเหตุสมผล (1-100) และ มีราคาอัปเกรดด้วยเหรียญ");
const NEW_TOWERS = [...SPECIAL_TYPES,"sentinel", "coil", "flak", "cryo", "artillery", "seismic", "breacher", "prism_cannon", "pulse_relay", "barrier_relay"];
for (const type of NEW_TOWERS) {
  const cfg = TOWER_TYPES[type];
  check(cfg.rarity > 0 && cfg.rarity <= 100, `"${type}" rarity ผิดปกติ: ${cfg.rarity}`);
  check((cfg.upgradeBudget || cfg.cost) > 0, `"${type}" งบอัปเกรดผิดปกติ`);
}

console.log("6) ซอมบี้ใหม่ทุกตัวต้องมี field ครบตามแพทเทิร์นเดิม (unlockWave/baseHp/hpGrowth/baseDmg/dmgGrowth/baseSpeed/speedMax/armorBase/armorPer10/countBase/countEvery/countMax)");
const REQUIRED_FIELDS = ["unlockWave", "baseHp", "hpGrowth", "baseDmg", "dmgGrowth", "baseSpeed", "speedMax", "armorBase", "armorPer10", "countBase", "countEvery", "countMax"];
for (const key of Object.keys(expectedMove)) {
  const cfg = ENEMY_BASE[key];
  check(!!cfg, `"${key}" หายไปจาก ENEMY_BASE`);
  if (cfg) for (const f of REQUIRED_FIELDS) check(cfg[f] !== undefined, `"${key}" ขาด field "${f}"`);
}

console.log(problems === 0 ? "\n✓ ผ่านทุกข้อ ไม่มีปัญหา" : `\n✗ พบ ${problems} ปัญหา`);
process.exit(problems === 0 ? 0 : 1);
