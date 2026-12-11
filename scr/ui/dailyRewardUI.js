import { playSFX } from "../systems/soundSystem.js";
import { icon, rewardAmounts } from "./gameIcons.js";
// scr/ui/dailyRewardUI.js
// ROADMAP.md หัวข้อ 5 เฟซ 2 — Frontend: popup รางวัลรายวัน
// แพทเทิร์นเดียวกับ scr/ui/achievementUI.js (.overlay/.panel + list/grid ธรรมดา ไม่มีแท็บ/แคนวาส)
//
// เงื่อนไขโชว์: playerData.lastLoginDate (มาจาก /api/state ผ่าน toClientState() เฟซ 1 ของหัวข้อนี้) ไม่ตรงกับ
// วันที่วันนี้แบบ UTC — ใช้ `new Date().toISOString().slice(0,10)` ฝั่ง client เพื่อเทียบ "วันนี้" เพราะ
// toISOString() คืนค่าเป็น UTC เสมอไม่ว่าเครื่องผู้เล่นจะตั้ง timezone เป็นอะไร ไม่ต้องยิง request แยกไปถาม
// server ก่อนว่าจะโชว์ popup ไหม (เช็คจาก state ที่โหลดมาแล้วตรงๆ) ส่วนการตัดสิน "ได้รางวัลจริงหรือเปล่า/
// เท่าไหร่" ยังอยู่ที่ server เสมอตอนกด "รับรางวัล" (POST /daily/claim-login เฟซ 1 ตรวจซ้ำทุกอย่างอีกรอบ
// ไม่เชื่อ client) กล่องนี้แค่โชว์ "พรีวิว" ว่าน่าจะได้วันที่เท่าไหร่/เท่าไหร่ ไม่ใช่ตัวเลขที่ยืนยันแล้ว
import { dialogHeader } from "./dialogs.js";
import { api } from "../systems/api.js";
import { applyFullGameData, saveGame } from "../systems/saveSystem.js";
import { playerData } from "../systems/playerData.js";
import { DAILY_LOGIN_REWARDS, getCycleDay } from "../data/dailyRewards.js";
import { showToast } from "./toast.js";
import { mountAdPlacement } from "../services/adRuntime.js";
import { online, isOnlineMode } from "../services/onlineTransport.js";

let claiming = false;

function todayUtcStr() {
  return new Date(isOnlineMode() ? online.serverNow() : Date.now()).toISOString().slice(0, 10);
}

// คำนวณ "diff เป็นวัน" แบบเดียวกับ backend/routes/daily.js (Date.UTC ล้วนๆ ไม่พึ่ง timezone เครื่อง) —
// ใช้แค่ทำพรีวิวฝั่งนี้ ไม่ใช่ตัวตัดสินรางวัลจริง (server ตัดสินซ้ำเองตอนกดรับ)
function daysBetween(fromStr, toStr) {
  const toUtcMs = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((toUtcMs(toStr) - toUtcMs(fromStr)) / 86400000);
}

// เดารางวัล/วันในรอบที่จะได้ถ้ากด "รับรางวัล" ตอนนี้ — ตรรกะเดียวกับฝั่ง server เป๊ะ (ดูหมายเหตุใน
// backend/routes/daily.js) ใช้แสดงผลล่วงหน้าเท่านั้น
function previewClaim() {
  const today = todayUtcStr();
  const lastLoginDate = playerData.lastLoginDate || null;
  const alreadyClaimedToday = lastLoginDate === today;
  const isConsecutive = !!lastLoginDate && !alreadyClaimedToday && daysBetween(lastLoginDate, today) === 1;
  const currentStreak = playerData.loginStreak || 0;
  const previewStreak = alreadyClaimedToday ? currentStreak : (isConsecutive ? currentStreak + 1 : 1);
  const previewCycleDay = getCycleDay(previewStreak);
  // จำนวนวันในรอบปัจจุบันที่ "เคยรับไปแล้วจริง" ก่อนหน้าวันนี้ (ใช้ไฮไลต์ช่องที่ผ่านมาแล้วในปฏิทิน)
  const daysCompletedInCycle = alreadyClaimedToday ? previewCycleDay : (isConsecutive ? previewCycleDay - 1 : 0);
  return { alreadyClaimedToday, previewCycleDay, daysCompletedInCycle, previewStreak };
}

export function shouldShowDailyRewardPopup() {
  return (playerData.lastLoginDate || null) !== todayUtcStr();
}

