import { currencyAmount, icon } from "./gameIcons.js";
import { getPlayerRank, getPlayerRankCatalog } from "../data/playerRanks.js";
import { dialogHeader } from "./dialogs.js";
// scr/ui/profileUI.js
import { resetWave, refreshPlanningPreview } from "../systems/waveController.js";
import { state } from "../core/state.js";
import { playerData, savePlayerData } from "../systems/playerData.js";
import { openMapThemePage } from "./mapThemeUI.js";
import { openZombieSkinPage } from "./zombieSkinUI.js";
import { openAchievementPage } from "./achievementUI.js";
import { openLeaderboardPage } from "./leaderboardUI.js";
import { openDailyQuestPage } from "./dailyQuestUI.js";
import { api } from "../systems/api.js";
import { showToast } from "./toast.js";
import { applyFullGameData, saveGame } from "../systems/saveSystem.js";

let profileOpener;

function formatTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return [h, m, s].map(value => String(value).padStart(2, "0")).join(":");
}

function profileLink(id, icon, title, detail = "") {
  return `<button class="profile-link" id="${id}" title="${title}">
    <i class="ico i-${icon}" aria-hidden="true"></i>
    <span>${title}${detail ? `<small>${detail}</small>` : ""}</span>
    <i class="ico i-arrow" aria-hidden="true"></i>
  </button>`;
}

export function createProfilePage() {
  if (document.getElementById("profilePage")) return;

  const page = document.createElement("main");
  page.id = "profilePage";
  page.hidden = true;
  page.setAttribute("aria-labelledby", "profileTitle");
  page.innerHTML = `
    <div class="profile-content">
      <header class="profile-heading">
        <h1 id="profileTitle" tabindex="-1">โปรไฟล์</h1>
        <button class="back-button" id="closeProfileBtn"><i class="ico i-back"></i><span>กลับฐาน</span></button>
      </header>
      <section class="profile-identity" aria-labelledby="profileNameDisplay">
        <button type="button" id="openRankInsigniaBtn" class="profile-rank-button" aria-label="ดูยศทั้งหมด" aria-haspopup="dialog" aria-controls="playerRankPage"></button>
        <div class="profile-player">
          <div class="profile-name-row">
            <h2 id="profileNameDisplay"></h2>
            <button id="editNameBtn">แก้ไขชื่อ</button>
          </div>
        </div>
      </section>
      <section aria-labelledby="profileStatsTitle">
        <h2 class="profile-section-title" id="profileStatsTitle">บันทึกการรบ</h2>
        <dl class="profile-stats">
          <div><dt title="ด่านสูงสุด"><i class="ico i-trophy" aria-hidden="true"></i><span>ด่านสูงสุด</span></dt><dd id="profileBestWave"></dd></div>
          <div><dt title="ซอมบี้ที่กำจัด"><i class="ico i-skull" aria-hidden="true"></i><span>ซอมบี้ที่กำจัด</span></dt><dd id="profileKill"></dd></div>
          <div><dt title="เวลาเล่น"><i class="ico i-timer" aria-hidden="true"></i><span>เวลาเล่น</span></dt><dd id="profilePlayTime"></dd></div>
          <div><dt title="เหรียญที่ได้รับทั้งหมด"><i class="ico i-coin" aria-hidden="true"></i><span>เหรียญที่ได้รับทั้งหมด</span></dt><dd class="credit" id="profileTotalMoney"></dd></div>
        </dl>
      </section>
      <div class="profile-groups">
        <section aria-labelledby="profileCollectionTitle">
          <h2 class="profile-section-title" id="profileCollectionTitle">ของสะสมและรางวัล</h2>
          <div class="profile-links profile-collection">
            ${profileLink("openMapThemeBtn", "pin", "ธีมแผนที่")}
            ${profileLink("openZombieSkinBtn", "skull", "สกินซอมบี้")}
            ${profileLink("openAchievementBtn", "trophy", "ความสำเร็จ")}
            ${profileLink("openDailyQuestBtn", "gift", "ภารกิจประจำวัน")}
          </div>
        </section>
        <section aria-labelledby="profileRanksTitle">
          <h2 class="profile-section-title" id="profileRanksTitle">อันดับและความก้าวหน้า</h2>
          <div class="profile-links">
            ${profileLink("openLeaderboardBtn", "rank", "กระดานผู้นำ")}
            ${profileLink("openPrestigeBtn", "shield", "เกิดใหม่ (Prestige)", 'ระดับ <b id="profilePrestige"></b>')}
          </div>
        </section>
      </div>
    </div>`;
  document.getElementById("appShell").append(page);

  const battleDialog = document.createElement("div");
  battleDialog.id = "battleProfileDialog";
  battleDialog.className = "overlay";
  battleDialog.setAttribute("aria-label", "โปรไฟล์");
  document.body.append(battleDialog);

  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && document.body.dataset.view === "profile" && !state.modalOpen) {
      event.preventDefault();
      closeProfilePage();
    }
  });
  // Only a horizontal swipe from the edge returns to base.
  let edgeTouch;
  page.addEventListener("touchstart", event => {
    const touch = event.touches[0];
    edgeTouch = event.touches.length === 1 && touch.clientX <= 32 ? touch : null;
  }, { passive: true });
  page.addEventListener("touchcancel", () => { edgeTouch = null; });
  page.addEventListener("touchend", event => {
    const start = edgeTouch;
    edgeTouch = null;
    if (!start || document.body.dataset.view !== "profile" || state.modalOpen) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - start.clientX;
    if (end.identifier === start.identifier && dx >= 72 && dx > Math.abs(end.clientY - start.clientY) * 2) {
      closeProfilePage();
    }
  }, { passive: true });

  const editOverlay = document.createElement("div");
  editOverlay.id = "editNamePage";
  editOverlay.className = "overlay";
  editOverlay.innerHTML = `
    <div class="panel edit-name-panel">
      <h2>แก้ไขชื่อ</h2>
      <input type="text" aria-label="ชื่อผู้เล่น" id="playerNameInput" maxlength="16" placeholder="ใส่ชื่อของคุณ">
      <div class="button-group">
        <button class="btn-primary" id="saveProfileBtn">บันทึก</button>
        <button class="btn-secondary" id="cancelEditNameBtn">ยกเลิก</button>
      </div>
    </div>
  `;
  document.body.appendChild(editOverlay);

  document.getElementById("openRankInsigniaBtn").addEventListener("click", openPlayerRankPage);
  document.getElementById("editNameBtn").addEventListener("click", openEditNamePopup);
  document.getElementById("saveProfileBtn").addEventListener("click", saveProfileName);
  document.getElementById("cancelEditNameBtn").addEventListener("click", closeEditNamePopup);
  document.getElementById("closeProfileBtn").addEventListener("click", closeProfilePage);
  document.getElementById("openMapThemeBtn").addEventListener("click", openMapThemePage);
  document.getElementById("openZombieSkinBtn").addEventListener("click", openZombieSkinPage);
  document.getElementById("openAchievementBtn").addEventListener("click", openAchievementPage);
  document.getElementById("openDailyQuestBtn").addEventListener("click", openDailyQuestPage);
  document.getElementById("openLeaderboardBtn").addEventListener("click", openLeaderboardPage);
  document.getElementById("openPrestigeBtn").addEventListener("click", openPrestigePopup);
}

