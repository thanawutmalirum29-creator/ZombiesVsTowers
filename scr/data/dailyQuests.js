// scr/data/dailyQuests.js
// ROADMAP.md หัวข้อ 5 เฟซ 3 — นิยามเควสประจำวัน (Daily Quests)
// แพทเทิร์นเดียวกับ scr/data/achievements.js / scr/data/dailyRewards.js: data ล้วนๆ ไม่มี logic
// เซิร์ฟเวอร์/ฐานข้อมูลปนอยู่ (backend/routes/daily.js เป็นคนใช้ไฟล์นี้ประเมิน/คำนวณจริง — ดูที่นั่น
// สำหรับจุดที่อัปเดต progress จริงใน backend/routes/wave.js กับ backend/routes/gacha.js)
//
// ต่างจาก achievements ตรงที่เควสพวกนี้ "รีเซ็ตทุกวัน" ไม่ใช่สะสมตลอดไป — progress เก็บแยกไว้ใน
// players.daily_quest_progress (คนละคอลัมน์กับ total_zombies_killed ฯลฯ ที่สะสมถาวร) กับ
// players.daily_quest_date บอกว่า progress ก้อนนี้เป็นของวันไหน (คนละคอลัมน์กับ last_login_date ของ
// รางวัลล็อกอินในเฟซ 1 โดยตั้งใจ เพราะสองระบบนี้จังหวะรีเซ็ตไม่จำเป็นต้องตรงกัน — ผู้เล่นอาจรับรางวัลล็อกอิน
// แล้วแต่ยังไม่แตะเควสเลยทั้งวัน หรือกลับกัน)
//
// ผู้เล่นแต่ละคนเห็นเควส DAILY_QUEST_COUNT อันต่อวัน สุ่มมาจาก DAILY_QUEST_POOL แบบ "deterministic" ด้วย
// seed จาก playerId+วันที่ (mulberry32 PRNG ธรรมดา ไม่ใช่ crypto-secure แค่ต้องการกระจายผลลัพธ์พอสมควร) —
// ตั้งใจไม่เก็บ "วันนี้เลือกเควสไหนบ้าง" แยกไว้ใน DB เพิ่มอีกคอลัมน์ เพราะคำนวณซ้ำจาก playerId+dateStr
// เดียวกันได้ผลลัพธ์ (ลำดับ id) เดิมเป๊ะทุกครั้งอยู่แล้ว ไม่ว่าจะเรียกจาก GET /daily/quests หรือตอน sync
// progress ใน wave.js/gacha.js กี่รอบก็ตาม (แพทเทิร์นเดียวกับที่ ROADMAP.md เลือกใช้ pure function แทนการ
// เก็บ state ซ้ำซ้อน เหมือน evaluateAchievement()/generateWave() ในหัวข้ออื่น)

export const DAILY_QUEST_COUNT = 3;

export const DAILY_QUEST_POOL = [
  { id: "kill_30", type: "kill", target: 30,
    name: "นักล่าประจำวัน", desc: "ฆ่าซอมบี้ 30 ตัว (วันนี้)", reward: { money: 100, diamonds: 0 } },
  { id: "kill_80", type: "kill", target: 80,
    name: "นักล่าตัวยง", desc: "ฆ่าซอมบี้ 80 ตัว (วันนี้)", reward: { money: 250, diamonds: 0 } },
  { id: "wave_3", type: "wave", target: 3,
    name: "นักบุกเบิก", desc: "ผ่านเวฟให้ได้ 3 เวฟ (วันนี้)", reward: { money: 150, diamonds: 0 } },
  { id: "wave_8", type: "wave", target: 8,
    name: "สายลุยไม่หยุด", desc: "ผ่านเวฟให้ได้ 8 เวฟ (วันนี้)", reward: { money: 400, diamonds: 0 } },
  { id: "craft_1", type: "craft", target: 1,
    name: "ช่างประจำฐาน", desc: "สร้างป้อม 1 ตัว (วันนี้)", reward: { money: 100, diamonds: 0 } },
  { id: "craft_3", type: "craft", target: 3,
    name: "หัวหน้าช่าง", desc: "สร้างป้อม 3 ตัว (วันนี้)", reward: { money: 300, diamonds: 0 } },
  { id: "money_500", type: "money", target: 500,
    name: "นักสะสมประจำวัน", desc: "หาเงินให้ได้ 500 (วันนี้)", reward: { money: 150, diamonds: 0 } },
  { id: "money_2000", type: "money", target: 2000,
    name: "เศรษฐีขาลุย", desc: "หาเงินให้ได้ 2,000 (วันนี้)", reward: { money: 500, diamonds: 0 } },
  { id: "boss_1", type: "boss", target: 1,
    name: "ผู้ล่าบอส", desc: "ฆ่าบอส 1 ตัว (วันนี้)", reward: { money: 300, diamonds: 0 } },
];

