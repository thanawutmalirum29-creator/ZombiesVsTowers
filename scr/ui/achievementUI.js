import { icon, rewardAmounts } from "./gameIcons.js";
// scr/ui/achievementUI.js
// ROADMAP.md หัวข้อ 2 เฟซ 2 — หน้าดูความสำเร็จ (เข้าถึงจากปุ่มในหน้าโปรไฟล์)
// แพทเทิร์นเดียวกับ scr/ui/profileUI.js (.overlay/.panel) เพราะเป็นแค่ลิสต์ธรรมดา ไม่ต้องมีแท็บ/แคนวาส
// เหมือน scr/ui/zombieSkinUI.js
import { dialogHeader } from "./dialogs.js";
import { api } from "../systems/api.js";
import { applyFullGameData, saveGame } from "../systems/saveSystem.js";
import { showToast } from "./toast.js";

let cachedList = [];
let claimingId = null; // กันกดเคลมซ้ำระหว่างรอ response เดิมยังไม่กลับ

export function createAchievementPage() {
  if (document.getElementById("achievementPage")) return;

  const overlay = document.createElement("div");
  overlay.id = "achievementPage";
  overlay.className = "overlay";
  overlay.innerHTML = `
    <div class="panel achievement-panel menu-panel">
      ${dialogHeader("ความสำเร็จ", "closeAchievementBtn")}
      <div class="achievement-list" id="achievementList">
        <div class="achievement-empty">กำลังโหลด...</div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeAchievementPage();
  });
  document.getElementById("closeAchievementBtn").addEventListener("click", closeAchievementPage);
}

export async function openAchievementPage() {
  createAchievementPage();
  document.getElementById("achievementPage").style.display = "block";

  const listEl = document.getElementById("achievementList");
  listEl.innerHTML = `<div class="achievement-empty">กำลังโหลด...</div>`;

  try {
    const result = await api.getAchievements();
    cachedList = result.achievements || [];
    renderAchievementList();
  } catch (err) {
    console.error("[achievement] โหลดรายการไม่สำเร็จ:", err.message);
    listEl.innerHTML = `<div class="achievement-empty">โหลดไม่สำเร็จ ลองเปิดใหม่อีกครั้ง</div>`;
  }
}

export function closeAchievementPage() {
  const el = document.getElementById("achievementPage");
  if (el) el.style.display = "none";
}

function renderAchievementList() {
  const listEl = document.getElementById("achievementList");
  if (!listEl) return;

  if (cachedList.length === 0) {
    listEl.innerHTML = `<div class="achievement-empty">ยังไม่มีความสำเร็จให้แสดง</div>`;
    return;
  }

  // เรียง: ยังไม่ปลด -> ปลดแล้วรอเคลม -> เคลมแล้ว (อันที่ต้องทำอะไรต่อ ให้เห็นก่อน)
  const sorted = [...cachedList].sort((a, b) => {
    const rank = (a) => (a.unlocked && !a.claimed ? 0 : !a.unlocked ? 1 : 2);
    return rank(a) - rank(b);
  });

  listEl.innerHTML = sorted.map((ach) => {
    const stateClass = ach.claimed ? "claimed" : ach.unlocked ? "ready" : "locked";
    const symbol = ach.claimed ? "check" : ach.unlocked ? "gift" : "lock";
    const btnHtml = ach.claimed
      ? `<button class="achievement-claim-btn is-claimed" disabled>รับแล้ว</button>`
      : ach.unlocked
        ? `<button class="achievement-claim-btn" data-id="${ach.id}">รับรางวัล</button>`
        : `<button class="achievement-claim-btn is-locked" disabled>ยังไม่ปลดล็อก</button>`;

    return `
      <div class="achievement-card achievement-card--${stateClass}">
        <div class="achievement-card-icon">${icon(symbol)}</div>
        <div class="achievement-card-info">
          <div class="achievement-card-name">${ach.name}</div>
          <div class="achievement-card-desc">${ach.desc}</div>
          <div class="achievement-card-reward">${rewardAmounts(ach.reward.money, ach.reward.diamonds)}</div>
        </div>
        ${btnHtml}
      </div>
    `;
  }).join("");

  listEl.querySelectorAll(".achievement-claim-btn:not(.is-locked):not(.is-claimed)").forEach((btn) => {
    btn.addEventListener("click", () => claimAchievement(btn.dataset.id));
  });
}

async function claimAchievement(id) {
  if (claimingId) return; // กำลังเคลมอันอื่นอยู่ รอให้จบก่อน
  claimingId = id;

  try {
    const result = await api.claimAchievement(id);
    applyFullGameData(result.state);
    saveGame();

    const def = cachedList.find((a) => a.id === id);
    showToast(`รับรางวัล "${def?.name || id}"`, "#3ddc84", { money: result.rewardMoney, diamonds: result.rewardDiamonds });

    // อัปเดตสถานะในลิสต์ที่ cache ไว้ตรงๆ ไม่ต้องยิง GET /achievements ซ้ำทั้งชุด
    cachedList = cachedList.map((a) => (a.id === id ? { ...a, claimed: true } : a));
    renderAchievementList();
  } catch (err) {
    console.error("[achievement] เคลมไม่สำเร็จ:", err.message);
    showToast(err.message || "รับรางวัลไม่สำเร็จ", "#ff3b45");
  } finally {
    claimingId = null;
  }
}