function rankStars(rank) {
  return `<span class="rank-stars rank-stars--${rank.tier}" style="--star-count: ${rank.stars}" role="img" aria-label="${rank.stars} ${rank.starName}"></span>`;
}

function rankBadge(rank) {
  return `<span class="rank-badge rank-badge--${rank.tier}" title="${rank.label}">
    <span class="rank-art"><img src="assets/art/ranks/${rank.insignia}.png" width="48" height="48" alt="${rank.name}"></span>
    <span class="rank-star-bar">${rankStars(rank)}</span>
  </span>`;
}

function openPlayerRankPage() {
  if (document.getElementById("playerRankPage")) return;
  const ranks = getPlayerRankCatalog(playerData);
  const current = ranks.find(rank => rank.status === "current");
  const next = ranks.find(rank => rank.next);
  const format = value => value.toLocaleString("th-TH");
  const unlockedRanks = new Set(ranks.filter(stage => stage.status !== "locked").map(stage => stage.name));
  const rankCount = new Set(ranks.map(stage => stage.name)).size;
  const labels = { current: "ขั้นปัจจุบัน", unlocked: "ปลดล็อกแล้ว", locked: "ยังไม่ปลดล็อก" };
  const overlay = document.createElement("div");
  overlay.id = "playerRankPage";
  overlay.className = "overlay";
  overlay.style.display = "grid";
  overlay.setAttribute("aria-label", "ยศทั้งหมด");
  overlay.innerHTML = `
    <div class="panel menu-panel rank-catalog-panel">
      ${dialogHeader("ยศทั้งหมด", "closePlayerRankBtn")}
      <p class="rank-catalog-summary">ยศปัจจุบัน <strong>${current.name} ${rankStars(current)}</strong> · ${format(getPlayerRank(playerData).totalExp)} EXP สะสม · ปลดล็อก ${unlockedRanks.size}/${rankCount} ยศ</p>
      <p class="rank-catalog-next">${next ? `ขั้นถัดไป ${next.label} · ต้องการอีก ${format(next.remainingExp)} EXP` : "คุณได้รับยศสูงสุดแล้ว"}</p>
      <ol class="rank-catalog-list">
        ${ranks.map(rank => `<li class="rank-catalog-card" data-rank-status="${rank.status}" ${rank.status === "current" ? 'aria-current="true"' : ""}>
          ${rankBadge(rank)}
          <div class="rank-catalog-info">
            <h3>${rank.name}</h3>
            <p>${format(rank.requiredExp)} EXP สะสม</p>
            <span class="rank-catalog-state">${rank.status === "locked" ? icon("lock") : icon("check")} ${labels[rank.status]}${rank.next ? " · ขั้นถัดไป" : ""}</span>
          </div>
        </li>`).join("")}
      </ol>
    </div>`;
  const close = () => overlay.remove();
  overlay.querySelector("#closePlayerRankBtn").addEventListener("click", close);
  overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
  document.body.append(overlay);
}