// mulberry32: PRNG แบบง่าย เดตเทอร์มินิสติกจาก seed ตัวเลขเดียว — ห้ามใช้ Math.random() ตรงนี้เพราะ
// ต้องการผลลัพธ์ "เดิมเป๊ะ" ทุกครั้งที่เรียกด้วย input (seed) เดียวกัน ต่างจาก generateWave() ที่ตั้งใจไม่มี
// Math.random() เลยด้วยเหตุผลเดียวกัน (ดูหมายเหตุในหัวข้อ 1 เฟซ 1)
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// hash string -> uint32 seed (djb2 ธรรมดา พอสำหรับกระจาย seed แต่ละ playerId+วันที่ ไม่ต้องการความ
// ปลอดภัยเชิง crypto ใดๆ แค่ต้องการให้แต่ละคน/แต่ละวันสุ่มได้ชุดต่างกันสมเหตุสมผล)
function hashSeed(str) {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) | 0;
  }
  return hash >>> 0;
}

// เลือกเควสของวันนี้สำหรับผู้เล่นคนนี้ — playerId+dateStr เดียวกัน ได้ผลลัพธ์ (ลำดับ id) เดิมเป๊ะเสมอ
// ปลอดภัยเรียกซ้ำได้จากทั้ง GET /daily/quests, POST /daily/quests/claim, และตอน sync progress ใน
// wave.js/gacha.js โดยไม่ต้อง cache หรือเก็บผลไว้ที่ไหนเพิ่มเลยสักที่
export function selectDailyQuests(playerId, dateStr, count = DAILY_QUEST_COUNT) {
  const rand = mulberry32(hashSeed(`${playerId}:${dateStr}`));
  const pool = [...DAILY_QUEST_POOL];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  // The first daily objective carries the extra diamond, whichever three were drawn.
  return pool.slice(0, count).map((quest, i) => i === 0
    ? { ...quest, reward: { ...quest.reward, diamonds: 1 } }
    : quest);
}

// โครง progress เปล่าของวันใหม่ — แยก "counts" (ตัวเลขสะสมของวันนี้ต่อ type) กับ "claimed" (id ที่กดรับ
// รางวัลไปแล้ว) เก็บคู่กันในคอลัมน์ players.daily_quest_progress เดียว (ตามที่ ROADMAP.md ระบุว่าเพิ่มแค่
// คอลัมน์เดียวนี้ ไม่ได้แยกคอลัมน์ claimed ต่างหากเหมือนที่หัวข้อ 2 เก็บ achievements)
export function emptyQuestProgress() {
  return { counts: {}, claimed: [] };
}

// ปลดล็อกเควสนี้แล้วหรือยัง เทียบ progress สะสมของวันนี้ (progress.counts[def.type]) กับ target ของเควส
// นั้น — เควสหลายอันแชร์ type เดียวกันได้ (เช่น kill_30/kill_80 ทั้งคู่ดูจาก counts.kill) ตั้งใจให้เป็นแบบนี้
// เพราะ "ฆ่าซอมบี้" ครั้งเดียวควรนับเข้าทุกเควสสายฆ่าซอมบี้ที่สุ่มมาพร้อมกันในวันนั้น ไม่ต้องแยกนับซ้ำ
export function evaluateDailyQuest(progress, def) {
  const value = Number(progress?.counts?.[def.type]) || 0;
  return value >= def.target;
}
