import { ENEMY_BASE, SCOUT_WAVES } from "./waveConfig.js";

export const BLUEPRINT_TIERS = ["พื้นฐาน", "ไม่ธรรมดา", "หายาก", "มหากาพย์", "ตำนาน", "พิเศษ"];

// Each source is [enemy, first eligible wave, absolute percent per kill].
// Boss sources begin on an actual encounter. The unused probability means no print.
function plan(tier, sheets, diamonds, reason, ...entries) {
  const sources = entries.map(([enemy, from, percent]) => ({ enemy, from, percent }));
  return { tier, sheets, diamonds, reason, sources, firstWave: Math.min(...sources.map(s => s.from)) };
}
export const BLUEPRINTS = {
  normal: plan(0, 12, 1, "ป้อมราคาต่ำสำหรับเติมช่องและสะสมร่างอีโว", ["ground_melee", 1, 38]),
  rapid: plan(0, 10, 2, "ยิงถี่และยิงอากาศได้ แต่เสียเปรียบเกราะ", ["ground_melee", 2, 19], ["swarm_fast", 5, 31], ["air_swarm", 50, 12]),
  soldier: plan(1, 7, 2, "ดาเมจต่อนัดสูงพอรับมือเกราะช่วงต้น", ["ground_melee", 4, 16], ["armored_ground", 8, 33]),
  coil: plan(1, 7, 3, "สายฟ้าชิ่งข้ามเป้าช่วยรับมือฝูงได้ตั้งแต่ต้น", ["swarm_fast", 5, 19], ["ground_lightning", 70, 19]),
  sentinel: plan(1, 7, 3, "รับความเสียหายได้ทั้งสองแนวและ HP โตตามเลเวล", ["armored_ground", 8, 21], ["boss_ground", 10, 22]),
  sharpshooter1: plan(1, 6, 3, "เล็งอากาศระยะไกลได้ดี แต่ช่วยยิงภาคพื้นไม่ได้", ["air_melee", 12, 32], ["air_ranged", 45, 21]),
  gunner: plan(1, 8, 3, "ยิงภาคพื้นต่อเนื่องได้ดีเมื่อมีแนวหน้าค้ำ", ["swarm_fast", 12, 14], ["ground_ranged", 30, 28]),
  flak: plan(2, 6, 4, "ยิงอากาศเร็วมาก แต่แต่ละนัดถูกเกราะหักได้", ["air_melee", 14, 15], ["air_swarm", 50, 23]),
  healer: plan(2, 5, 5, "รักษาสองป้อมและช่วยฟื้นป้อมที่ล้ม มีเสบียงช่วยช่วงต้น", ["brute_ground", 25, 25], ["armored_ground", 18, 9]),
  lightning: plan(2, 6, 5, "สายฟ้าชิ่งกวาดหลายเป้าและหักเกราะเพียงครึ่ง", ["swarm_fast", 18, 9], ["ground_lightning", 70, 31]),
  diamond_cannon: plan(3, 4, 8, "ยิงหนักทั้งพื้นและอากาศ ตัวถึก และใช้อีโวเพียงสองตัว", ["boss_ground", 10, 29], ["armored_ground", 22, 9], ["siege_ground", 65, 12]),
  cryo: plan(2, 5, 5, "ยืดเวลายิงให้ทั้งทีมด้วยการชะลอเป้าหมาย", ["brute_ground", 25, 14], ["air_swarm", 50, 12]),
  artillery: plan(2, 6, 6, "ดาเมจต่อนัดสูงและยิงตอบโต้หน่วยระยะไกลได้", ["ground_ranged", 30, 19], ["siege_ground", 65, 24]),
  crusher: plan(3, 4, 8, "ยิงทะลุเกราะเต็มและรับแรงปะทะภาคพื้นได้", ["armored_ground", 30, 8], ["brute_ground", 32, 11], ["siege_ground", 65, 14]),
  sharpshooter2: plan(3, 5, 7, "คุมฟ้าระยะไกลด้วยดาเมจต่อนัดสูงและพัฒนาเป็นอีโวได้", ["air_melee", 32, 8], ["air_ranged", 45, 19]),
  pulse_relay: plan(3, 4, 7, "ชะลอหลายเป้าเป็นจังหวะ ให้เวลาแก่แนวป้องกัน", ["swarm_fast", 35, 4], ["air_swarm", 50, 8], ["ground_lightning", 70, 12]),
  barrier_relay: plan(3, 4, 8, "โล่สองเป้าช่วยรักษาแนวยิงขณะโดนโจมตี", ["brute_ground", 38, 10], ["boss_ground", 40, 17]),
  storm: plan(4, 3, 10, "ชิ่งหลายเป้าระยะไกลและยิงได้ทั้งสองแนว", ["boss_air", 30, 24], ["ground_lightning", 70, 7], ["air_lightning", 90, 16]),
  seismic: plan(3, 4, 9, "สร้างดาเมจต่อนัดสูงมาก แลกกับคูลดาวน์นาน", ["brute_ground", 45, 7], ["siege_ground", 65, 13]),
  executioner: plan(4, 3, 12, "ปิดงานบอสเวหาจากระยะไกล แต่ยิงได้เฉพาะอากาศ", ["air_ranged", 50, 7], ["boss_air", 50, 21]),
  vanguard: plan(4, 3, 12, "ยิงถี่ทั้งพื้นและฟ้า มี HP สูงแต่แพ้เกราะหนา", ["boss_ground", 60, 14], ["air_swarm", 60, 3]),
  breacher: plan(4, 3, 11, "ปิดงานบอสภาคพื้นจากแนวหลัง", ["siege_ground", 65, 8], ["boss_ground", 80, 15]),
  prism_cannon: plan(5, 2, 15, "ยิงทะลุเกราะทั้งพื้นและฟ้าจากแนวหลัง", ["boss_air", 70, 17], ["air_gunship", 95, 7], ["siege_ground", 120, 3]),
  glacial_core: plan(4, 3, 10, "หยุดศัตรูหลายตัวแล้วชะลอหลังละลาย", ["brute_ground", 55, 8], ["air_swarm", 55, 7]),
  inferno_wall: plan(4, 3, 10, "กำแพงไฟกลางสนามและเผาไหม้ต่อเนื่อง", ["siege_ground", 65, 10], ["ground_lightning", 70, 6]),
  chrono_rift: plan(5, 2, 15, "สุ่มย้อนตำแหน่งศัตรูโดยไม่คืน HP", ["air_lightning", 90, 8], ["air_gunship", 95, 5]),
  pomegranate_storm: plan(5, 2, 18, "สายฟ้าระยะชิ่งไกลและเพดานสิบเลเวล คุ้มเมื่อศัตรูหนาแน่น", ["boss_air", 90, 14], ["air_lightning", 90, 5], ["air_gunship", 150, 3]),
};

