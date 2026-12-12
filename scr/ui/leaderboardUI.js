// scr/ui/leaderboardUI.js
// ROADMAP.md หัวข้อ 3 เฟซ 2 — หน้าจอกระดานผู้นำ (เข้าถึงจากปุ่มในหน้าโปรไฟล์ ไม่เพิ่มปุ่ม dock ใหม่)
// แพทเทิร์นเดียวกับ scr/ui/achievementUI.js (.overlay/.panel + ลิสต์ธรรมดา) เพราะข้อมูลเป็น read-only ล้วน
// ไม่มีปุ่มเคลม/แอ็กชันอะไรในหน้านี้เลย
import { icon } from "./gameIcons.js";
import { dialogHeader } from "./dialogs.js";
import { api } from "../systems/api.js";
import { playerData } from "../systems/playerData.js";
import { currentOnlinePlayer } from "../services/onlineTransport.js";
import { mountBannerPlacement } from "./bannerAdsUI.js";

let cachedRows = [];
let cachedMe = null;

export function createLeaderboardPage() {
  if (document.getElementById("leaderboardPage")) return;

  const overlay = document.createElement("div");
  overlay.id = "leaderboardPage";
  overlay.className = "overlay";
  overlay.innerHTML = `
    <div class="panel leaderboard-panel menu-panel">
      ${dialogHeader("กระดานผู้นำ", "closeLeaderboardBtn")}
      <div class="leaderboard-list" id="leaderboardList">
        <div class="leaderboard-empty">กำลังโหลด...</div>
      </div>
      <div class="leaderboard-me" id="leaderboardMe" style="display:none;"></div>
    </div>
  `;
  document.body.appendChild(overlay);

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeLeaderboardPage();
  });
  document.getElementById("closeLeaderboardBtn").addEventListener("click", closeLeaderboardPage);
}

export async function openLeaderboardPage() {
  createLeaderboardPage();
  document.getElementById("leaderboardPage").style.display = "block";

  const listEl = document.getElementById("leaderboardList");
  const meEl = document.getElementById("leaderboardMe");
  listEl.innerHTML = `<div class="leaderboard-empty">กำลังโหลด...</div>`;
  meEl.style.display = "none";

  try {
    // ยิงสองคำขอพร้อมกัน — ไม่ผูกกัน (top list กับอันดับตัวเองคนละ endpoint ตามที่ backend แยกไว้)
    const [listResult, meResult] = await Promise.all([
      api.getLeaderboard(50),
      api.getMyRank().catch((err) => {
        // ไม่ให้หน้าล่มถ้า /leaderboard/me พังเฉยๆ (เช่น player row หาย) — top list ยังโชว์ได้ตามปกติ
        console.error("[leaderboard] โหลดอันดับตัวเองไม่สำเร็จ:", err.message);
        return null;
      }),
    ]);

    cachedRows = listResult.leaderboard || [];
    cachedMe = meResult;
    renderLeaderboard();
    void mountBannerPlacement(document.querySelector("#leaderboardPage .panel"), "banner_leaderboard");
  } catch (err) {
    console.error("[leaderboard] โหลดกระดานผู้นำไม่สำเร็จ:", err.message);
    const message = document.createElement("div");
    message.className = "leaderboard-empty";
    message.textContent = err.code === "LEADERBOARD_DISABLED" ? err.message : "โหลดไม่สำเร็จ ลองเปิดใหม่อีกครั้ง";
    listEl.replaceChildren(message);
  }
}

export function closeLeaderboardPage() {
  const el = document.getElementById("leaderboardPage");
  if (el) el.style.display = "none";
}

function samePlayer(a, b) {
  return a !== null && a !== undefined && b !== null && b !== undefined && String(a) === String(b);
}

function leaderboardRow(row, isMe) {
  const item = document.createElement("div");
  item.className = "leaderboard-row" + (isMe ? " leaderboard-row--me" : "");
  const rank = document.createElement("div");
  rank.className = "leaderboard-rank";
  const value = Number.isSafeInteger(row.rank) && row.rank > 0 ? row.rank : "—";
  if (value <= 3) {
    const medal = document.createElement("span");
    medal.className = "rank-medal medal-" + value;
    medal.setAttribute("aria-label", "อันดับ " + value);
    medal.textContent = value;
    rank.append(medal);
  } else rank.textContent = value;
  const name = document.createElement("div"); name.className = "leaderboard-name"; name.textContent = row.name;
  const level = document.createElement("div"); level.className = "leaderboard-level"; level.textContent = "Lv." + (Number.isSafeInteger(row.level) ? row.level : "—");
  const wave = document.createElement("div"); wave.className = "leaderboard-wave";
  wave.innerHTML = icon("trophy");
  wave.append(document.createTextNode(" " + (Number.isSafeInteger(row.bestWave) ? row.bestWave : "—")));
  item.append(rank, name, level, wave);
  return item;
}

function renderLeaderboard() {
  const listEl = document.getElementById("leaderboardList");
  const meEl = document.getElementById("leaderboardMe");
  if (!listEl) return;

  if (cachedRows.length === 0) {
    listEl.innerHTML = `<div class="leaderboard-empty">ยังไม่มีผู้เล่นในกระดานผู้นำ</div>`;
  } else {
    const playerId = currentOnlinePlayer()?.id ?? playerData.playerId;
    listEl.replaceChildren(...cachedRows.map(row => leaderboardRow(row, samePlayer(row.playerId, playerId))));
  }

  // ถ้าติด top 50 อยู่แล้วในลิสต์ด้านบน ไม่ต้องโชว์แถวแยกซ้ำอีก — โชว์แยกเฉพาะตอนไม่ติด top 50 เท่านั้น
  const alreadyShown = cachedMe && cachedRows.some(row => samePlayer(row.playerId, cachedMe.playerId));
  if (cachedMe && !alreadyShown) {
    meEl.style.display = "block";
    const label = document.createElement("div"); label.className = "leaderboard-me-label"; label.textContent = "อันดับของคุณ";
    meEl.replaceChildren(label, leaderboardRow(cachedMe, true));
  } else {
    meEl.style.display = "none";
  }
}
