import { state } from "../core/state.js";
import { retryOnlineBattle } from "../services/battleBridge.js";
import { flushPlayTime } from "../core/playTime.js";
import { api } from "./api.js";
import { applyFullGameData, saveGame } from "./saveSystem.js";
import { buildSpawnSchedule, LAST_SPAWN_TIME, waveRoster, previewRoster } from "./waveGenerator.js";

import { Zombie } from "../entities/Zombie.js";
import { updateUI } from "../ui/hud.js";
import { hideWavePreview, showWavePreview, showWaveRewards, showWaveDefeat } from "../ui/wavePreviewUI.js";
import { playSFX } from "./soundSystem.js";
import { showToast } from "../ui/toast.js";
import { clearHealerPulses, resetRebuildAssist } from "./survival.js";

let onChallengeEnd;
export function initWaveController(handleChallengeEnd) {
  onChallengeEnd = handleChallengeEnd;
}
let runId = 0;
const AUTO_PLAY_DELAY = 3;

export function cancelAutoPlay() {
  state.autoPlay = false;
  state.autoPlayRemaining = 0;
  state.wavePrepping = false;
  updateUI();
}

export function startAutoPlay() {
  if (!state.inBattle || !state.towers.length || state.wavePractice || state.settlementError || state.isGameOver) return;
  state.autoPlay = true;
  updateUI();
  // Enabling during combat only changes what happens after this wave settles.
  if (state.planning && !state.wavePrepping) return spawnWave();
}

function prepareAutoPlay() {
  if (!state.autoPlay || !state.towers.length) return;
  state.autoPlayRemaining = AUTO_PLAY_DELAY;
  state.wavePrepping = true;
}

// Called by the visible game loop, independent of combat speed. No wall-clock
// timer can start a wave behind a menu, in another field, or after cancellation.
export function advanceAutoPlay(elapsed) {
  if (!state.autoPlay || !state.wavePrepping || !state.planning || state.waveStarting ||
      state.waveCompleting || state.isGameOver || state.settlementError ||
      !state.inBattle || state.modalOpen || globalThis.document?.hidden) return;
  if (!state.towers.length) return cancelAutoPlay();
  if (!Number.isFinite(elapsed) || elapsed <= 0) return;
  state.autoPlayRemaining = Math.max(0, state.autoPlayRemaining - Math.min(elapsed, .1));
  if (state.autoPlayRemaining > 1e-9) return;
  // Consume the countdown before starting the asynchronous API transaction.
  state.autoPlayRemaining = 0;
  state.wavePrepping = false;
  return spawnWave();
}

export async function failWave(onDone, { reason = "all_down", finalCollapse } = {}) {
  if (state.isGameOver || state.waveCompleting || state.waveOutcome === "clear") return;
  if (state.waveOutcome !== "active" && state.waveOutcome !== reason) return;
  if (reason === "retreated") cancelAutoPlay();
  const field = state;
  state.waveOutcome = reason;
  state.isGameOver = true;
  const boss = state.waveBoss;
  const rangedLeft = state.zombies.some(z => z.hp > 0 && z.attackMode === "ranged");
  const deaths = state.waveTowerDeaths;
  const failedWave = state.wave;
  const pending = state.pendingSettlement?.kind === "fail" ? state.pendingSettlement : {
    kind: "fail", result: null,
    preview: state.currentWavePreview,
    summary: { wave: failedWave, reason, deaths, boss: boss && { hp: boss.hp, maxHp: boss.maxHp }, rangedLeft },
  };
  state.pendingSettlement = pending;
  if (reason !== "retreated") playSFX("fail");
  flushPlayTime();
  cancelWaveSpawns();
  clearHealerPulses();
  const currentRun = runId;
  let settled = false;
  state.settlementError = null;
  try {
    const settlement = pending.result
      ? { ...pending.result, state: await api.getState() }
      : api.failWave(field.encounterId);
    const [result] = await Promise.all([settlement, finalCollapse]);
    if (state !== field || currentRun !== runId) return;
    pending.result = result;
    pending.summary.loot = result.waveLoot;
    if (result.challengeFailed) {
      cancelAutoPlay();
      await onChallengeEnd(result.challengeFailed);
      return;
    }
    applyFullGameData(result.state);
    saveGame();
    settled = true;
  } catch (error) {
    if (state === field && currentRun === runId) {
      state.isGameOver = false;
      state.settlementError = error.message;
      showToast("ยังบันทึกผลไม่ได้ กดลองบันทึกผลอีกครั้ง");
      updateUI();
    }
  } finally {
    if (settled && state === field && currentRun === runId) {
      resetWave({ keepAutoPlay: true });
      if (!field.challengeSession) showWaveDefeat(pending.summary);
      if (state.autoPlay) prepareAutoPlay();
      showWavePreview();
      updateUI();
      onDone?.();
    }
  }
}

