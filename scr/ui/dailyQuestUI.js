import { playSFX } from "../systems/soundSystem.js";
import { icon, currencyAmount, rewardAmounts } from "./gameIcons.js";
// scr/ui/dailyQuestUI.js
// ROADMAP.md หัวข้อ 5 เฟซ 4 — Frontend: หน้าเควสประจำวัน
// แพทเทิร์นเดียวกับ scr/ui/achievementUI.js (.overlay/.panel + list ธรรมดา, เปิดจากปุ่มในหน้าโปรไฟล์,
// โหลดสถานะตอนเปิดหน้าแบบ GET ครั้งเดียว ไม่ได้ refresh ทุกเฟรมเหมือน onboarding/mechanicTip เพราะเป็น
// หน้าที่ผู้เล่นต้องกดเข้ามาดูเอง ไม่ใช่สิ่งที่ต้องบังคับให้เห็นทันที) progress/completed/claimed ทั้งหมดมา
// จาก server ตรงๆ (GET /daily/quests เฟซ 3) ฝั่งนี้ไม่คำนวณ/เดาอะไรเพิ่มเอง แค่แสดงผลกับยิง claim
import { dialogHeader } from "./dialogs.js";
import { api } from "../systems/api.js";
import { applyFullGameData, saveGame } from "../systems/saveSystem.js";
import { showToast } from "./toast.js";
import { mountBannerPlacement } from "./bannerAdsUI.js";

let cachedList = [];
let claimingId = null; // กันกดเคลมซ้ำระหว่างรอ response เดิมยังไม่กลับ (แพทเทิร์นเดียวกับ achievementUI.js)

// ไอคอนต่อ "ประเภทเป้าหมาย" ของเควส (kill/wave/gacha/money/boss — ดู scr/data/dailyQuests.js) ไม่ผูกกับ
// ไอคอนที่ใช้ในระบบอื่น (เช่น wavePreviewUI.js ใช้ไอคอนบอก "ชนิดศัตรู") เพราะเป็นคนละความหมายกัน
const TYPE_ICON = {
  kill: "skull",
  wave: "rank",
  craft: "turret",
  money: "coin",
  boss: "heavy",
};