export function openProfilePage(event) {
  createProfilePage();
  const page = document.getElementById("profilePage");
  if (!page.hidden) return;
  profileOpener = event?.currentTarget || document.activeElement;
  if (state.inBattle) {
    const dialog = document.getElementById("battleProfileDialog");
    dialog.append(page);
    document.querySelector("#closeProfileBtn span").textContent = "กลับสนามรบ";
    dialog.style.display = "grid";
  } else {
    document.getElementById("appShell").dataset.navigated = "";
    document.body.dataset.view = "profile";
    document.getElementById("baseView").hidden = true;
    document.getElementById("baseNav").removeAttribute("aria-current");
    document.querySelector(".topnav [data-action=profile]").setAttribute("aria-current", "page");
    document.querySelector("#closeProfileBtn span").textContent = "กลับฐาน";
  }
  page.hidden = false;
  page.scrollTop = 0;
  refreshProfileUI();
  if (!state.inBattle) document.getElementById("profileTitle").focus({ preventScroll: true });
}

export function closeProfilePage() {
  const page = document.getElementById("profilePage");
  if (!page || page.hidden) return;
  page.hidden = true;
  if (page.parentElement.id === "battleProfileDialog") {
    page.parentElement.style.display = "none";
    document.getElementById("appShell").append(page);
  } else {
    document.body.dataset.view = "base";
    document.getElementById("baseView").hidden = false;
    document.getElementById("baseNav").setAttribute("aria-current", "page");
    document.querySelector(".topnav [data-action=profile]").removeAttribute("aria-current");
    const returnTo = profileOpener?.getClientRects().length ? profileOpener : document.getElementById("deployBtn");
    returnTo.focus({ preventScroll: true });
  }
  profileOpener = null;
}

export function openEditNamePopup() {
  document.getElementById("playerNameInput").value = playerData.name;
  document.getElementById("editNamePage").style.display = "block";
}

export function closeEditNamePopup() {
  const el = document.getElementById("editNamePage");
  if (el) el.style.display = "none";
}

export function refreshProfileUI() {
  const page = document.getElementById("profilePage");
  if (!page || page.hidden) return;

  const name = document.getElementById("profileNameDisplay");
  name.textContent = name.title = playerData.name;
  const rank = getPlayerRank(playerData);
  const badge = document.getElementById("openRankInsigniaBtn");
  badge.innerHTML = rankBadge(rank);
  badge.title = rank.label;
  badge.setAttribute("aria-label", `ดูยศทั้งหมด · ${rank.label}`);
  document.getElementById("profileTotalMoney").textContent = playerData.totalMoneyEarned.toLocaleString();
  document.getElementById("profileBestWave").textContent = playerData.bestWave;
  document.getElementById("profilePrestige").textContent = playerData.prestigeLevel || 0;
  document.getElementById("profilePlayTime").textContent = formatTime(state.totalPlayTime);
  document.getElementById("profileKill").textContent = state.totalZombiesKilled.toLocaleString();
}

