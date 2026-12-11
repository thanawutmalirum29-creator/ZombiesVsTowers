// devtools/topic7_validation.js
// ชุดทดสอบบาลานซ์ฉบับสรุปสำหรับ ROADMAP.md หัวข้อ 7 (ป้อม+ซอมบี้ใหม่) — เก็บไว้ให้รันซ้ำได้ในอนาคตถ้าจะ
// ปรับตัวเลขต่อ (ดู devtools/balance_sim.js สำหรับกลไก headless simulation, devtools/dps_table.js
// สำหรับตาราง DPS วิเคราะห์ตรงจากสูตร) รัน: node devtools/topic7_validation.js
//
// ผลจริงตอนเขียน (บันทึกไว้เทียบตอนแก้ตัวเลขในอนาคต — ดูสรุปเต็มใน GAME_DESIGN.md หัวข้อ v4):
//   TEST 1 (siege_ground เกราะหนา+ยิงไกล 160 หน่วย): soldier/crusher (ระยะสั้น) แพ้ไม่เคลียร์ใน 60s
//     (soldier เหลือซอมบี้ 2/4 ป้อมตาย 15 ครั้ง) ส่วน artillery เคลียร์ใน 8.6s — ยืนยันช่องว่างระยะที่ตั้งใจ
//   TEST 2 (brute_ground ฟื้นเลือด 2%/วิ): ต้อง engagement ยาวพอ (ป้อมน้อย/เป้าอึดมาก) ผลต่างของรูปแบบ
//     ดาเมจถึงจะเห็นชัด — ป้อมยิงถี่ดาเมจ/นัดต่ำอย่าง gunner อาจ "ตามฟื้นไม่ทันตลอดกาล" ในเคสสุดโต่ง ขณะที่
//     seismic/vanguard/crusher เอาชนะได้เร็วกว่าเพราะดาเมจ/นัดสูงกว่าอัตราฟื้นเยอะ ในเทสแบบ 10 ป้อมเต็ม
//     ทีมรุมตัวเดียว ความต่างจะจางลงเพราะกำลังยิงล้นเกินกว่า regen จะมีผลอะไรอยู่แล้ว (ปกติของ overwhelming force)
//   TEST 3 (air_gunship เกราะหนา+ยิงไกล ฝั่งฟ้า): flak (ดาเมจ/นัดต่ำ) เกือบเอาไม่อยู่ (53.1s เกือบเต็มเวลา
//     ป้อมตาย 13) vs prism_cannon/executioner/sharpshooter2 (ดาเมจ/นัดสูง) เคลียร์ใน 7-12s — ยืนยันเกราะ
//     ลงโทษป้อมดาเมจ/นัดต่ำแรงกว่าตามที่ตั้งใจ
//   TEST 4 (sentinel): ใช้แทน rapid ได้ตั้งแต่ ~เวฟ 20+ (ป้อมตายน้อยกว่าเพราะ HP สูงกว่ามาก) แต่ถ้าเอาไปแทน
//     ช่อง DPS สูงในทีมที่แข็งอยู่แล้ว (เช่นแทน vanguard) กลับช้าลง/ป้อมตายมากขึ้น เพราะดาเมจรวมหายเกินกว่า
//     ความอึดจะชดเชยทัน — เป็นตัวเลือกต้น-กลางเกม ไม่ใช่ของเสริมทีม endgame (แก้คอมเมนต์ใน towerTypes.js
//     ให้ตรงกับผลจริงแล้ว ไม่ใช่สมมติฐานเดิมตอนออกแบบ)
//   TEST 5 (dominance check): ไม่มีป้อมใหม่ตัวไหน (ในสกุลเงินเดียวกัน) แรงกว่า vanguard/pomegranate_storm
//     ใน wave ผสมทั่วไป — ลำดับที่ได้: pomegranate_storm > prism_cannon(เพชร) > vanguard > seismic > อื่นๆ
//     ไม่มีป้อมใหม่แซงหน้าป้อมเดิมที่แพงกว่า/หายากกว่าตัวเอง

import { runSimulation } from "./balance_sim.js";

