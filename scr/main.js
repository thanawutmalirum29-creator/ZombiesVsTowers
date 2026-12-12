import { openSavedTeams } from "./ui/savedTeamsUI.js";
import { fieldContext } from "./systems/savedTeams.js";
import { state, useChallengeField } from "./core/state.js";
import { setCanvas } from "./core/canvasRef.js";
import { setZombieMapConfig } from "./entities/Zombie.js";
import { loadElementalSprites } from "./render/elementalSprites.js";
import { loadTowerSprites, loadZombieSprites } from "./render/outpostSprites.js";
import { loadZombieAttackManifest, loadZombieAttackSprites } from "./render/zombieAttacks.js";
import { drawInitialBattlefield, startGameLoop } from "./core/gameLoop.js";
import { getMapTheme, loadBattlefield } from "./render/mapThemes.js";
import { flushPlayTime } from "./core/playTime.js";
import { initInputHandler } from "./ui/inputHandler.js";
import { initHud, setFieldWalletMode, updateUI } from "./ui/hud.js";
import { initWavePreviewUI, openPracticePicker, hideWavePreview, showWavePreview, showWaveRewards, showWaveDefeat } from "./ui/wavePreviewUI.js";
import { ensurePlayerDataShape, loadPlayerData, playerData, getBattleSpeed, setBattleSpeed, nextBattleSpeed } from "./systems/playerData.js";
import { createSettingsPage, openSettings } from "./ui/settingsUI.js";
import { initSoundSystem, syncVolumes, playSFX } from "./systems/soundSystem.js";
import { applyFullGameData, saveGame } from "./systems/saveSystem.js";
import { api } from "./systems/api.js";
import { openBossRewards, openModuleWorkshop } from "./ui/moduleUI.js";
import { openWorkshop } from "./ui/workshopUI.js";
import { closeProfilePage, createProfilePage, openProfilePage, refreshProfileUI } from "./ui/profileUI.js";
import { openEvolvePage } from "./ui/evolveUI.js";
import { openDailyRewardPage } from "./ui/dailyRewardUI.js";
import { openDailyQuestPage } from "./ui/dailyQuestUI.js";
import { openChallengePage } from "./ui/challengeUI.js";
import { closeTowerPopup } from "./ui/towerPopupUI.js";
import { initWaveController, spawnWave, startAutoPlay, cancelAutoPlay, cancelWaveSpawns, failWave, retryWaveResult, refreshPlanningPreview } from "./systems/waveController.js";
import { initDialogs } from "./ui/dialogs.js";
import { showToast } from "./ui/toast.js";
import { initializeAccount, attachAccountControl } from "./ui/accountUI.js";
import { isOnlineMode, currentOnlinePlayer } from "./services/onlineTransport.js";
import { clientAnalytics, startClientAnalytics } from "./services/clientAnalytics.js";
import { mountAdPlacement } from "./services/adRuntime.js";
import { initializeBannerAds, mountBannerPlacement, clearBannerAds, syncBannerSafety } from "./ui/bannerAdsUI.js";