async function saveProfileName() {
  const name = document.getElementById("playerNameInput").value.trim();
  const button = document.getElementById("saveProfileBtn");
  button.disabled = true;
  try {
    if (name.length > 0) {
      applyFullGameData(await api.renamePlayer(name));
      savePlayerData();
      refreshProfileUI();
    }
    closeEditNamePopup();
  } catch (error) {
    showToast(error.message || "บันทึกชื่อไม่สำเร็จ กรุณาลองอีกครั้ง");
  } finally {
    button.disabled = false;
  }
}


async function openPrestigePopup() {
  let info;
  try {
    info = await api.getPrestige();
    if (state.settlementError || state.waveStarting || state.waveCompleting) {
      info.canPrestige = false;
      info.blockedReason = "จัดการผลเวฟปัจจุบันให้เสร็จก่อน";
    }
  } catch (err) {
    showToast(err.message, "#ffc575");
    return;
  }

  const old = document.getElementById("prestigeConfirmPage");
  if (old) old.remove();

  const overlay = document.createElement("div");
  overlay.id = "prestigeConfirmPage";
  overlay.className = "overlay";
  overlay.style.display = "block";
  const pct = Math.round((info.moneyMultiplier - 1) * 100);
  overlay.innerHTML = `
    <div class="panel prestige-panel">
      <h2>${icon("rank")} เกิดใหม่ (Prestige)</h2>
      <p>เกิดใหม่เพื่อเริ่มรอบการเล่นใหม่ พร้อมโบนัสถาวร</p>
      <div class="prestige-summary">
        <div>Prestige ปัจจุบัน <strong>${info.prestigeLevel}</strong></div>
        <div>โบนัสเงิน <strong class="credit">${icon("coin")} +${pct}%</strong></div>
        <div>เวฟสูงสุดรอบนี้ <strong>${info.runBestWave} / ${info.requiredBestWave}</strong></div>
        <div>ความเร็วในสนาม <strong>${info.maxBattleSpeed === 2 ? "×1 / ×2" : "×1 → ×2 เมื่อเกิดใหม่ครั้งแรก"}</strong></div>
      </div>
      <div class="prestige-warning">
        เริ่มที่เวฟ 1 ด้วย ${currencyAmount("money", 100, true)}<br>
        ป้อมทุกทีมกลับเข้าคลังที่เลเวล 1 คืนโมดูลและเครดิตอัปเกรด เก็บชื่อทีมและสิทธิ์ปลดล็อก<br> เก็บเพชร สกิน และสถิติสูงสุดตลอดชีพ<br>
        ความเร็ว ×2 ใช้ได้ทั้งแคมเปญและท้าทาย ไม่เร่งเวลาภารกิจหรือเวลาพรีวิว
      </div>
      <div class="button-group">
        <button class="btn-primary" id="confirmPrestigeBtn" ${info.canPrestige ? "" : "disabled"}>
          ${info.canPrestige ? "ยืนยันเกิดใหม่" : info.blockedReason || `ปลดล็อกเมื่อรอบนี้ถึงเวฟ ${info.requiredBestWave}`}
        </button>
        <button class="btn-secondary" id="cancelPrestigeBtn">ยกเลิก</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  document.getElementById("cancelPrestigeBtn").addEventListener("click", () => overlay.remove());
  const confirm = document.getElementById("confirmPrestigeBtn");
  if (info.canPrestige) {
    confirm.addEventListener("click", async () => {
      confirm.disabled = true;
      try {
        if (state.settlementError || state.waveStarting || state.waveCompleting) throw new Error("จัดการผลเวฟปัจจุบันให้เสร็จก่อน");
        const result = await api.prestige();
        applyFullGameData(result.state);
        resetWave();
        refreshPlanningPreview();
        saveGame();
        overlay.remove();
        closeProfilePage();
        showToast(result.prestigeLevel === 1 ? "เกิดใหม่สำเร็จ · ปลดล็อกความเร็ว ×1 / ×2 ในสนาม" : `Prestige ${result.prestigeLevel} สำเร็จ — โบนัสเงิน +${Math.round((result.moneyMultiplier - 1) * 100)}%`);
      } catch (err) {
        confirm.disabled = false;
        showToast(err.message, "#ffc575");
      }
    });
  }
}
