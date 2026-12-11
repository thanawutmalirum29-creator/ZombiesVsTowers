import { state, SIMULATION_STEP } from "./state.js";
import { onlineBattleActive, advanceOnlineBattle } from "../services/battleBridge.js";
import { isOnlineMode } from "../services/onlineTransport.js";
import { canvasRef } from "./canvasRef.js";
import { recordPlayTime } from "./playTime.js";
import { getBattleSpeed } from "../systems/playerData.js";
import { createFrameClock } from "./frameClock.js";
import { advanceCombatStep, updateProjectiles } from "../systems/combatStep.js";
export { updateProjectiles };
import { drawZombiesLayer } from "../systems/zombieRuntime.js";
import { agePoisonPools } from "../systems/brutePoison.js";
import { drawPoisonPools, drawPoisonBursts } from "../render/brutePoison.js";
import { drawFireWalls } from "../render/elementalEffects.js";
import { advanceZombieDeaths, drawZombieDeaths } from "../render/zombieDeaths.js";
import { updateBlood } from "../systems/bloodSystem.js";
import { updateDamagePopups, drawDamagePopups } from "../systems/damageSystem.js";
import { drawMapTheme } from "../render/mapThemes.js";
import { advanceSpawns, advanceAutoPlay, failWave, completeWaveOnServer } from "../systems/waveController.js";
import { updateUI } from "../ui/hud.js";
import { refreshMechanicTips } from "../ui/mechanicTipUI.js";
import { updateVFX, drawVFX, getScreenShake } from "../systems/vfxSystem.js";

let nextHudUpdate = 0;

// Capture clock methods before gameplay starts. The live loop never consumes
// a writable developer multiplier or the externally supplied RAF timestamp.
const monotonicNow = performance.now.bind(performance);
const wallNow = Date.now.bind(Date);
const fieldClock = createFrameClock();
let clockField, lastFrameStamp, loopStarted = false, reducedMotion;

export function startGameLoop() {
  if (loopStarted) return;
  loopStarted = true;
  reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
  state.lastTime = monotonicNow();
  requestAnimationFrame(frame);
}

function drawSlots(ctx) {
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "bold 11px monospace";
  const full = state.towers.length >= state.towerLimit;
  for (const slot of state.buildSlots) {
    if (full && !slot.occupied) continue;
    const { x, y } = slot;
    ctx.fillStyle = slot.occupied ? "#232d22cb" : "#1d2a20eb";
    ctx.fillRect(x - 21, y - 21, 42, 42);
    ctx.strokeStyle = slot.occupied ? "#71835d" : "#95b26c";
    ctx.lineWidth = 2;
    ctx.strokeRect(x - 21, y - 21, 42, 42);
    if (!slot.occupied) {
      ctx.fillStyle = "#bbd288";
      ctx.fillRect(x - 6, y - 2, 12, 3);
      ctx.fillRect(x - 1, y - 7, 3, 13);
      ctx.fillStyle = "#dce7d3";
      ctx.fillText(String(slot.index + 1).padStart(2, "0"), x, y + 30);
    }
  }
  ctx.restore();
}

// Synchronous initial paint: no wave timers, spawns, or simulation updates.
export function drawInitialBattlefield(towers = state.towers, effectLead = 0) {
  const { canvas, ctx } = canvasRef;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  try {
    drawMapTheme();
    drawSlots(ctx);
    drawPoisonPools(ctx, state.poisonPools, effectLead);
    if (!state.planning) drawFireWalls(ctx, state.fireWalls, state.waveElapsed);
    for (const tower of towers) tower.draw(ctx);
    if (!state.planning) {
      drawZombiesLayer();
      for (const projectile of [...state.bullets, ...state.zombieProjectiles]) projectile.draw(ctx);
    }
    drawPoisonBursts(ctx, state.poisonPools, effectLead);
  } finally {
    ctx.restore();
  }
}