export async function init({ signal } = {}) {
  signal?.throwIfAborted();
  await initializeAccount({ signal });
  if (isOnlineMode()) {
    const { installOnlineBattleRuntime } = await import('./services/onlineBattleRuntime.js');
    installOnlineBattleRuntime();
  }
  signal?.throwIfAborted();
  // Resolve required metadata before reading or changing the player's saved state.
  await loadZombieAttackManifest({ signal });
  signal?.throwIfAborted();
  const canvas = document.getElementById("game");
  setCanvas(canvas);
  setZombieMapConfig(canvas);

  loadPlayerData();
  ensurePlayerDataShape();
  let data = await api.getState({ restartWave: true });
  signal?.throwIfAborted();
  if (!isOnlineMode() && data.playerData.name === "Player" && playerData.name && playerData.name !== "Player") {
    data = await api.renamePlayer(playerData.name);
    signal?.throwIfAborted();
  }
  applyFullGameData(data);
  for (const skin of new Set(["default", ...Object.values(playerData.skins.equipped)])) loadTowerSprites(skin);
  for (const skin of equippedZombieSkins()) {
    loadZombieSprites(skin);
    loadZombieAttackSprites(skin);
  }
  saveGame();
  initSoundSystem();
  syncVolumes();
  createProfilePage();
  attachAccountControl();
  createSettingsPage();
  initHud();
  initWavePreviewUI();
  initInputHandler(canvas);
  initControls();
  if (isOnlineMode()) document.querySelector(".save-state").textContent = "เชื่อมบัญชีออนไลน์ · ช่วงทดสอบ";
  startClientAnalytics();
  initWaveController(() => switchView(false));
  initializeBannerAds({ signal });
  initDialogs(() => {
    updateUI();
    refreshProfileUI();
    syncBannerSafety();
  });
  mountAdPlacement(document.querySelector(".base-footer"), "return_to_base");
  if (isOnlineMode()) {
    const { installAnnouncements } = await import('./ui/announcementsUI.js');
    installAnnouncements({ enabled: () => isOnlineMode() && Boolean(currentOnlinePlayer()), signal });
  }
  window.addEventListener("tvz:online-state", event => {
    if (isOnlineMode()) { applyFullGameData(event.detail); refreshProfileUI(); }
  });
  document.addEventListener("visibilitychange", () => {
    state.lastTime = performance.now();
    if (document.hidden) flushPlayTime();
  });
  window.addEventListener("pagehide", flushPlayTime);
  updateUI();
  document.getElementById("deployBtn").disabled = false;
  document.getElementById("deployBtn").removeAttribute("aria-busy");
  document.getElementById("appShell").inert = false;
  void mountBannerPlacement(document.getElementById("baseView"), "banner_base");
  startGameLoop();
}

let displayedMap = null;

function equippedZombieSkins() {
  return new Set(["default", ...Object.values(playerData.zombieSkin.equipped)]);
}

function enterChallenge(id) {
  return switchView(true, id);
}

async function leaveChallenge() {
  flushPlayTime();
  const result = await api.exitChallenge();
  cancelAutoPlay();
  cancelWaveSpawns();
  useChallengeField(false);
  applyFullGameData(result.state);
  // The authoritative campaign row already contains all banked rewards.
  // A mirror failure must not strand the UI in a discarded arena.
  try { saveGame(); } catch (error) { showToast("กลับฐานแล้ว แต่บันทึกสำเนาเซฟไม่ได้"); }
  displayedMap = null;
  return result.summary;
}

async function switchView(battle, mission = null) {
  closeProfilePage();
  if (state.inBattle === battle || state.battleLoading) return;
  if (mission && (!state.planning || state.waveStarting || state.waveCompleting || state.isGameOver || state.settlementError)) {
    showToast(state.settlementError ? "กลับสนามเพื่อบันทึกผลเวฟให้สำเร็จก่อนเข้าสนามท้าทาย" : "รอจัดการผลเวฟก่อนเข้าสนามท้าทาย");
    return false;
  }
  const wasChallenge = Boolean(state.challengeSession);
  clearBannerAds("view_transition");
  let summary;
  if (battle) {
    const loadingField = state;
    const deploy = document.getElementById("deployBtn");
    const challenge = document.getElementById("openChallengeBtn");
    state.battleLoading = true;
    deploy.disabled = true;
    challenge.disabled = true;
    deploy.setAttribute("aria-busy", "true");
    updateUI();
    try {
      const map = getMapTheme();
      await Promise.all([
        loadBattlefield(map),
        ...[...new Set(["default", ...Object.values(playerData.skins.equipped)])].map(loadElementalSprites),
        // Re-read the loadout here: skins may have changed while the lobby was open.
        ...[...equippedZombieSkins()].flatMap(skin => [loadZombieSprites(skin), loadZombieAttackSprites(skin)]),
      ]);
      if (mission) {
        flushPlayTime();
        const result = await api.startChallenge(mission);
        cancelAutoPlay();
        useChallengeField(true);
        applyFullGameData(result.state);
      }
      const rewards = state.lastWaveRewards;
      const defeat = state.lastWaveDefeat;
      hideWavePreview();
      if (rewards) showWaveRewards(rewards);
      if (defeat) showWaveDefeat(defeat);
      // Paint before removing hidden. This also works when the RAF is paused by a dialog.
      // Retain the last complete frame when resuming a live battle.
      if (displayedMap !== map || state.planning) drawInitialBattlefield();
      displayedMap = map;
    } catch (error) {
      if (mission && state !== loadingField) await leaveChallenge();
      console.error("Battlefield rendering failed", error);
      showToast("เปิดสนามรบไม่สำเร็จ ลองอีกครั้ง", "#ffc575");
      return;
    } finally {
      loadingField.battleLoading = false;
      deploy.disabled = false;
      challenge.disabled = false;
      deploy.removeAttribute("aria-busy");
      updateUI();
    }
  } else if (wasChallenge) {
    summary = await leaveChallenge();
  } else {
    flushPlayTime();
    cancelAutoPlay();
  }
  if (!battle) document.getElementById("fieldLoot").replaceChildren();
  state.inBattle = battle;
  if (!battle) {
    clientAnalytics.record("base_opened");
    mountAdPlacement(document.querySelector(".base-footer"), "return_to_base");
  }
  if (battle && state.planning) refreshPlanningPreview();
  state.lastTime = performance.now();
  document.body.dataset.mode = state.challengeSession ? "challenge" : "campaign";
  setFieldWalletMode(Boolean(state.challengeSession));
  const fieldReturn = document.getElementById("fieldReturn");
  fieldReturn.title = state.challengeSession ? "ออกจากชาเลนจ์" : "กลับฐาน";
  fieldReturn.setAttribute("aria-label", fieldReturn.title);
  document.getElementById("appShell").dataset.navigated = "";
  document.body.dataset.view = battle ? "battle" : "base";
  document.getElementById("baseView").hidden = battle;
  document.getElementById("battleView").hidden = !battle;
  const nav = document.getElementById("baseNav");
  if (battle) nav.removeAttribute("aria-current");
  else nav.setAttribute("aria-current", "page");
  window.scrollTo(0, 0);
  updateUI();
  if (!battle) void mountBannerPlacement(document.getElementById("baseView"), "banner_base");
  const focusTarget = battle
    ? document.querySelector("#fieldSlotKeys button:not(:disabled)") || fieldReturn
    : document.getElementById(wasChallenge ? "openChallengeBtn" : "deployBtn");
  focusTarget.focus({ preventScroll: true });
  if (summary) await openChallengePage(enterChallenge, summary);
  return true;
}

