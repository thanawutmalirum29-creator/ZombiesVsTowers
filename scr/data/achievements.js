// scr/data/achievements.js
// ROADMAP.md หัวข้อ 2 เฟซ 1 — นิยามความสำเร็จ (Achievements)
// แพทเทิร์นเดียวกับ scr/data/towerTypes.js: ออบเจกต์ constant ล้วนๆ นิยามข้อมูลเกม ไม่มี logic
// เซิร์ฟเวอร์/ฐานข้อมูลใดๆ ปนอยู่ (backend/routes/achievement.js เป็นคนใช้ไฟล์นี้ประเมินเงื่อนไขจริง)
//
// เงื่อนไขอ้างอิงจาก field ที่มีอยู่แล้วใน players table เท่านั้น (ดู backend/db/schema.sql) — field
// ชื่อตรงกับคอลัมน์ DB เป๊ะๆ (total_zombies_killed, total_money_earned, best_wave, level) เพื่อให้
// evaluateAchievement() อ่านค่าจาก player row ได้ตรงๆ ไม่ต้องมี mapping ชื่อแยก
//
// หมายเหตุออกแบบ: ทุก field ด้านบน "เพิ่มขึ้นอย่างเดียว" ไม่มีระบบไหนหักคืน (kill/best_wave/level/
// total_money_earned ในโค้ดปัจจุบันไม่มีจุดไหนลดค่าลงเลย) แปลว่าเงื่อนไข "ปลดล็อกแล้วหรือยัง" เช็คสดจาก
// สถานะปัจจุบันได้ตรงๆ ทุกครั้ง ไม่จำเป็นต้องเก็บ flag "unlocked" แยกไว้ใน DB (ต่างจากที่ร่างไว้ใน
// ROADMAP.md เล็กน้อย) สิ่งเดียวที่ต้องจำจริงๆ คือ "กดรับรางวัลไปหรือยัง" กันเคลมซ้ำ (เก็บใน
// players.achievements แค่ id ที่เคลมแล้วพอ ดู backend/routes/achievement.js)
// ECON-B / S2: the entire optional achievement catalog grants at most 20 gems.
// Existing claimed rewards and wallet balances remain untouched by this change.
export const ACHIEVEMENTS = [
  // ----- ฆ่าซอมบี้สะสม -----
  { id: "kill_100", field: "total_zombies_killed", threshold: 100,
    name: "นักล่าซอมบี้ฝึกหัด", desc: "ฆ่าซอมบี้สะสม 100 ตัว", reward: { money: 200, diamonds: 0 } },
  { id: "kill_1000", field: "total_zombies_killed", threshold: 1000,
    name: "นักล่าซอมบี้", desc: "ฆ่าซอมบี้สะสม 1,000 ตัว", reward: { money: 800, diamonds: 0 } },
  { id: "kill_10000", field: "total_zombies_killed", threshold: 10000,
    name: "ผู้กวาดล้างฝูงซอมบี้", desc: "ฆ่าซอมบี้สะสม 10,000 ตัว", reward: { money: 3000, diamonds: 0 } },
  { id: "kill_100000", field: "total_zombies_killed", threshold: 100000,
    name: "ตำนานนักล่า", desc: "ฆ่าซอมบี้สะสม 100,000 ตัว", reward: { money: 15000, diamonds: 0 } },

  // ----- เวฟสูงสุดที่เคยไปถึง -----
  { id: "wave_10", field: "best_wave", threshold: 10,
    name: "ผ่านด่านแรก", desc: "ไปถึงเวฟ 10", reward: { money: 150, diamonds: 1 } },
  { id: "wave_30", field: "best_wave", threshold: 30,
    name: "แนวหน้าที่มั่นคง", desc: "ไปถึงเวฟ 30", reward: { money: 500, diamonds: 2 } },
  { id: "wave_60", field: "best_wave", threshold: 60,
    name: "กำแพงเหล็ก", desc: "ไปถึงเวฟ 60", reward: { money: 1500, diamonds: 3 } },
  { id: "wave_100", field: "best_wave", threshold: 100,
    name: "ผู้พิทักษ์ร้อยเวฟ", desc: "ไปถึงเวฟ 100", reward: { money: 5000, diamonds: 6 } },
  { id: "wave_150", field: "best_wave", threshold: 150,
    name: "ผู้ท้าทายกำแพง", desc: "ไปถึงเวฟ 150", reward: { money: 12000, diamonds: 8 } },

  // ----- เงินสะสมที่เคยหาได้ทั้งหมด (total_money_earned ไม่ลดตามการใช้จ่าย) -----
  { id: "money_10000", field: "total_money_earned", threshold: 10000,
    name: "นักสะสมเงิน", desc: "หาเงินสะสมได้ 10,000", reward: { money: 300, diamonds: 0 } },
  { id: "money_100000", field: "total_money_earned", threshold: 100000,
    name: "เศรษฐีสนามรบ", desc: "หาเงินสะสมได้ 100,000", reward: { money: 2000, diamonds: 0 } },
  { id: "money_1000000", field: "total_money_earned", threshold: 1000000,
    name: "มหาเศรษฐี", desc: "หาเงินสะสมได้ 1,000,000", reward: { money: 8000, diamonds: 0 } },

  // ----- เลเวลผู้เล่น -----
  { id: "level_10", field: "level", threshold: 10,
    name: "มือใหม่หัดยิง", desc: "เลเวล 10", reward: { money: 200, diamonds: 0 } },
  { id: "level_25", field: "level", threshold: 25,
    name: "ผู้บัญชาการมือฉมัง", desc: "เลเวล 25", reward: { money: 1000, diamonds: 0 } },
  { id: "level_50", field: "level", threshold: 50,
    name: "จอมทัพผู้เกรียงไกร", desc: "เลเวล 50", reward: { money: 4000, diamonds: 0 } },
];

// ประเมินจาก player row ตรงๆ (row.<field> ต้องเป็นคอลัมน์ DB จริง — ดูหมายเหตุด้านบน)
// ใช้ Number() เพราะบางคอลัมน์เป็น BIGINT ซึ่ง pg driver คืนเป็น string
export function evaluateAchievement(row, def) {
  const value = Number(row[def.field]) || 0;
  return value >= def.threshold;
}
