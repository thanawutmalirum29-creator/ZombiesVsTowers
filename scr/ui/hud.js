import { state } from "../core/state.js";
import { playerData, maxBattleSpeed, getBattleSpeed, nextBattleSpeed } from "../systems/playerData.js";
import { CHALLENGES } from "../data/challenges.js";
import { canAttackAir } from "../data/towerTypes.js";
import { ENEMY_BASE, practiceWave } from "../data/waveConfig.js";
import { towerName } from "./towerLabels.js";
import { zombieTraits } from "./zombieLabels.js";
import { statusSummary } from "../systems/statusEffects.js";
import { zombieTypeOf } from "../render/zombieSkins/index.js";
import { shouldShowDailyRewardPopup } from "./dailyRewardUI.js";
import { getCurrency } from "./gameIcons.js";
import { getMapTheme, loadBattlefield } from "../render/mapThemes.js";

import { syncBossChest } from "./moduleArt.js";

let ui;
let coverMap;
export function initHud() {
  const ids = ["baseHero","mapLocation","money","diamond","bestWave","statZombiesKilled","statTowersPlaced","dailyGift","giftCount","deployLabel",
    "fieldMoney","fieldDiamonds","inspectMoney","inspectDiamonds","fieldStatus","fieldBossChest","wave","time","timeLabel","waveClock","waveThreat","zombieLeft","mode",
    "battleView","battleSpeedBtn","startWaveBtn","autoPlayBtn","autoPlayCountdown","wavePreviewPanel","practiceWaveBtn","starterSquadBtn","retreatWaveBtn","retryResultBtn","battleAdvisorText",
    "fieldSlotKeys","targetQuickCard","targetQuickName","targetQuickTraits","targetQuickMeta","targetQuickHp","targetQuickStatuses"];
  ui = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));
  ui.operationImages = document.querySelectorAll("#baseView [data-operation-art]");
  // Login eligibility can change at UTC midnight while the lobby stays open.
  // No network request or per-frame DOM rebuild is needed.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) syncDailyGift();
  });
  window.addEventListener("focus", syncDailyGift);
  setInterval(() => { if (!document.hidden) syncDailyGift(); }, 60000);
}
function syncDailyGift() {
  const button = ui.dailyGift;
  // Daily login has exactly one claim per UTC day; daily quests are separate.
  const count = Number(shouldShowDailyRewardPopup());
  if (button.dataset.count === String(count)) return;
  button.dataset.count = String(count);
  ui.giftCount.textContent = count ? String(count) : "";
  ui.giftCount.hidden = !count;
  const label = count ? "รับเสบียงรายวัน · มี 1 รางวัล" : "ดูเสบียงรายวัน · รับแล้ววันนี้";
  button.title = label;
  button.setAttribute("aria-label", label);
}
export function setFieldWalletMode(challenge) {
  for (const [amount, type] of [
    [ui.fieldMoney, "money"], [ui.fieldDiamonds, "diamond"],
    [ui.inspectMoney, "money"], [ui.inspectDiamonds, "diamond"],
  ]) {
    const { className, iconName, unit } = getCurrency(type, challenge);
    const badge = amount.parentElement;
    badge.className = className;
    badge.title = unit;
    badge.setAttribute("aria-label", unit);
    badge.querySelector(".ico").className = `ico i-${iconName}`;
  }
}
function write(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}
function writeWallet(element, value) {
  write(element, value);
  // The narrow field header can truncate large balances visually. Keep the full
  // number in its text and tooltip without allowing it to enlarge the toolbar.
  if (element.title !== value) element.title = value;
}
// All in-field balances share the same state and currency formatting. Keep
// the full values in the inspector rather than showing an abbreviated balance.
export function refreshFieldWallets() {
  if (!ui) return;
  const money = state.money.toLocaleString("en-US");
  const diamonds = state.diamonds.toLocaleString("en-US");
  for (const amount of [ui.fieldMoney, ui.inspectMoney]) writeWallet(amount, money);
  for (const amount of [ui.fieldDiamonds, ui.inspectDiamonds]) writeWallet(amount, diamonds);
}
export function updateZombieUI() {
  if (!ui) return;
  const alive = state.zombies.reduce((n, z) => n + Number(!z.dead && z.hp > 0), 0);
  const left = state.zombiesPendingSpawn + alive;
  write(ui.zombieLeft, left);
}
export function updateUI() {
  if (!ui) return;
  const map = getMapTheme();
  if (coverMap !== map) {
    coverMap = map;
    ui.baseHero.dataset.theme = playerData.mapTheme.equipped;
    ui.baseHero.style.backgroundImage = `url("${map.cover}")`;
    write(ui.mapLocation, map.name);
    for (const img of ui.operationImages) img.src = map.operations[img.dataset.operationArt];
    loadBattlefield(map);
  }
  writeWallet(ui.money, state.money.toLocaleString("en-US"));
  writeWallet(ui.diamond, state.diamonds.toLocaleString("en-US"));
  write(ui.bestWave, String(playerData.bestWave || 1).padStart(2, "0"));
  write(ui.statZombiesKilled, state.totalZombiesKilled.toLocaleString("en-US"));
  write(ui.statTowersPlaced, state.towers.length);
  syncDailyGift();
  write(ui.deployLabel, state.battleLoading ? "กำลังโหลดสนามรบ..." : state.planning ? "เข้าสนามรบ" : "กลับสู่สนามรบ");
  const autoPreparing = Boolean(state.inBattle && state.autoPlay && state.wavePrepping);
  const seconds = Math.max(1, Math.ceil(state.autoPlayRemaining || 0));
  ui.battleView.classList.toggle("auto-preparing", autoPreparing);
  ui.wavePreviewPanel.dataset.autoplay = String(autoPreparing);
  ui.autoPlayCountdown.hidden = !autoPreparing;
  if (autoPreparing) write(ui.autoPlayCountdown, `เริ่มใน ${seconds} วิ`);
  ui.battleSpeedBtn.hidden = maxBattleSpeed() < 2;
  const speed = getBattleSpeed();
  write(ui.battleSpeedBtn, `×${speed}`);
  ui.battleSpeedBtn.setAttribute("aria-pressed", String(speed > 1));
  const rewardTime = state.rewardBoostRemainingSeconds > 0 ? ` · บัฟเหลือ ${Math.ceil(state.rewardBoostRemainingSeconds)} วินาทีที่เล่น` : '';
  const speedLabel = `ความเร็วสนาม ×${speed} · แตะเปลี่ยนเป็น ×${nextBattleSpeed()}${rewardTime}`;
  ui.battleSpeedBtn.title = speedLabel;
  ui.battleSpeedBtn.setAttribute("aria-label", speedLabel);
  if (!state.inBattle) return;
  refreshFieldWallets();
  write(ui.wave, String(state.wave).padStart(2, "0"));
  const session = state.challengeSession;
  syncBossChest(ui.fieldBossChest, session ? 0 : playerData.modules.offers.length);
  const planningLimit = session?.timeLimitSeconds;
  ui.waveClock.hidden = !planningLimit;
  ui.waveThreat.hidden = state.planning || state.wavePrepping || state.waveStarting;
  write(ui.timeLabel, state.planning ? "เวลาต่อเวฟ" : "เวลาภารกิจ");
  const deadline = session?.waveDeadline;
  const waveRemaining = deadline == null ? planningLimit : deadline - state.totalPlayTime;
  write(ui.time, Math.ceil(Math.max(0, (state.planning ? planningLimit : waveRemaining) || 0)));
  ui.fieldStatus.hidden = !state.settlementError;
  const challenge = CHALLENGES[session?.id];
  write(ui.mode, challenge ? `#${session.wavesCompleted}` : "");
  const stackLabel = challenge ? `${challenge.name} · ผ่านรอบนี้ ${session.wavesCompleted} เลเวล` : "";
  if (ui.mode.title !== stackLabel) {
    ui.mode.title = stackLabel;
    ui.mode.setAttribute("aria-label", stackLabel);
  }
  const full = state.towers.length >= state.towerLimit;
  const lockedType = session?.allowedTowerType;
  const formation = "ช่องป้อมบนสนาม · " + state.towers.length + " / " + state.towerLimit;
  if (ui.fieldSlotKeys.getAttribute("aria-label") !== formation) ui.fieldSlotKeys.setAttribute("aria-label", formation);
  const prepareAir = !challenge && state.planning && state.wave >= ENEMY_BASE.air_melee.unlockWave && !state.towers.some(t => canAttackAir(t.type));
  const starter = !challenge && state.planning && state.wave === 1 && state.towers.length < 3 && state.towerInventory.normal > 0;
  const attackers = state.towers.filter(t => t.damage > 0 && !t.isHealer);
  let advice = prepareAir
    ? (playerData.airSupplySwap ? "เลือกช่องว่างเพื่อวางป้อมยิงเร็ว หรือแตะป้อมเดิมเพื่อสลับเสบียง" : "เวฟนี้มีศัตรูบิน วางป้อมที่ยิงอากาศได้ก่อนเริ่ม")
    : starter ? "วางป้อมเริ่มต้นให้ครบ 3 · ถ้าแตกหมดพร้อมกันจะแพ้ทันที" : "";
  if (!state.planning && state.waveOutcome === "active") {
    if (!state.zombiesPendingSpawn && !state.zombies.length && state.towers.some(t => t.poison)) advice = "กำจัดศัตรูหมดแล้ว · ป้อมยังติดพิษ";
    else if (!attackers.length) advice = "ทีมนี้ไม่มีป้อมโจมตี · ถอนกำลังเพื่อเพิ่มป้อมยิงได้";
    else if (state.zombies.some(z => z.moveType === "air" && z.hp > 0) && !attackers.some(t => canAttackAir(t.type))) advice = "ไม่มีป้อมยิงอากาศ · ถอนกำลังจัดทีมใหม่ได้";
    else if (state.battleStalled) advice = "แนวรบยังไม่คืบหน้า · ลองโฟกัสเป้าหมาย หรือถอนกำลังจัดทีมใหม่";
  }
  ui.battleAdvisorText.hidden = !advice;
  write(ui.battleAdvisorText, advice);
  ui.starterSquadBtn.hidden = !starter;
  ui.retreatWaveBtn.hidden = state.planning || Boolean(session) || state.waveStarting || state.waveOutcome !== "active";
  ui.retreatWaveBtn.disabled = state.waveCompleting || state.isGameOver;
  ui.retryResultBtn.hidden = !state.settlementError;
  ui.retryResultBtn.disabled = state.waveCompleting || state.isGameOver;
  for (const action of document.querySelectorAll(".field-actions [data-action]")) action.hidden = !state.planning;
  const practice = practiceWave(playerData.bestWave);
  ui.practiceWaveBtn.hidden = !state.planning || Boolean(session) || !practice;
  ui.practiceWaveBtn.disabled = !state.towers.length;
  write(ui.practiceWaveBtn, "เลือกด่านฟาร์ม");
  const practiceDescription = "เลือกด่านที่เคยผ่านเพื่อฟาร์มพิมพ์เขียว";
  if (ui.practiceWaveBtn.title !== practiceDescription) {
    ui.practiceWaveBtn.title = practiceDescription;
    ui.practiceWaveBtn.setAttribute("aria-label", practiceDescription);
  }
  ui.startWaveBtn.hidden = !state.planning || autoPreparing;
  ui.startWaveBtn.disabled = !state.towers.length;
  ui.autoPlayBtn.hidden = state.wavePractice || (!state.autoPlay && (state.planning || state.waveOutcome !== "active"));
  ui.autoPlayBtn.disabled = !state.autoPlay && (!state.towers.length || state.waveCompleting || state.isGameOver || Boolean(state.settlementError));
  write(ui.autoPlayBtn, state.autoPlay ? "ยกเลิกอัตโนมัติ" : "เปิดอัตโนมัติ");
  ui.autoPlayBtn.setAttribute("aria-pressed", String(Boolean(state.autoPlay)));
  ui.autoPlayBtn.title = state.autoPlay ? "หยุดเริ่มเวฟต่อไปอัตโนมัติ" : "เล่นเวฟต่อเนื่องโดยแสดงศัตรูก่อนเริ่ม 3 วินาที";
  for (const slot of state.buildSlots) {
    const button = ui.fieldSlotKeys.children[slot.index];
    if (!button) continue;
    button.toggleAttribute("data-occupied", slot.occupied);
    button.disabled = !slot.occupied && (full || !state.planning || Boolean(lockedType && !state.towerInventory[lockedType]));
    const label = "ช่อง " + (slot.index + 1) + (slot.towerRef ? " " + towerName(slot.towerRef.type) : " วางป้อม");
    if (button.getAttribute("aria-label") !== label) {
      button.setAttribute("aria-label", label);
    }
  }
  updateZombieUI();
  const target = state.focusedZombie;
  ui.targetQuickCard.hidden = !target || target.dead || target.hp <= 0;
  if (!ui.targetQuickCard.hidden) {
    const type = zombieTypeOf(target);
    if (ui.targetQuickTraits.dataset.type !== type) {
      ui.targetQuickTraits.dataset.type = type;
      ui.targetQuickTraits.innerHTML = zombieTraits(ENEMY_BASE[type]).html;
      write(ui.targetQuickName, ENEMY_BASE[type].name);
    }
    const statuses = statusSummary(target);
    write(ui.targetQuickMeta, "HP " + Math.ceil(target.hp) + " / " + Math.ceil(target.maxHp));
    ui.targetQuickStatuses.hidden = !statuses.length;
    write(ui.targetQuickStatuses,statuses.join(" · "));
    ui.targetQuickHp.style.width = Math.max(0, 100 * target.hp / target.maxHp) + "%";
  }
}