// On an all-down loss the simulation stops on the lethal hit. Finish the
// falling heads on the frozen field while the usual settlement is in flight.
function playFinalCollapse() {
  const field = state;
  if (!canvasRef.ctx || !field.inBattle || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const remaining = field.towers.map(tower => tower.destroying ? tower.destroyAnim : 0);
  const duration = Math.max(0, ...remaining);
  if (!duration) return;
  const poses = field.towers.map(tower => tower.destroying ? Object.create(tower) : tower);
  const started = performance.now();
  const speed = getBattleSpeed();
  return new Promise(resolve => {
    let request, timeout;
    const finish = () => {
      cancelAnimationFrame(request);
      clearTimeout(timeout);
      document.removeEventListener("visibilitychange", finish);
      resolve();
    };
    const draw = now => {
      if (state !== field || !field.inBattle || !field.isGameOver || field.modalOpen) return finish();
      const elapsed = (now - started) / 1000 * speed;
      poses.forEach((pose, i) => {
        if (remaining[i]) pose.destroyAnim = Math.max(0, remaining[i] - elapsed);
      });
      drawInitialBattlefield(poses, elapsed);
      if (elapsed >= duration) finish();
      else request = requestAnimationFrame(draw);
    };
    timeout = setTimeout(finish, duration * 1000 / speed + 50);
    document.addEventListener("visibilitychange", finish, { once: true });
    request = requestAnimationFrame(draw);
  });
}

// This is a diagnostic only. No progress threshold can defeat the player.
function trackCombatProgress() {
  if (state.zombiesPendingSpawn || !state.zombies.length) {
    state.combatProgress = null;
    state.battleStalled = false;
    return;
  }
  const hp = state.zombies.reduce((total, z) => total + Math.max(0, z.hp), 0);
  const previous = state.combatProgress;
  if (!previous || previous.count !== state.zombies.length || hp < previous.hp - 1) {
    state.combatProgress = { count: state.zombies.length, hp, at: state.waveElapsed };
    state.battleStalled = false;
  } else {
    state.battleStalled = state.waveElapsed - previous.at >= 20;
  }
}

// Both normal and accelerated play execute exactly the same 1/60-second combat steps.
export function advanceBattleSimulation(elapsed) {
  if (isOnlineMode()) return onlineBattleActive() ? advanceOnlineBattle(elapsed) : 0;
  if (state.planning || state.waveStarting || state.waveCompleting || state.isGameOver || state.waveOutcome !== "active") return 0;
  if (!Number.isFinite(elapsed) || elapsed <= 0) return 0;
  const seconds = Math.min(elapsed, .1);
  recordPlayTime(seconds);
  const deadline = state.challengeSession?.waveDeadline;
  state.waveTimeLeft = deadline == null ? null : Math.max(0, deadline - state.totalPlayTime);
  if (deadline != null && state.waveTimeLeft <= 0) {
    failWave(undefined, { reason: "timeout" });
    return 0;
  }
  // Never accept a large preloaded accumulator as elapsed combat time.
  const remainder = state.simulationAccumulator;
  state.simulationAccumulator = (Number.isFinite(remainder) && remainder >= 0 && remainder < SIMULATION_STEP ? remainder : 0) + seconds * getBattleSpeed();
  let simulated = 0, ticks = 0;
  while (state.simulationAccumulator + 1e-9 >= SIMULATION_STEP && ticks++ < 12) {
    state.simulationAccumulator = Math.max(0, state.simulationAccumulator - SIMULATION_STEP);
    state.waveElapsed += SIMULATION_STEP;
    advanceSpawns(SIMULATION_STEP);
    const { status } = advanceCombatStep(SIMULATION_STEP);
    simulated += SIMULATION_STEP;
    if (status === "all_down") {
      failWave(undefined, { reason: "all_down", finalCollapse: playFinalCollapse() });
      break;
    }
    if (status === "clear") {
      completeWaveOnServer();
      break;
    }
  }
  trackCombatProgress();
  return simulated;
}

function frame() {
  requestAnimationFrame(frame);
  const time = monotonicNow();
  const paused = !state.inBattle || document.hidden || state.modalOpen || state.isGameOver;
  // Switching fields, closing menus, a visibility change or settlement
  // resets the baseline rather than spending time while the game was paused.
  if (state !== clockField || state.lastTime !== lastFrameStamp || paused) fieldClock.reset();
  clockField = state;
  state.lastTime = lastFrameStamp = time;
  const elapsed = fieldClock.sample(time, wallNow());
  if (paused) return;
  advanceAutoPlay(elapsed);
  const { canvas, ctx } = canvasRef;
  const dt = advanceBattleSimulation(elapsed);
  // Visual tails can finish during the briefing without applying combat damage.
  if (!dt && (state.planning || state.waveOutcome === "clear")) {
    const visualDt = Math.min(elapsed, .1) * getBattleSpeed();
    advanceZombieDeaths(state.effects.zombieDeaths, visualDt);
    agePoisonPools(state.poisonPools, visualDt);
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  const shake = reducedMotion?.matches ? 0 : getScreenShake();
  if (shake > 0) ctx.translate((Math.random() - .5) * shake, (Math.random() - .5) * shake);
  drawMapTheme();
  drawSlots(ctx);
  drawPoisonPools(ctx, state.poisonPools);
  if (!state.planning) drawFireWalls(ctx, state.fireWalls, state.waveElapsed);
  for (const tower of state.towers) {
    tower.draw(ctx);
  }
  if (!state.planning) {
    updateVFX(dt);
    updateBlood(dt, ctx);
    drawZombiesLayer();
    drawPoisonBursts(ctx, state.poisonPools);
    updateDamagePopups(dt);
    drawDamagePopups(ctx);
    for (const group of [state.zombieProjectiles, state.bullets]) {
      for (const projectile of group) projectile.draw(ctx);
    }
    drawVFX(ctx);
  } else {
    drawZombieDeaths(ctx, state.effects.zombieDeaths, false);
    drawZombieDeaths(ctx, state.effects.zombieDeaths, true);
    drawPoisonBursts(ctx, state.poisonPools);
  }
  ctx.restore();
  if (time >= nextHudUpdate) {
    nextHudUpdate = time + 120;
    updateUI();
    if (!state.challengeSession) refreshMechanicTips();
  }
}
