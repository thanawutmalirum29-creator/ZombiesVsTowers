import { CHALLENGES } from "../data/challenges.js";
import { api } from "../systems/api.js";
import { dialogHeader } from "./dialogs.js";
import { icon, rewardAmounts } from "./gameIcons.js";

function recordLine(best) {
  return `${Number(best.score).toLocaleString("th-TH")} คะแนน · ${Number(best.elapsedSeconds).toFixed(1)} วิ`;
}

function missionCard(mission) {
  return `<article class="challenge-card" data-mission="${mission.id}">
    <div class="mission-art" aria-hidden="true"><i class="mission-emblem"></i></div>
    <div class="mission-body">
      <div class="mission-heading"><h3 lang="en">${mission.name}</h3><span>เลเวล <b>${mission.level}</b></span></div>
      <p class="mission-rule">${mission.description}</p>
      <details class="mission-notes"><summary>รายละเอียดเลเวล</summary>
        <p>เหรียญท้าทายจากศัตรู ×${mission.rewardMultiplier} · บอสทุก 10 เลเวล · คะแนนตั้งต้น ${mission.scoreBase.toLocaleString("th-TH")} ลดลง 20 คะแนนต่อวินาทีที่เล่น</p>
      </details>
      <div class="mission-loot"><span>รางวัลผ่านเลเวล</span>${rewardAmounts(mission.rewardMoney, mission.rewardDiamonds)}</div>
      <button type="button" class="mission-launch" data-play="${mission.id}" aria-label="เล่น ${mission.name} เลเวล ${mission.level}">${icon("play")} เข้าสนาม</button>
    </div>
  </article>`;
}

function resultBanner(summary) {
  if (!summary) return "";
  const rewards = rewardAmounts(summary.rewards.money, summary.rewards.diamonds, { showUnit: true });
  return `<section class="mission-result" role="status">${icon(rewards ? "trophy" : "shield")}
    <div><strong>สรุปรอบ · ${CHALLENGES[summary.id].name}</strong>
    <p>ผ่านรอบนี้ ${summary.wavesCompleted} เลเวล${summary.reason ? ` · ${summary.reason} (เลเวล ${summary.level})` : ""}</p>
    <p>${rewards ? `รางวัลที่ส่งกลับฐาน ${rewards}` : "ยังไม่ได้รับรางวัลในรอบนี้"}</p></div></section>`;
}

export async function openChallengePage(enterBattle, summary = null) {
  if (document.getElementById("challengePage")) return;
  const overlay = document.createElement("div");
  overlay.id = "challengePage";
  overlay.className = "overlay";
  overlay.style.display = "grid";
  overlay.innerHTML = `<div class="panel challenge-panel menu-panel">
    ${dialogHeader("โหมดท้าทาย", "closeChallengeBtn")}
    ${resultBanner(summary)}
    <p id="challengeStatus" role="status">ป้อมของคุณเริ่มที่เลเวล 1 แต่ละภารกิจเล่นต่อจากเลเวลที่ยังไม่ผ่าน</p>
    <div id="challengeList"></div>
    <section class="mission-records"><h3>${icon("trophy")} สถิติเลเวลสูงสุดที่ผ่าน</h3><div id="challengeLeaderboard"></div></section>
  </div>`;
  document.body.append(overlay);
  let starting = false;
  const close = () => { if (!starting) overlay.remove(); };
  overlay.querySelector("#closeChallengeBtn").onclick = close;
  overlay.onclick = event => { if (event.target === overlay) close(); };
  const list = overlay.querySelector("#challengeList");
  const board = overlay.querySelector("#challengeLeaderboard");
  const status = overlay.querySelector("#challengeStatus");
  async function render() {
    try {
      const { challenges } = await api.getChallenges();
      if (!overlay.isConnected) return;
      list.innerHTML = challenges.map(missionCard).join("");
      const records = challenges.filter(mission => mission.best || mission.legacyBest);
      board.innerHTML = records.length ? records.map(mission => `<div class="mission-record">
        <b>${mission.name}</b><span>${mission.best ? `เลเวล ${mission.best.challengeLevel} · ${recordLine(mission.best)}` : ""}</span>
        ${mission.legacyBest ? `<small>สถิติระบบเดิม · ${recordLine(mission.legacyBest)}</small>` : ""}
      </div>`).join("") : "<p>ผ่านเลเวลแรกเพื่อบันทึกคะแนน</p>";
    } catch (error) {
      status.textContent = error.message;
    }
  }
  list.onclick = async event => {
    const button = event.target.closest("[data-play]");
    if (!button || starting) return;
    starting = true;
    const controls = overlay.querySelectorAll("button");
    controls.forEach(control => { control.disabled = true; });
    try {
      if (await enterBattle(button.dataset.play)) {
        overlay.remove();
        queueMicrotask(() => {
          // The chooser's removal releases the field from inert. Restore
          // focus to an actionable map cell, never the retired slot menu.
          const target = document.querySelector("#fieldSlotKeys button:not(:disabled)") || document.getElementById("fieldReturn");
          target?.focus({ preventScroll: true });
        });
      } else {
        status.textContent = "เปิดสนามไม่สำเร็จ ลองเข้าสนามอีกครั้ง";
      }
    } finally {
      starting = false;
      controls.forEach(control => { control.disabled = false; });
    }
  };
  await render();
}
