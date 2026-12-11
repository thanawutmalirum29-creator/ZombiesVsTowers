// scr/systems/achievementSystem.js
// ROADMAP.md หัวข้อ 2 เฟซ 2 — แจ้งเตือนตอนความสำเร็จใหม่ปลดล็อก
//
// ใช้ ACHIEVEMENTS/evaluateAchievement ไฟล์เดียวกับที่ backend ใช้จริง (scr/data/achievements.js)
// เพื่อไม่ให้เกณฑ์ปลดล็อกฝั่งแสดงผล (toast) เพี้ยนไปจากฝั่งที่ตัดสินรางวัลจริง (backend/routes/achievement.js)
// — ฝั่ง client เอาไว้ "เดา" ว่าควรเด้ง toast ไหมเท่านั้น รางวัลจริงยังต้องกด "รับ" ในหน้าความสำเร็จ
// แล้วให้ server ตรวจซ้ำเสมอ (ดู scr/ui/achievementUI.js)
import { state } from "../core/state.js";
import { playerData } from "./playerData.js";
import { ACHIEVEMENTS, evaluateAchievement } from "../data/achievements.js";
import { showToast } from "../ui/toast.js";

import { isOnlineMode, currentOnlinePlayer } from "../services/onlineTransport.js";
const notificationKey = () => isOnlineMode() ? "tvz_online_ach_notified:" + currentOnlinePlayer()?.id : "tvz_ach_notified";
let activeNotificationKey = notificationKey();

// เก็บ id ที่เคยเด้ง toast แจ้งแล้ว (กันเด้งซ้ำทุกครั้งที่ applyFullGameData ทำงาน — ทำงานบ่อยมาก)
// เก็บใน localStorage แยกจาก tvz_fullsave เพราะเป็นแค่ "เคยเห็นหรือยัง" ของเครื่องนี้ ไม่ใช่ข้อมูลเกมจริง
// (ข้อมูลจริงว่าเคลมรางวัลไปหรือยังอยู่ที่ server เท่านั้น ดู backend/routes/achievement.js)
//
// เคสสำคัญ: ผู้เล่นเก่าที่ปลดล็อกความสำเร็จไปมากแล้วก่อนฟีเจอร์นี้จะมี (เช่นเวฟ 80 อยู่แล้ว) ถ้าเช็คแบบ
// เทียบกับ set ว่างเปล่าตรงๆ จะเด้ง toast รัวๆ พร้อมกันหลายสิบอันตอนเข้าเกมครั้งแรกหลังอัปเดต ดูรกและ
// เข้าใจผิดว่าเพิ่งปลดจริงๆ ตอนนี้ — ครั้งแรกที่ไม่เคยมี key นี้ใน localStorage เลย (isFirstRun) ให้ตั้ง
// baseline เงียบๆ (ถือว่าที่ปลดไปแล้วคือ "เคยเห็นแล้ว") แล้วค่อยเด้ง toast ให้เฉพาะที่ปลดใหม่จริงๆ นับจากนี้
function loadNotifiedState() {
  const raw = localStorage.getItem(activeNotificationKey);
  if (raw === null) return { set: new Set(), isFirstRun: true };
  try {
    return { set: new Set(JSON.parse(raw)), isFirstRun: false };
  } catch {
    return { set: new Set(), isFirstRun: false };
  }
}

const initial = loadNotifiedState();
let notified = initial.set;
let baselinePending = initial.isFirstRun;

function saveNotifiedSet() {
  localStorage.setItem(activeNotificationKey, JSON.stringify([...notified]));
}

// แปลง state/playerData ฝั่ง client ให้มีชื่อ field ตรงกับคอลัมน์ DB ที่ evaluateAchievement() ใช้อ่าน
// (เฟซ 1 backend เขียน evaluateAchievement(row, def) ให้อ่านจาก row[def.field] ตรงๆ — ฝั่งนี้เลยต้อง
// ประกอบอ็อบเจ็กต์หน้าตาแบบเดียวกันจาก state ที่มีอยู่แล้ว ไม่ต้องคำนวณอะไรเพิ่ม)
function clientStatsRow() {
  return {
    total_zombies_killed: state.totalZombiesKilled,
    best_wave: playerData.bestWave,
    total_money_earned: playerData.totalMoneyEarned,
    level: playerData.level,
  };
}

// เรียกทุกครั้งที่ state สดจาก server มาถึง client (ดู scr/systems/saveSystem.js -> applyFullGameData)
// เช็คว่ามีความสำเร็จไหนปลดล็อกใหม่ (เทียบกับ notified set เดิม) แล้วเด้ง toast — ไม่แจกรางวัลเอง
export function checkNewlyUnlockedAchievements() {
  if (activeNotificationKey !== notificationKey()) {
    activeNotificationKey = notificationKey();
    const initial = loadNotifiedState();
    notified = initial.set;
    baselinePending = initial.isFirstRun;
  }
  const row = clientStatsRow();

  // ครั้งแรกสุดที่เคยรันฟีเจอร์นี้บนเครื่องนี้: บันทึกของที่ปลดอยู่แล้วเป็น baseline เงียบๆ ก่อน
  // (ไม่เด้ง toast ย้อนหลัง) แล้วค่อยเช็คแบบปกตินับจากนี้เป็นต้นไป
  if (baselinePending) {
    baselinePending = false;
    for (const def of ACHIEVEMENTS) {
      if (evaluateAchievement(row, def)) notified.add(def.id);
    }
    saveNotifiedSet();
    return;
  }

  let changed = false;
  for (const def of ACHIEVEMENTS) {
    if (notified.has(def.id)) continue;
    if (!evaluateAchievement(row, def)) continue;

    notified.add(def.id);
    changed = true;
    showToast(`ปลดล็อกความสำเร็จ · ${def.name}`, "#ffb238", null, "trophy");
  }

  if (changed) saveNotifiedSet();
}
