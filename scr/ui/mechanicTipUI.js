// scr/ui/mechanicTipUI.js
// ROADMAP.md หัวข้อ 4 เฟซ 2 — สอนกลไกสำคัญ (อากาศ/เกราะ) ตอนเจอครั้งแรก
//
// ผูกกับ scr/data/waveConfig.js ตรง unlockWave ของ `air_melee` (12) กับ `armored_ground` (18) ตรงตามที่
// ตรวจ state.wave >= unlockWave เพื่อให้เซฟเก่าที่ผ่านจุดปลดล็อกแล้ว
// ยังได้รับบทเรียนที่ไม่เคยเห็น โดยไม่ต้องย้อนกลับไปเวฟเดิม
//
// Tips also appear during untimed preparation. The dialog manager pauses combat
// while a tip or any other modal is open.
//
import { icon } from "./gameIcons.js";
import { state } from "../core/state.js";
import { ENEMY_BASE, ARMOR_SCOUT_WAVE } from "../data/waveConfig.js";

const TIPS = [
  {
    id: "air",
    flagKey: "tvz_mechanic_tip_air",
    unlockWave: ENEMY_BASE.air_melee.unlockWave,
    icon: "air",
    title: "ศัตรูอากาศมาแล้ว!",
    desc: "ซอมบี้ปีกบินข้ามป้อมภาคพื้นได้ ถ้าป้อมทั้งหมดที่มีเล็งได้แค่พื้นดิน มันจะบินทะลุเข้ามาเรื่อยๆ โดยไม่โดนยิงเลย ต้องมีป้อมที่เล็งเป้าอากาศได้อย่างน้อย 1 ตัว",
  },
  {
    id: "armor",
    flagKey: "tvz_mechanic_tip_armor",
    unlockWave: ARMOR_SCOUT_WAVE,
    icon: "shield",
    title: "ซอมบี้เกราะมาแล้ว!",
    desc: "เกราะลดดาเมจที่โดนต่อนัดโดยตรง ป้อมทั่วไปยิงโดนตัวแต่ดาเมจหายไปเยอะ ต้องมีป้อมดาเมจต่อนัดสูงอย่างทหาร หรือป้อมเจาะเกราะ ไม่งั้นยิงเท่าไหร่ก็เอาไม่ลง",
  },
];

let queue = []; // ถ้าเปิดเซฟเก่าที่ถึงสองเงื่อนไขพร้อมกัน ให้แสดงบทเรียนทีละอัน
let showing = false;

function hasSeenTip(flagKey) {
  return localStorage.getItem(flagKey) === "1";
}

function markTipSeen(flagKey) {
  localStorage.setItem(flagKey, "1");
}

// เตรียมไว้ให้ปุ่ม "ดูบทเรียนอีกครั้ง" ในหน้าตั้งค่า (เฟซ 3 ของหัวข้อ 4 ยังไม่ทำ) เรียกได้ทันทีโดยไม่ต้องแก้ไฟล์นี้เพิ่ม
export function resetMechanicTipFlags() {
  TIPS.forEach((tip) => localStorage.removeItem(tip.flagKey));
}

function createOverlay() {
  if (document.getElementById("mechanicTipOverlay")) return;

  const overlay = document.createElement("div");
  overlay.id = "mechanicTipOverlay";
  overlay.className = "overlay";
  overlay.innerHTML = `
    <div class="panel mechanic-tip-panel">
      <div class="mechanic-tip-icon" id="mechanicTipIcon"></div>
      <h2 id="mechanicTipTitle"></h2>
      <p class="mechanic-tip-desc" id="mechanicTipDesc"></p>
      <div class="button-group">
        <button class="btn-primary" id="mechanicTipCloseBtn">เข้าใจแล้ว</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeMechanicTip();
  });
  document.getElementById("mechanicTipCloseBtn").addEventListener("click", closeMechanicTip);
}

function renderTip(tip) {
  document.getElementById("mechanicTipIcon").innerHTML = icon(tip.icon);
  document.getElementById("mechanicTipTitle").textContent = tip.title;
  document.getElementById("mechanicTipDesc").textContent = tip.desc;
}

function openNextInQueue() {
  if (showing || queue.length === 0) return;
  const tip = queue.shift();
  showing = true;
  createOverlay();
  renderTip(tip);
  document.getElementById("mechanicTipOverlay").style.display = "block";
  // ถือว่า "เห็นแล้ว" ทันทีที่โชว์ ไม่ต้องรอกดปิดก่อน — กันเคสปิดแท็บ/รีเฟรชระหว่างอ่านแล้วโผล่ซ้ำรอบหน้า
  markTipSeen(tip.flagKey);
}

function closeMechanicTip() {
  const el = document.getElementById("mechanicTipOverlay");
  if (el) el.style.display = "none";
  showing = false;
  openNextInQueue(); // มีคิวค้างอยู่ (เจอสองเงื่อนไขพร้อมกัน) ก็เปิดอันถัดไปต่อทันที
}

// เรียกทุกเฟรมจาก scr/core/gameLoop.js (แพทเทิร์นเดียวกับ refreshOnboarding() ในหัวข้อเดียวกัน เฟซ 1) —
// เงื่อนไขเช็คเบามาก (เทียบเลข 2 ค่ากับ localStorage) ไม่กระทบ performance แม้เรียกทุกเฟรม
export function refreshMechanicTips() {
  // The automatic briefing already shows enemy traits and the field's advice.
  // Defer first-time modal lessons until manual play so an unattended run keeps
  // progressing. Do not mark an unseen lesson as acknowledged.
  if (state.autoPlay) return;
  for (const tip of TIPS) {
    if (state.wave >= tip.unlockWave && !hasSeenTip(tip.flagKey) && !queue.includes(tip)) {
      queue.push(tip);
    }
  }
  openNextInQueue();
}