export function cancelWaveSpawns() {
  runId++;
  state.waveRunId = runId;
  state.spawnQueue = [];
  state.spawnCursor = 0;
  state.spawnElapsed = 0;
  clearTimeout(state.spawnTimer);
  state.spawnTimer = null;
  state.waveStarting = false;
  state.zombiesPendingSpawn = 0;
  state.autoPlayRemaining = 0;
  state.wavePrepping = false;
}

export function refreshPlanningPreview() {
  if (!state.planning || state.waveStarting || state.waveCompleting || state.settlementError) return;
  state.nextWavePreview = previewRoster(waveRoster(state.wave, state.challengeSession));
  if (state.inBattle) showWavePreview();
}

export function resetWave({ keepAutoPlay = false, keepZombieDeaths = false } = {}) {
  state.autoPlay = keepAutoPlay && state.autoPlay;
  hideWavePreview();
  cancelWaveSpawns();
  state.nextWavePreview = previewRoster(waveRoster(state.wave, state.challengeSession));
  state.currentWavePreview = [];
  state.wavePractice = false;
  state.wavePrepping = false;
  state.waveCompleting = false;
  state.bullets.length = 0;
  state.zombieProjectiles.length = 0;
  state.zombies.length = 0;
  state.fireWalls.length = 0;
  state.focusedZombie = null;
  state.zombiesTotalThisWave = 0;
  state.waveBoss = null;
  clearHealerPulses();
  for (const tower of state.towers) {
    resetRebuildAssist(tower);
    tower.barrier = null;
    tower.poison = null;
    tower.dead = false;
    tower.destroying = false;
    tower.destroyAnim = 0;
    tower.respawnDelay = 0;
    tower.waitingRespawn = false;
    tower.respawnProgress = 1;
    tower.spawnAnim = 1;
    tower.fireAnim = 0;
    tower.healFx = 0;
    tower.shotIndex = -1;
    tower.hp = tower.maxHp;
    tower.cooldown = 0;
    tower.angle = tower.spawnAngle;
  }
  state.waveOutcome = null;
  state.waveTimeLeft = state.challengeSession?.timeLimitSeconds ?? null;
  state.waveElapsed = 0;
  state.simulationAccumulator = 0;
  state.combatProgress = null;
  state.battleStalled = false;
  state.settlementError = null;
  state.pendingSettlement = null;
  for (const key of ["particles", "rings", "blood", "stains", "damage"]) state.effects[key].length = 0;
  if (!keepZombieDeaths) {
    state.effects.zombieDeaths.length = 0;
    state.poisonPools.length = 0;
  }
  state.effects.shake = 0;
  state.isGameOver = false;
  state.planning = true;
  state.lastTime = performance.now();
  updateUI();
}

export async function spawnWave({ practice = false, practiceStage } = {}) {
  if (!state.planning || state.waveStarting || state.waveCompleting || !state.towers.length) return;
  state.effects.zombieDeaths.length = 0;
  state.poisonPools.length = 0;
  state.fireWalls.length = 0;
  if (practice) cancelAutoPlay();
  cancelWaveSpawns();
  state.waveBoss = null;
  state.waveTowerDeaths = 0;
  const currentRun = runId;
  const field = state;
  state.zombiesTotalThisWave = 0;
  hideWavePreview();
  state.planning = false;
  state.wavePrepping = false;
  state.waveStarting = true;
  state.wavePractice = practice;
  state.waveOutcome = null;
  state.waveElapsed = 0;
  state.simulationAccumulator = 0;
  state.combatProgress = null;
  state.battleStalled = false;
  state.settlementError = null;
  state.pendingSettlement = null;
  clearHealerPulses();
  state.waveTimeLeft = state.challengeSession?.timeLimitSeconds ?? null;
  try {
    flushPlayTime();
    const data = await api.startWave({ practice, practiceStage, generation: field.savedTeams?.generation });
    if (field !== state || currentRun !== runId) return;
    if (data.state && !data.challengeSession) applyFullGameData(data.state);
    state.encounterId = data.encounterId;
    state.wave = data.wave;
    state.currentWavePreview = previewRoster(data.enemies);
    state.challengeSession = data.challengeSession || null;
    const deadline = state.challengeSession?.timeLimitSeconds;
    const lastSpawn = deadline ? Math.min(LAST_SPAWN_TIME, deadline - 10) : LAST_SPAWN_TIME;
    state.spawnQueue = buildSpawnSchedule(data.wave, data.enemies, lastSpawn);
    state.spawnElapsed = 0;
    state.spawnCursor = 0;
    state.zombiesTotalThisWave = state.spawnQueue.length;
    state.zombiesPendingSpawn = state.spawnQueue.length;
    state.waveTimeLeft = deadline ?? null;
    state.waveOutcome = "active";
    state.waveStarting = false;
    playSFX("waveStart");
    updateUI();
  } catch (error) {
    if (field !== state || currentRun !== runId) return;
    resetWave();
    showWavePreview();
    showToast(error.message);
  }
}