// Navigation initiated by the player is distinct from automatic terminal
// challenge settlement, which may return directly without another prompt.
let exitPending = false;
function requestFieldExit({ stay = false } = {}) {
  if (!state.inBattle || state.battleLoading || exitPending || document.getElementById("fieldExitConfirm")) return;
  if (state.waveStarting || state.waveCompleting || state.isGameOver || state.settlementError) {
    showToast(state.settlementError ? "บันทึกผลเวฟให้สำเร็จก่อนออกจากสนาม" : "รอจัดการเวฟปัจจุบันให้เสร็จก่อน");
    return;
  }
  const field = state;
  const arena = Boolean(field.challengeSession);
  const fighting = field.waveOutcome === "active";
  if (!arena && !fighting) {
    if (!stay) return switchView(false);
    return;
  }
  const overlay = document.createElement("div");
  overlay.id = "fieldExitConfirm";
  overlay.className = "overlay";
  overlay.style.display = "grid";
  const title = arena ? "จบการท้าทาย?" : "ถอนกำลังและยอมแพ้?";
  const description = arena
    ? "จบการท้าทายรอบนี้ทันที รางวัลจากเลเวลที่ผ่านแล้วจะอยู่กับคุณ แต่เลเวลที่ยังไม่ผ่านจะไม่ได้รับรางวัล และต้องเริ่มเลเวลนั้นใหม่"
    : "เวฟนี้จะจบลงด้วยการถอนกำลัง ไม่ได้รับรางวัลผ่านเวฟ และต้องเริ่มเวฟเดิมใหม่ เงินและ EXP ที่ได้รับจากการฆ่าศัตรูแล้วจะยังอยู่";
  overlay.innerHTML = `<div class="panel field-exit-panel">
    <h2>${title}</h2><p>${description}</p>
    <div class="button-group"><button type="button" id="cancelFieldExitBtn" data-dismiss>เล่นต่อ</button>
    <button type="button" id="confirmFieldExitBtn" class="btn-primary">${arena ? "ยืนยันจบการท้าทาย" : stay ? "ยืนยันถอนกำลัง" : "ยืนยันถอนกำลังกลับฐาน"}</button></div>
  </div>`;
  document.body.appendChild(overlay);
  const cancel = overlay.querySelector("#cancelFieldExitBtn");
  const confirm = overlay.querySelector("#confirmFieldExitBtn");
  cancel.onclick = () => { if (!exitPending) overlay.remove(); };
  overlay.onclick = event => { if (event.target === overlay) cancel.click(); };
  confirm.onclick = async () => {
    if (exitPending || state !== field || field.waveStarting || field.waveCompleting || field.isGameOver || field.settlementError) return;
    exitPending = true;
    confirm.disabled = cancel.disabled = true;
    try {
      if (arena) {
        await switchView(false);
      } else {
        await failWave(undefined, { reason: "retreated" });
        // A failed mirror or settlement stays on the same battlefield with
        // Retry Result. Never abandon it to enter another mode.
        if (state === field && field.planning && !field.settlementError && !stay) await switchView(false);
      }
    } catch (error) {
      showToast(error.message || "ออกจากสนามไม่สำเร็จ ลองอีกครั้ง");
    } finally {
      exitPending = false;
      overlay.remove();
    }
  };
}