const byEnemy = Object.fromEntries(Object.keys(ENEMY_BASE).map(key => [key, []]));
for (const [type, recipe] of Object.entries(BLUEPRINTS)) {
  for (const source of recipe.sources) byEnemy[source.enemy].push({ type, ...source });
}

export function blueprintDrops(enemy, wave) {
  return (byEnemy[enemy] || []).filter(source => wave >= source.from);
}

export function rollBlueprint(drops, random = Math.random) {
  let ticket = random() * 100;
  for (const drop of drops) {
    if (ticket < drop.percent) return drop.type;
    ticket -= drop.percent;
  }
  return null;
}

export function sourceSchedule({ enemy, from }) {
  if (enemy === "boss_air") return `ด่าน ${from} จากนั้นทุก 20 ด่าน`;
  if (enemy === "boss_ground") return from < 30 ? `ด่าน ${from}, 20, 40 จากนั้นทุก 20 ด่าน` : `ด่าน ${from} จากนั้นทุก 20 ด่าน`;
  const regular = ENEMY_BASE[enemy].unlockWave;
  const scouts = Object.entries(SCOUT_WAVES).filter(([wave, scout]) => scout.key === enemy && +wave >= from && +wave < regular);
  return [...scouts.map(([wave]) => `ด่าน ${wave}`), `ด่าน ${Math.max(from, regular)} ขึ้นไป`].join(" · ");
}

export const blueprintArt = type => new URL(`../../assets/art/blueprints/${type}.webp`, import.meta.url).href;