function fmt(result) {
  if (result.cleared) return `เคลียร์ ${result.clearTime.toFixed(1)}s (ป้อมตาย ${result.towerDeaths})`;
  if (result.status === "all_down") return `ป้อมแตกหมดที่ ${result.elapsed.toFixed(1)}s (ป้อมตาย ${result.towerDeaths})`;
  return `ยังไม่จบที่ขอบเขตทดลอง ${result.elapsed}s เหลือ ${result.remaining}/${result.total} (ไม่ถือว่าแพ้)`;
}

function section(title) {
  console.log("\n" + "=".repeat(90));
  console.log(title);
  console.log("=".repeat(90));
}

// ===== TEST 1: siege_ground vs artillery =====
section("TEST 1: siege_ground (เกราะ6+1/10, ยืนยิงไกล 160) — artillery ควรผ่านได้ ป้อมระยะสั้นไม่ควรผ่าน");
for (const type of ["artillery", "soldier", "crusher", "diamond_cannon", "vanguard"]) {
  const r = runSimulation(new Array(10).fill(type), 65, { only: [{ key: "siege_ground", count: 4, attackMode: "ranged" }] });
  console.log(`  10x ${type.padEnd(16)} -> ${fmt(r)}`);
}

// ===== TEST 2: brute_ground regen (engagement ยาวพอให้เห็นผล) =====
section("TEST 2: brute_ground (ฟื้น 2%/วิ) เดี่ยว 1 ตัว wave 90, ป้อมแค่ 2 ตัว (บังคับ engagement ยาว)");
for (const type of ["seismic", "vanguard", "crusher", "gunner"]) {
  const r = runSimulation(new Array(2).fill(type), 90, { only: [{ key: "brute_ground", count: 1, attackMode: "melee" }], maxTime: 200 });
  console.log(`  2x ${type.padEnd(16)} -> ${fmt(r)}`);
}

// ===== TEST 3: air_gunship vs prism_cannon/executioner/sharpshooter2 vs flak =====
section("TEST 3: air_gunship (เกราะ7+1/10 บิน) — ดาเมจ/นัดสูงควรผ่านง่าย ดาเมจ/นัดต่ำ(flak) ควรแย่ชัดเจน");
for (const type of ["prism_cannon", "executioner", "sharpshooter2", "flak", "vanguard"]) {
  const r = runSimulation(new Array(10).fill(type), 98, { only: [{ key: "air_gunship", count: 4, attackMode: "ranged" }] });
  console.log(`  10x ${type.padEnd(16)} -> ${fmt(r)}`);
}

// ===== TEST 4: sentinel — ใช้แทน rapid ต้นเกมได้ vs ใช้แทน vanguard endgame ไม่ได้ =====
section("TEST 4a: sentinel แทน rapid ได้ไหมตอนกลางเกม (wave 22, target:both ทั้งคู่)");
for (const [label, towers] of [
  ["10x rapid", new Array(10).fill("rapid")],
  ["10x sentinel", new Array(10).fill("sentinel")],
]) {
  const r = runSimulation(towers, 22);
  console.log(`  ${label.padEnd(16)} -> ${fmt(r)}`);
}

section("TEST 4b: สลับช่อง vanguard บางส่วนเป็น sentinel endgame (wave 85) — คาดว่าจะแย่ลง ไม่ใช่ดีขึ้น");
for (const [label, towers] of [
  ["10x vanguard", new Array(10).fill("vanguard")],
  ["9x vanguard+1x sentinel", [...new Array(9).fill("vanguard"), "sentinel"]],
  ["8x vanguard+2x sentinel", [...new Array(8).fill("vanguard"), "sentinel", "sentinel"]],
]) {
  const r = runSimulation(towers, 85);
  console.log(`  ${label.padEnd(28)} -> ${fmt(r)}`);
}

// ===== TEST 5: dominance check — ไม่มีป้อมใหม่ตัวไหนควรแซง vanguard/pomegranate_storm ใน wave ผสมทั่วไป =====
section("TEST 5: dominance check — wave ผสมทั่วไป 60/120 (generateWave เต็มรูปแบบ)");
const NEW_TOWERS = ["sentinel", "coil", "flak", "cryo", "artillery", "seismic", "breacher", "prism_cannon"];
for (const wave of [60, 120]) {
  console.log(`  -- wave ${wave} --`);
  for (const type of [...NEW_TOWERS, "vanguard", "pomegranate_storm"]) {
    const r = runSimulation(new Array(10).fill(type), wave);
    console.log(`    10x ${type.padEnd(18)} -> ${fmt(r)}`);
  }
}