let tutorialViewed = false;
function initControls() {
  const actions = {
    base: () => {
      // Lobby navigation must close the profile even though there is no
      // active battlefield to leave. In battle, retain the retreat/exit guard.
      if (!state.inBattle) return closeProfilePage();
      return requestFieldExit();
    },
    battle: () => switchView(true),
    challenge: () => openChallengePage(enterChallenge),
    guide: () => {
      document.getElementById("helpOverlay").style.display = "flex";
      void mountBannerPlacement(document.querySelector("#helpOverlay .help-panel"), "banner_guide");
      tutorialViewed = true;
      clientAnalytics.record("tutorial_started");
    },
    profile: openProfilePage,
    settings: openSettings,
    teams: openSavedTeams,
    workshop: openWorkshop,
    quests: openDailyQuestPage,
    evolve: openEvolvePage,
    modules: () => openModuleWorkshop(),
    bossRewards: () => openBossRewards(),
    daily: openDailyRewardPage,
  };
  for (const button of document.querySelectorAll("[data-action]")) {
    button.addEventListener("click", actions[button.dataset.action]);
  }
  const help = document.getElementById("helpOverlay");
  document.getElementById("helpCloseBtn").onclick = () => { help.style.display = "none"; };
  help.onclick = e => { if (e.target === help) help.style.display = "none"; };
  document.getElementById("towerPopupCloseBtn").onclick = closeTowerPopup;
  document.getElementById("targetQuickClear").onclick = () => { state.focusedZombie = null; updateUI(); };
  document.getElementById("practiceWaveBtn").onclick = () => {
    if (state.planning && state.towers.length) openPracticePicker(stage => spawnWave({ practice: true, practiceStage: stage }));
  };
  document.getElementById("retreatWaveBtn").onclick = () => requestFieldExit({ stay: true });
  document.getElementById("retryResultBtn").onclick = retryWaveResult;
  document.getElementById("battleSpeedBtn").onclick = () => {
    if (!state.inBattle || state.modalOpen) return;
    try {
      if (setBattleSpeed(nextBattleSpeed())) updateUI();
    } catch (error) { showToast(error.message); }
  };
  document.getElementById("autoPlayBtn").onclick = () => {
    if (state.autoPlay) cancelAutoPlay();
    else startAutoPlay();
  };
  document.getElementById("starterSquadBtn").onclick = async event => {
    if (!state.planning || state.challengeSession || state.wave !== 1) return;
    event.currentTarget.disabled = true;
    try {
      const towerCount = state.towers.length;
      // Keep any chosen placement; fill the front line from the starting inventory.
      for (const index of [1, 2, 3, 0, 4]) {
        if (!state.planning || state.towers.length >= 3 || !state.towerInventory.normal) break;
        if (state.buildSlots[index].occupied) continue;
        const result = await api.placeTower("normal", index, fieldContext(state, index));
        applyFullGameData(result.state);
      }
      saveGame();
      if (state.towers.length > towerCount) playSFX("place");
      if (tutorialViewed && state.towers.length >= 3) {
        clientAnalytics.record("tutorial_completed");
        tutorialViewed = false;
      }
    } catch (error) {
      showToast(error.message);
    } finally {
      document.getElementById("starterSquadBtn").disabled = false;
      updateUI();
    }
  };
  document.getElementById("startWaveBtn").onclick = () => {
    if (!state.planning || !state.towers.length) return;
    state.lastTime = performance.now();
    startAutoPlay();
    updateUI();
  };
}
