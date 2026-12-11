// scr/data/dailyRewards.js
// ROADMAP.md หัวข้อ 5 เฟซ 1 — รางวัลล็อกอินรายวัน (Daily Login Rewards)
//
// แพทเทิร์นเดียวกับ scr/data/achievements.js: ออบเจกต์ constant ล้วนๆ นิยามข้อมูลเกม ไม่มี logic
// เซิร์ฟเวอร์/ฐานข้อมูลใดๆ ปนอยู่ในไฟล์นี้ — backend/routes/daily.js เป็นคนใช้ไฟล์นี้คำนวณรางวัลจริง
// ฝั่ง frontend (เฟซ 2 ของหัวข้อนี้ ยังไม่ทำ) จะ import ไฟล์เดียวกันนี้ไปวาดปฏิทิน 7 วัน กันตัวเลขที่โชว์
// กับตัวเลขที่จ่ายจริงเพี้ยนไปจากกัน (แพทเทิร์นเดียวกับที่ achievements.js ใช้ร่วมกันทั้ง backend/frontend)
//
// players.login_streak นับต่อเนื่องได้ไม่จำกัด (ไม่รีเซ็ตกลับเป็น 1 ตอนครบ 7 วัน) แต่รางวัลจริงวนซ้ำเป็น
// รอบ 7 วันเสมอ — ใช้ getDailyReward(streak) แปลง streak เป็นรางวัลของวันนั้นในรอบ (วันที่ 7/14/21/...
// ได้รางวัลก้อนใหญ่สุดเท่ากันทุกรอบ)
//
// ตัวเลขอิงสเกลเดียวกับ ACHIEVEMENTS ในช่วงต้นเกม (เริ่มต้นมีเงิน 100, kill_100 ให้ 200 เงิน) ให้รางวัล
// วันแรกๆ รู้สึกมีความหมายแต่ไม่ทำให้ achievement/ตัวเกมหลักดูด้อยค่าไป และให้วันที่ 7 เป็นก้อนใหญ่จูงใจให้
// เล่นครบสัปดาห์
export const DAILY_LOGIN_REWARDS = [
  { day: 1, money: 50, diamonds: 1 },
  { day: 2, money: 80, diamonds: 1 },
  { day: 3, money: 120, diamonds: 1 },
  { day: 4, money: 160, diamonds: 1 },
  { day: 5, money: 220, diamonds: 1 },
  { day: 6, money: 300, diamonds: 1 },
  { day: 7, money: 500, diamonds: 1 },
];

// streak คือจำนวนวันติดต่อกันสะสม (นับจาก 1 ขึ้นไปไม่จำกัด) แปลงเป็น "วันที่เท่าไหร่ในรอบ 7 วัน" ตรงนี้
export function getCycleDay(streak) {
  return ((streak - 1) % DAILY_LOGIN_REWARDS.length) + 1;
}

export function getDailyReward(streak) {
  return DAILY_LOGIN_REWARDS[getCycleDay(streak) - 1];
}