// Spawning, movement and reconstruction all use the fixed simulation clock.
export function advanceSpawns(dt) {
  const queue = state.spawnQueue;
  if (!queue.length || state.waveOutcome !== "active" || !Number.isFinite(dt) || dt <= 0) return;
  state.spawnElapsed += dt;
  // The roster cursor is the only source of consumption. A UI pending-count
  // update can never move the cursor backwards and replay a released batch.
  while (state.spawnCursor < queue.length && queue[state.spawnCursor].at <= state.spawnElapsed + 1e-9) {
    const { enemy, groupIndex, ordinal } = queue[state.spawnCursor];
    const zombie = new Zombie(enemy.type, enemy.hp, enemy.speed, enemy.damage, 0, !!enemy.isBoss,
      enemy.attackMode || "melee", enemy.armor || 0, groupIndex, enemy.regenPercent || 0, enemy.key || null);
    zombie.rewardOrdinal = ordinal;
    zombie.encounterId = state.encounterId;
    state.zombies.push(zombie);
    state.spawnCursor++;
    state.zombiesPendingSpawn = queue.length - state.spawnCursor;
    if (enemy.isBoss) {
      state.waveBoss = zombie;
      playSFX("boss");
    }
  }
  state.zombiesPendingSpawn = queue.length - state.spawnCursor;
  if (!state.zombiesPendingSpawn) state.spawnQueue = [];
}

export async function completeWaveOnServer(onDone) {
  if (state.isGameOver || state.waveCompleting || !["active", "clear"].includes(state.waveOutcome)) return;
  const field = state;
  const currentRun = runId;
  state.waveOutcome = "clear";
  state.waveCompleting = true;
  state.settlementError = null;
  clearHealerPulses();
  const pending = state.pendingSettlement?.kind === "clear" ? state.pendingSettlement : { kind: "clear", result: null };
  state.pendingSettlement = pending;
  try {
    flushPlayTime();
    const result = pending.result
      ? { ...pending.result, state: await api.getState() }
      : await api.completeWave(field.encounterId);
    if (state !== field || currentRun !== runId || state.waveOutcome !== "clear") return;
    if (!pending.result) playSFX("success");
    pending.result = result;
    if (result.challengeCompleted) {
      cancelAutoPlay();
      await onChallengeEnd(result.challengeCompleted);
      return;
    }
    applyFullGameData(result.state);
    // Keep the authoritative result cached until the client mirror is saved.
    // Retrying a failed mirror write must never award or settle this wave again.
    saveGame();
    // Repair and settle completely before a new three-second briefing begins.
    resetWave({ keepAutoPlay: !result.practice, keepZombieDeaths: true });
    state.nextWavePreview = result.nextWavePreview || [];
    prepareAutoPlay();
    showWaveRewards({
      wave: result.completedWave, loot: result.waveLoot, bonus: result.firstClearDiamonds + result.repeatDiamonds,
      supplies: [result.supplyTower, result.armorSupplyGranted && "soldier", result.airSupplyGranted && "rapid", ...Array(result.healerSupplyGranted || 0).fill("healer")].filter(Boolean),
      challengeClear: result.challengeCleared, moduleParts: result.moduleParts, firstClearGold: result.firstClearGold,
    });
    if (result.armorSupplyGranted) showToast("ได้รับป้อมทหาร 1 ตัว วางรับมือซอมบี้เกราะในเวฟ 8");
    if (result.airSupplyGranted) showToast("ได้รับป้อมยิงเร็ว 1 ตัว จัดป้อมยิงอากาศก่อนเริ่มเวฟ 12");
    if (result.healerSupplyGranted) showToast(`ได้รับป้อมฮีล ${result.healerSupplyGranted} ตัว · รักษา HP และช่วยเติมหลอดฟื้นป้อม`);
    showWavePreview();
    await onDone?.(result);
    updateUI();
  } catch (error) {
    if (state !== field || currentRun !== runId) return;
    state.waveCompleting = false;
    state.settlementError = error.message;
    showToast("ยังบันทึกผลไม่ได้ กดลองบันทึกผลอีกครั้ง");
    updateUI();
  }
}

export function retryWaveResult() {
  const onlineRetry = retryOnlineBattle();
  if (onlineRetry) return onlineRetry.catch(error => { showToast(error.message); updateUI(); });
  if (!state.settlementError) return;
  return state.waveOutcome === "clear"
    ? completeWaveOnServer()
    : failWave(undefined, { reason: state.waveOutcome });
}