export function createDailyRewardPage() {
  if (document.getElementById("dailyRewardOverlay")) return;

  const overlay = document.createElement("div");
  overlay.id = "dailyRewardOverlay";
  overlay.className = "overlay";
  overlay.innerHTML = `
    <div class="panel daily-reward-panel menu-panel">
      ${dialogHeader("เสบียงรายวัน", "dailyRewardCloseBtn")}
      <p class="daily-reward-sub">เข้าเล่นต่อเนื่องรับรางวัลเพิ่มขึ้นทุกวัน ครบ 7 วันรับรางวัลก้อนใหญ่!</p>
      <div class="daily-reward-grid" id="dailyRewardGrid"></div>
      <div class="daily-reward-streak" id="dailyRewardStreakText"></div>
      <div class="button-group">
        <button class="btn-primary" id="dailyRewardClaimBtn">รับรางวัล</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeDailyRewardPage();
  });
  document.getElementById("dailyRewardCloseBtn").addEventListener("click", closeDailyRewardPage);
  document.getElementById("dailyRewardClaimBtn").addEventListener("click", claimDailyLogin);
}

function renderDailyRewardPanel() {
  const gridEl = document.getElementById("dailyRewardGrid");
  const streakEl = document.getElementById("dailyRewardStreakText");
  const claimBtn = document.getElementById("dailyRewardClaimBtn");
  if (!gridEl || !streakEl || !claimBtn) return;

  const { alreadyClaimedToday, previewCycleDay, daysCompletedInCycle, previewStreak } = previewClaim();

  gridEl.innerHTML = DAILY_LOGIN_REWARDS.map((r) => {
    let cellState = "upcoming";
    if (r.day <= daysCompletedInCycle) cellState = "done";
    else if (r.day === previewCycleDay) cellState = alreadyClaimedToday ? "done" : "today";

    const symbol = r.day === DAILY_LOGIN_REWARDS.length ? "trophy" : cellState === "done" ? "check" : "gift";
    const amount = rewardAmounts(r.money, r.diamonds);

    return `
      <div class="daily-reward-cell daily-reward-cell--${cellState}">
        <div class="daily-reward-cell-day">วัน ${r.day}</div>
        <div class="daily-reward-cell-icon">${icon(symbol)}</div>
        <div class="daily-reward-cell-amount">${amount}</div>
      </div>
    `;
  }).join("");

  streakEl.textContent = alreadyClaimedToday
    ? `เข้าเล่นต่อเนื่อง ${previewStreak} วัน — รับรางวัลวันนี้ไปแล้ว กลับมาใหม่พรุ่งนี้นะ`
    : `กำลังจะต่อ streak เป็นวันที่ ${previewStreak} (วันที่ ${previewCycleDay} ของรอบ)`;

  claimBtn.disabled = alreadyClaimedToday || claiming;
  claimBtn.innerHTML = alreadyClaimedToday ? icon("check") + " รับแล้ววันนี้" : claiming ? "กำลังรับ..." : "รับรางวัล";
  if (alreadyClaimedToday) mountAdPlacement(claimBtn.parentElement, "daily_reward_bonus");
  else claimBtn.parentElement.querySelector('[data-ad-placement="daily_reward_bonus"]')?.remove();
}

export function openDailyRewardPage() {
  createDailyRewardPage();
  document.getElementById("dailyRewardOverlay").style.display = "block";
  renderDailyRewardPanel();
}

export function closeDailyRewardPage() {
  const el = document.getElementById("dailyRewardOverlay");
  if (el) el.style.display = "none";
}

// เรียกครั้งเดียวตอนเข้าเกมสำเร็จ (scr/main.js หลัง applyFullGameData ของ login) ไม่ใช่ทุกเฟรมเหมือน
// onboarding/mechanicTip เพราะเงื่อนไข "วันนี้รับหรือยัง" เปลี่ยนแค่วันละครั้ง ไม่จำเป็นต้องเช็คถี่
export function maybeShowDailyRewardPopup() {
  if (shouldShowDailyRewardPopup()) openDailyRewardPage();
}

async function claimDailyLogin() {
  if (claiming) return; // กันกดรัวๆ ระหว่างรอ response เดิม (server ก็กันซ้ำด้วย withPlayerLock อยู่แล้ว
  claiming = true;      // แต่กันฝั่ง UI ไว้ด้วยกันยิง request ซ้ำเปล่าๆ)
  renderDailyRewardPanel();

  try {
    const result = await api.claimDailyLogin();
    applyFullGameData(result.state); // อัปเดต playerData.loginStreak/lastLoginDate ให้ตรงกับ server จริง
    saveGame();

    playSFX("loot");
    showToast(`รับเสบียงล็อกอินวันที่ ${result.loginStreak}`, "#3ddc84", { money: result.rewardMoney, diamonds: result.rewardDiamonds });

    renderDailyRewardPanel();
  } catch (err) {
    console.error("[dailyReward] รับรางวัลไม่สำเร็จ:", err.message);
    showToast(err.message || "รับรางวัลไม่สำเร็จ", "#ff3b45");
  } finally {
    claiming = false;
    renderDailyRewardPanel();
  }
}
