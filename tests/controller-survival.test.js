import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { api } from "../scr/systems/api.js";
import { state, buildSlotLayout, useChallengeField } from "../scr/core/state.js";
import { recordPlayTime } from "../scr/core/playTime.js";
import { playerData, setBattleSpeed } from "../scr/systems/playerData.js";

// Reuse the shared in-memory storage when the full Node suite runs without test
// isolation. This file can also run independently.
if (!globalThis.localStorage) {
  const saved = new Map();
  globalThis.localStorage = {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, String(value)),
    removeItem: key => saved.delete(key),
  };
}
const { applyFullGameData } = await import("../scr/systems/saveSystem.js");
const { advanceCombatStep } = await import("../scr/systems/combatStep.js");
const { spawnWave, resetWave, completeWaveOnServer, failWave, retryWaveResult,
  startAutoPlay, cancelAutoPlay, advanceAutoPlay, initWaveController } =
  await import("../scr/systems/waveController.js");

describe("wave settlement and continuous play", () => {
beforeEach(async t => {
  // No browser is needed for the toast emitted by a failed persistence attempt.
  const toast = {
    style: { setProperty() {} }, classList: { add() {}, remove() {} },
    textContent: "", insertAdjacentHTML() {},
  };
  const previousDocument = globalThis.document;
  if (!previousDocument) globalThis.document = { getElementById: () => toast };
  t.after(() => { if (!previousDocument) delete globalThis.document; });
  t.mock.method(globalThis, "setTimeout", callback => { callback(); return 0; });

  localStorage.removeItem("tvz_local_player");
  localStorage.removeItem("tvz_fullsave");
  Object.assign(state, {
    towers: [], zombies: [], bullets: [], zombieProjectiles: [],
    buildSlots: buildSlotLayout(), selectedTower: null, unrecordedPlayTime: 0,
    inBattle: true, modalOpen: false,
  });
  applyFullGameData(await api.getState({ restartWave: true }));
  resetWave();
  for (const slot of [0, 1]) applyFullGameData((await api.placeTower("normal", slot)).state);
  await spawnWave();
  assert.equal(state.waveOutcome, "active");
});

function savedRow() {
  return JSON.parse(localStorage.getItem("tvz_local_player"));
}

function freezeAtTerminal(outcome) {
  state.waveOutcome = outcome;
  Object.assign(state.towers[0], {
    hp: 37, dead: false, destroying: false, respawnProgress: 1, cooldown: .7,
    barrier: { capacity: 10, remaining: 3, timeLeft: .6 },
  });
  Object.assign(state.towers[1], {
    hp: 89.1, maxHp: 90, dead: true, destroying: false,
    waitingRespawn: false, respawnProgress: .99, rebuildAssistUsed: .48,
  });
  if (outcome === "all_down") Object.assign(state.towers[0], { hp: 0, destroying: true });
}

function assertFrozen(outcome) {
  assert.equal(state.waveOutcome, outcome);
  assert.equal(state.planning, false, "a failed save must not expose a fresh planning phase");
  assert.ok(state.settlementError, "the failed result remains visibly retryable");
  const tower = state.towers[1];
  const snapshot = [tower.hp, tower.dead, tower.respawnProgress, tower.rebuildAssistUsed];
  assert.equal(advanceCombatStep(10).status, outcome);
  assert.deepEqual([tower.hp, tower.dead, tower.respawnProgress, tower.rebuildAssistUsed], snapshot,
    "pending terminal results cannot advance recovery or healing");
}

function assertPrepared() {
  assert.equal(state.planning, true);
  assert.equal(state.waveOutcome, null);
  assert.equal(state.settlementError, null);
  assert.equal(state.pendingSettlement, null);
  assert.equal(savedRow().active_wave, null);
  for (const tower of state.towers) {
    assert.equal(tower.hp, tower.maxHp);
    assert.equal(tower.barrier, null);
    assert.equal(tower.dead, false);
    assert.equal(tower.destroying, false);
    assert.equal(tower.respawnProgress, 1);
    assert.equal(tower.rebuildAssistUsed, 0);
  }
}

for (const [kind, outcome, method] of [
  ["clear", "clear", "completeWave"],
  ["fail", "all_down", "failWave"],
]) {
  test(`${kind}: a rejected result stays frozen and retries without stranding an active saved wave`, async t => {
    freezeAtTerminal(outcome);
    const original = api[method];
    let attempts = 0;
    t.mock.method(api, method, async (...args) => {
      if (++attempts === 1) throw new Error(`Temporary ${kind} persistence failure`);
      return original(...args);
    });
    if (kind === "clear") await completeWaveOnServer();
    else await failWave();
    assertFrozen(outcome);
    assert.ok(savedRow().active_wave, "the rejected API did not write a terminal result");

    await retryWaveResult();
    assertPrepared();
    assert.equal(attempts, 2);
    assert.equal(savedRow().wave, kind === "clear" ? 2 : 1);
    const settled = localStorage.getItem("tvz_local_player");
    await retryWaveResult();
    assert.equal(attempts, 2, "retry cannot commit the same terminal result twice");
    assert.equal(localStorage.getItem("tvz_local_player"), settled);
  });

  test(`${kind}: a primary commit followed by a failed mirror save reuses the cached result`, async t => {
    freezeAtTerminal(outcome);
    const original = api[method];
    let attempts = 0;
    t.mock.method(api, method, async (...args) => {
      attempts++;
      return original(...args);
    });
    const write = localStorage.setItem.bind(localStorage);
    let mirrorAttempts = 0;
    t.mock.method(localStorage, "setItem", (key, value) => {
      if (key === "tvz_fullsave" && ++mirrorAttempts === 1) {
        throw new Error(`Temporary ${kind} mirror failure`);
      }
      return write(key, value);
    });

    if (kind === "clear") await completeWaveOnServer();
    else await failWave();
    assertFrozen(outcome);
    assert.equal(savedRow().active_wave, null, "the primary API transaction already committed");
    assert.equal(state.pendingSettlement?.kind, kind);
    assert.ok(state.pendingSettlement?.result);
    const committed = localStorage.getItem("tvz_local_player");

    await retryWaveResult();
    assertPrepared();
    assert.equal(attempts, 1, "mirror retry must not repeat the completed API transaction");
    assert.equal(mirrorAttempts, 2);
    assert.equal(localStorage.getItem("tvz_local_player"), committed,
      "retry must preserve the already-bankable rewards and wave exactly");
    assert.equal(savedRow().wave, kind === "clear" ? 2 : 1);
  });

  test(`${kind}: cached retry keeps inventory and upgrades purchased after the primary commit`, async t => {
    freezeAtTerminal(outcome);
    const original = api[method];
    let attempts = 0;
    t.mock.method(api, method, async (...args) => {
      attempts++;
      return original(...args);
    });
    const write = localStorage.setItem.bind(localStorage);
    let failedMirror = false;
    t.mock.method(localStorage, "setItem", (key, value) => {
      if (key === "tvz_fullsave" && !failedMirror) {
        failedMirror = true;
        throw new Error(`Temporary ${kind} mirror failure before shopping`);
      }
      return write(key, value);
    });
    if (kind === "clear") await completeWaveOnServer();
    else await failWave();
    assertFrozen(outcome);

    // Inventory actions remain available outside the frozen field. The primary
    // wave already ended, so the local API also permits its next preparation's
    // upgrades. Retrying must not reapply the older cached wallet/roster snapshot.
    const wallet = savedRow();
    wallet.blueprints.normal = 12;
    localStorage.setItem("tvz_local_player", JSON.stringify(wallet));
    applyFullGameData((await api.craftTower("normal")).state);
    const changed = (await api.upgradeTower(0)).state;
    applyFullGameData(changed);
    const money = changed.money;
    const inventory = { ...changed.towerInventory };
    const level = changed.placedTowers.find(tower => tower.slotIndex === 0).level;

    await retryWaveResult();
    assertPrepared();
    assert.equal(attempts, 1, "reconciliation does not repeat the terminal API transaction");
    assert.equal(state.money, money);
    assert.deepEqual(state.towerInventory, inventory);
    assert.equal(state.towers.find(tower => tower.slot.index === 0).level, level);
    assert.equal(savedRow().money, money);
    assert.deepEqual(savedRow().tower_inventory, inventory);
    const mirror = JSON.parse(localStorage.getItem("tvz_fullsave"));
    assert.equal(mirror.money, money);
    assert.deepEqual(mirror.towerInventory, inventory);
  });
}

async function tickAuto(seconds) {
  // Frame-sized input exercises the same unscaled countdown as the live loop.
  for (let i = 0; i < Math.round(seconds * 100); i++) await advanceAutoPlay(.01);
}

test("continuous waves show their actual roster for three unscaled seconds and keep advancing", async t => {
  const originalStart = api.startWave;
  let starts = 0;
  t.mock.method(api, "startWave", async (...args) => {
    starts++;
    return originalStart(...args);
  });
  await startAutoPlay();
  assert.equal(state.autoPlay, true);
  assert.equal(starts, 0, "enabling during combat does not restart the current wave");

  const previousLevel = playerData.prestigeLevel, previousSpeed = playerData.settings.gameSpeed;
  const earned = savedRow();
  earned.prestige_level = 1;
  localStorage.setItem("tvz_local_player", JSON.stringify(earned));
  applyFullGameData(await api.getState());
  const previousSave = localStorage.getItem("tvz_player");
  t.after(() => {
    playerData.prestigeLevel = previousLevel;
    playerData.settings.gameSpeed = previousSpeed;
    if (previousSave == null) localStorage.removeItem("tvz_player");
    else localStorage.setItem("tvz_player", previousSave);
  });
  for (const speed of [1, 2]) {
    assert.equal(setBattleSpeed(speed), true);
    const completed = state.wave;
    await completeWaveOnServer();
    const expectedEnemies = structuredClone(state.nextWavePreview);
    assert.equal(state.wave, completed + 1);
    assert.equal(state.autoPlayRemaining, 3);
    assert.equal(state.wavePrepping, true);
    assert.ok(expectedEnemies.length);
    const before = starts;
    await tickAuto(2.99);
    assert.equal(starts, before, "no wave may begin before the full briefing");
    assert.equal(savedRow().active_wave, null);
    await tickAuto(.01);
    assert.equal(starts, before + 1);
    assert.equal(state.waveOutcome, "active");
    assert.equal(state.wavePrepping, false);
    assert.deepEqual(savedRow().active_wave.enemies.map(e => ({
      key: e.key, count: e.count, isBoss: !!e.isBoss, armored: e.armor > 0,
    })), expectedEnemies.map(e => ({
      key: e.key, count: e.count, isBoss: !!e.isBoss, armored: !!e.armored,
    })), "the next battle must match the displayed briefing");
  }
});

test("cancel at the deadline and during combat leaves no queued automatic start", async () => {
  await startAutoPlay();
  await completeWaveOnServer();
  await tickAuto(2.99);
  cancelAutoPlay();
  await tickAuto(10);
  assert.equal(state.autoPlay, false);
  assert.equal(state.wavePrepping, false);
  assert.equal(state.planning, true);
  assert.equal(savedRow().active_wave, null);

  await startAutoPlay();
  assert.equal(state.waveOutcome, "active");
  cancelAutoPlay();
  assert.equal(state.waveOutcome, "active", "cancelling automatic play does not withdraw the army");
  await completeWaveOnServer();
  await tickAuto(10);
  assert.equal(state.planning, true);
  assert.equal(state.wavePrepping, false);
  assert.equal(savedRow().active_wave, null);
});

test("menus, an inactive field and hidden tabs preserve the briefing clock", async () => {
  await startAutoPlay();
  await completeWaveOnServer();
  await tickAuto(1);
  const remaining = state.autoPlayRemaining;
  for (const [object, property, paused, resumed] of [
    [state, "modalOpen", true, false],
    [state, "inBattle", false, true],
    [document, "hidden", true, false],
  ]) {
    object[property] = paused;
    await tickAuto(5);
    assert.equal(state.autoPlayRemaining, remaining, `${property} must pause the countdown`);
    assert.equal(savedRow().active_wave, null);
    object[property] = resumed;
  }
  await tickAuto(2);
  assert.equal(state.waveOutcome, "active");
});

test("a delayed wave start is issued once and cancellation survives its response", async t => {
  await startAutoPlay();
  await completeWaveOnServer();
  const originalStart = api.startWave;
  let starts = 0;
  let release;
  t.mock.method(api, "startWave", async (...args) => {
    starts++;
    const result = await originalStart(...args);
    await new Promise(resolve => { release = resolve; });
    return result;
  });
  // Do not await the final frame: the start deliberately remains in flight.
  await tickAuto(2.99);
  advanceAutoPlay(.01);
  await Promise.resolve();
  assert.equal(starts, 1);
  assert.equal(state.waveStarting, true);
  await tickAuto(5);
  assert.equal(starts, 1);
  cancelAutoPlay();
  release();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(state.waveOutcome, "active");
  assert.equal(state.autoPlay, false);
  await completeWaveOnServer();
  await tickAuto(5);
  assert.equal(starts, 1, "late responses cannot re-enable cancelled play");
});

test("defeat retries the same roster and retreat stops the automatic session", async () => {
  const initialWave = state.wave;
  const initialEnemies = savedRow().active_wave.enemies.map(e => [e.key, e.count]);
  await startAutoPlay();
  await failWave();
  assert.equal(state.wave, initialWave);
  assert.equal(state.wavePrepping, true);
  assert.deepEqual(state.nextWavePreview.map(e => [e.key, e.count]), initialEnemies);
  await tickAuto(3);
  assert.equal(state.waveOutcome, "active");
  assert.equal(savedRow().active_wave.wave, initialWave);
  await failWave(undefined, { reason: "retreated" });
  await tickAuto(5);
  assert.equal(state.autoPlay, false);
  assert.equal(state.wavePrepping, false);
  assert.equal(savedRow().active_wave, null);
});

for (const [kind, method] of [["clear", "completeWave"], ["fail", "failWave"]]) {
  test(`${kind}: automatic progression waits for a successful save retry`, async t => {
    await startAutoPlay();
    const original = api[method];
    let settlements = 0;
    t.mock.method(api, method, async (...args) => {
      settlements++;
      return original(...args);
    });
    const write = localStorage.setItem.bind(localStorage);
    let failed = false;
    t.mock.method(localStorage, "setItem", (key, value) => {
      if (key === "tvz_fullsave" && !failed) {
        failed = true;
        throw new Error("Mirror temporarily unavailable");
      }
      return write(key, value);
    });
    if (kind === "clear") await completeWaveOnServer();
    else await failWave();
    assert.ok(state.settlementError);
    assert.equal(state.wavePrepping, false);
    await tickAuto(5);
    assert.equal(savedRow().active_wave, null);
    await retryWaveResult();
    assert.equal(settlements, 1, "retry uses the already committed settlement");
    assert.equal(state.wavePrepping, true);
    assert.equal(state.autoPlayRemaining, 3);
    await tickAuto(3);
    assert.equal(state.waveOutcome, "active");
    assert.equal(savedRow().active_wave.wave, kind === "clear" ? 2 : 1);
  });
}

test("practice remains a single explicit run and reset discards automatic progression", async () => {
  await failWave();
  const row = savedRow();
  row.wave = row.best_wave = 12;
  localStorage.setItem("tvz_local_player", JSON.stringify(row));
  applyFullGameData(await api.getState());
  state.autoPlay = true;
  await spawnWave({ practice: true });
  assert.equal(state.autoPlay, false);
  assert.equal(savedRow().active_wave.practice, true);
  await startAutoPlay();
  assert.equal(state.autoPlay, false, "a practice run cannot arm campaign continuation");
  await failWave();
  await tickAuto(5);
  assert.equal(state.wave, 12);
  assert.equal(state.wavePrepping, false);
  assert.equal(savedRow().active_wave, null);
  await spawnWave({ practice: true });
  await completeWaveOnServer();
  await tickAuto(5);
  assert.equal(state.wave, 12);
  assert.equal(state.planning, true);
  assert.equal(savedRow().active_wave, null);

  await startAutoPlay();
  await completeWaveOnServer();
  assert.equal(state.wavePrepping, true);
  resetWave();
  await tickAuto(5);
  assert.equal(state.autoPlay, false);
  assert.equal(state.wavePrepping, false);
  assert.equal(savedRow().active_wave, null);
});

test("a Speedrun briefing preserves its full deadline and a terminal challenge cannot resume", async t => {
  await failWave(undefined, { reason: "retreated" });
  const campaign = state;
  const campaignWave = campaign.wave;
  const started = await api.startChallenge("speedrun");
  useChallengeField(true);
  applyFullGameData(started.state);
  resetWave();
  state.inBattle = true;
  const challenge = state;
  const ended = [];
  initWaveController(async summary => {
    ended.push(summary);
    const result = await api.exitChallenge();
    useChallengeField(false);
    applyFullGameData(result.state);
    resetWave();
  });
  t.after(async () => {
    await api.exitChallenge();
    useChallengeField(false);
    resetWave();
    initWaveController(undefined);
  });
  applyFullGameData((await api.placeTower("normal", 0)).state);
  await startAutoPlay();
  recordPlayTime(5);
  await completeWaveOnServer();
  assert.equal(state.wave, 2);
  assert.equal(state.challengeSession.wavesCompleted, 1);
  assert.equal(state.wavePrepping, true);
  assert.equal(state.challengeSession.waveDeadline, null);
  const played = state.totalPlayTime;
  await tickAuto(2.99);
  assert.equal(state.totalPlayTime, played, "reading the briefing does not spend challenge time");
  assert.equal(state.challengeSession.waveDeadline, null);
  await tickAuto(.01);
  assert.equal(state.waveOutcome, "active");
  assert.equal(state.totalPlayTime, played);
  assert.equal(state.challengeSession.waveDeadline - state.totalPlayTime,
    state.challengeSession.timeLimitSeconds, "the automatic start grants the complete next-wave deadline");

  await failWave();
  assert.equal(ended.length, 1);
  assert.equal(ended[0].success, false);
  assert.equal(challenge.autoPlay, false);
  assert.equal(challenge.wavePrepping, false);
  assert.equal(state, campaign);
  assert.equal(state.wave, campaignWave);
  await tickAuto(5);
  assert.equal(state.planning, true);
  assert.equal(state.autoPlay, false);
  assert.equal(savedRow().active_wave, null);
});
});