export function createDailyQuestPage() {
  if (document.getElementById("dailyQuestPage")) return;

  const overlay = document.createElement("div");
  overlay.id = "dailyQuestPage";
  overlay.className = "overlay";
  overlay.innerHTML = `
    <div class="panel daily-quest-panel menu-panel">
      ${dialogHeader("ภารกิจประจำวัน", "closeDailyQuestBtn")}
      <p class="daily-quest-sub">ทำภารกิจเพื่อรับรางวัล ภารกิจเปลี่ยนทุกวัน</p>
      <div class="daily-quest-list" id="dailyQuestList">
        <div class="daily-quest-empty">กำลังโหลด...</div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeDailyQuestPage();
  });
  document.getElementById("closeDailyQuestBtn").addEventListener("click", closeDailyQuestPage);
}

export async function openDailyQuestPage() {
  createDailyQuestPage();
  document.getElementById("dailyQuestPage").style.display = "block";

  const listEl = document.getElementById("dailyQuestList");
  listEl.innerHTML = `<div class="daily-quest-empty">กำลังโหลด...</div>`;

  try {
    const result = await api.getDailyQuests();
    cachedList = result.quests || [];
    renderDailyQuestList();
    void mountBannerPlacement(document.querySelector("#dailyQuestPage .panel"), "banner_quests");
  } catch (err) {
    console.error("[dailyQuest] โหลดรายการไม่สำเร็จ:", err.message);
    listEl.innerHTML = `<div class="daily-quest-empty">โหลดไม่สำเร็จ ลองเปิดใหม่อีกครั้ง</div>`;
  }
}

export function closeDailyQuestPage() {
  const el = document.getElementById("dailyQuestPage");
  if (el) el.style.display = "none";
}

function renderDailyQuestList() {
  const listEl = document.getElementById("dailyQuestList");
  if (!listEl) return;

  if (cachedList.length === 0) {
    listEl.innerHTML = `<div class="daily-quest-empty">วันนี้ไม่มีเควสให้แสดง</div>`;
    return;
  }

  // เรียง: สำเร็จแล้วรอเคลม -> ยังไม่สำเร็จ -> เคลมแล้ว (อันที่ต้องทำอะไรต่อ ให้เห็นก่อน แพทเทิร์นเดียวกับ
  // achievementUI.js)
  const sorted = [...cachedList].sort((a, b) => {
    const rank = (q) => (q.completed && !q.claimed ? 0 : !q.completed ? 1 : 2);
    return rank(a) - rank(b);
  });

  listEl.innerHTML = sorted.map((q) => {
    const stateClass = q.claimed ? "claimed" : q.completed ? "ready" : "progress";
    const symbol = TYPE_ICON[q.type] || "book";
    // target มาจาก server เสมอ (ไม่มีทางเป็น 0) แต่กัน NaN/แบ่งศูนย์ไว้เผื่อข้อมูลเพี้ยนสุดๆ
    const pct = q.target > 0 ? Math.min(100, Math.round((q.progress / q.target) * 100)) : 0;
    const btnHtml = q.claimed
      ? `<button class="daily-quest-claim-btn is-claimed" disabled>รับแล้ว</button>`
      : q.completed
        ? `<button class="daily-quest-claim-btn" data-id="${q.id}">รับรางวัล</button>`
        : `<button class="daily-quest-claim-btn is-locked" disabled>ยังไม่สำเร็จ</button>`;

    return `
      <div class="daily-quest-card daily-quest-card--${stateClass}">
        <div class="daily-quest-card-icon">${icon(symbol)}</div>
        <div class="daily-quest-card-info">
          <div class="daily-quest-card-name">${q.name}</div>
          <div class="daily-quest-card-desc">${q.desc}</div>
          <div class="daily-quest-progress-bar">
            <div class="daily-quest-progress-fill" style="width:${pct}%"></div>
          </div>
          <div class="daily-quest-card-progress-text">${q.type === "money"
            ? `${currencyAmount("money", Math.min(q.progress, q.target))} / ${currencyAmount("money", q.target)}`
            : `${Math.min(q.progress, q.target)} / ${q.target}`}</div>
          <div class="daily-quest-card-reward">${rewardAmounts(q.reward.money, q.reward.diamonds)}</div>
        </div>
        ${btnHtml}
      </div>
    `;
  }).join("");

  listEl.querySelectorAll(".daily-quest-claim-btn:not(.is-locked):not(.is-claimed)").forEach((btn) => {
    btn.addEventListener("click", () => claimDailyQuest(btn.dataset.id));
  });
}

async function claimDailyQuest(id) {
  if (claimingId) return; // กำลังเคลมอันอื่นอยู่ รอให้จบก่อน
  claimingId = id;

  try {
    const result = await api.claimDailyQuest(id);
    applyFullGameData(result.state);
    saveGame();

    playSFX("loot");
    const def = cachedList.find((q) => q.id === id);
    showToast(`รับรางวัลเควส "${def?.name || id}"`, "#3ddc84", { money: result.rewardMoney, diamonds: result.rewardDiamonds });

    // อัปเดตสถานะในลิสต์ที่ cache ไว้ตรงๆ ไม่ต้องยิง GET /daily/quests ซ้ำทั้งชุด (แพทเทิร์นเดียวกับ
    // achievementUI.js)
    cachedList = cachedList.map((q) => (q.id === id ? { ...q, claimed: true } : q));
    renderDailyQuestList();
  } catch (err) {
    console.error("[dailyQuest] เคลมไม่สำเร็จ:", err.message);
    showToast(err.message || "รับรางวัลไม่สำเร็จ", "#ff3b45");
  } finally {
    claimingId = null;
  }
}
