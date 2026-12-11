import assert from "node:assert/strict";
import { test } from "node:test";
import { createGameService, createMemoryStorage } from "../scr/systems/gameService.js";
import { ROW_KEY, BACKUP_KEY, BALANCE_VERSION } from "../scr/systems/balanceSave.js";
import { GACHA_BACKUP_KEY } from "../scr/systems/gachaSave.js";
import { selectDailyQuests } from "../scr/data/dailyQuests.js";
import { killLoot } from "../scr/systems/lootEconomy.js";
import { TEAM_PRICES } from "../scr/systems/savedTeams.js";

const day = date => Date.parse(date + "T12:00:00Z");
function service(playerId, options = {}) {
  return createGameService({ playerId, authoritative: true, makeId: () => playerId + "-request",
    now: () => day("2026-12-11"), random: () => .5, ...options });
}
function seeded(playerId, fields, options = {}) {
  const initialState = service(playerId).exportState();
  Object.assign(initialState.campaign, fields);
  return service(playerId, { initialState, ...options });
}

test("concurrent account services isolate storage, identity, clock, quests and RNG", async () => {
  const [a, b] = [
    seeded("player-a", { wave: 10, best_wave: 10 }, { now: () => day("2026-12-11"), random: () => 0 }),
    seeded("player-b", { wave: 10, best_wave: 10 }, { now: () => day("2026-12-12"), random: () => .999 }),
  ];
  await Promise.all([a.api.renamePlayer("Alpha"), b.api.renamePlayer("Bravo")]);
  await Promise.all([a.api.claimDailyLogin(), b.api.claimDailyLogin()]);
  await Promise.all([a.api.placeTower("normal", 0), b.api.placeTower("normal", 1)]);
  const [ar, br] = await Promise.all([a.api.startWave(), b.api.startWave()]);
  assert.notEqual(ar.encounterId, br.encounterId);
  const [ak, bk] = await Promise.all([a.api.killZombie(0, 0), b.api.killZombie(0, 0)]);
  assert.equal(ak.rewardMoney, killLoot(ar.enemies[0], 10, {}, () => 0).money);
  assert.equal(bk.rewardMoney, killLoot(br.enemies[0], 10, {}, () => .999).money);
  assert.notEqual(ak.rewardMoney, bk.rewardMoney);
  assert.equal(ak.state.playerData.name, "Alpha");
  assert.equal(bk.state.playerData.name, "Bravo");
  assert.equal(ak.state.playerData.lastLoginDate, "2026-12-11");
  assert.equal(bk.state.playerData.lastLoginDate, "2026-12-12");
  for (const [instance, id, date] of [[a, "player-a", "2026-12-11"], [b, "player-b", "2026-12-12"]]) {
    assert.equal(instance.exportState().campaign.id, id);
    assert.deepEqual((await instance.api.getDailyQuests()).quests.map(q => q.id),
      selectDailyQuests(id, date).map(q => q.id));
  }
  await Promise.all([a.api.completeWave(), b.api.completeWave()]);
  assert.deepEqual(a.exportState().campaign.modules.offers[0].choices, ["payload", "loader", "hunter"]);
  assert.deepEqual(b.exportState().campaign.modules.offers[0].choices, ["optics", "plating", "hunter"]);
});

test("service restarts retain challenges and consumed loot without sharing campaign state", async () => {
  const original = service("player-challenge");
  await original.api.startChallenge("one_tower");
  await original.api.placeTower("normal", 0);
  const start = await original.api.startWave();
  const first = await original.api.killZombie(0, 0, start.encounterId);
  await original.api.heartbeat(5);
  const restarted = service("player-challenge", { initialState: original.exportState() });
  const duplicate = await restarted.api.killZombie(0, 0, start.encounterId);
  assert.equal(duplicate.rewardMoney, 0);
  assert.equal(duplicate.state.money, first.state.money);
  assert.equal(duplicate.state.totalPlayTime, 5);
  assert.equal(duplicate.state.playerData.challengeSession.id, "one_tower");
  const result = await restarted.api.completeWave(start.encounterId);
  assert.equal(result.challengeCleared.success, true);
  const after = restarted.exportState();
  assert.equal(after.campaign.challenge_progress.one_tower, 1);
  assert.equal(after.challenge.challenge_session.level, 2);
  assert.ok(after.campaign.money > 100);
  assert.equal(original.exportState().campaign.challenge_progress.one_tower, undefined);
  const clean = service("different-account");
  assert.equal((await clean.api.getState()).playerData.challengeSession, null);
  assert.equal(clean.exportState().campaign.money, 100);
});

test("authoritative services reject local restore/restart and ignore client tower health", async () => {
  const game = service("protected-account");
  const placed = await game.api.placeTower("normal", 0);
  const towerId = placed.state.placedTowers[0].id;
  await game.api.activateTeam(2, 0, { [towerId]: { health: 999, cooldown: -100, dead: false } });
  const parked = game.exportState().campaign.saved_teams.teams[0].towers[0];
  assert.equal(parked.condition, undefined);
  await game.api.activateTeam(1);
  const encounter = await game.api.startWave();
  await assert.rejects(game.api.getState({ restartWave: true }));
  assert.equal(game.exportState().campaign.active_wave.id, encounter.encounterId);
  assert.throws(() => game.api.restoreBalanceBackup());
  assert.throws(() => game.api.restoreSurvivalBackup());
  await assert.rejects(game.api.renamePlayer({ toString: () => "forged" }));
});

test("trusted snapshots and migration backups cannot escape their account instance", async () => {
  const old = JSON.stringify({ id: "old", name: "Legacy", money: 71, diamonds: 3,
    placed_towers: [], supply_points: { diamond: 9 }, gacha_rules_version: 0 });
  const storage = createMemoryStorage({ [ROW_KEY]: old });
  const oldService = service("migrated-account", { storage });
  const fresh = service("new-account");
  assert.equal((await oldService.api.getState()).money, 71);
  assert.equal(storage.getItem(BACKUP_KEY), old);
  assert.equal(storage.getItem(GACHA_BACKUP_KEY), old);
  assert.equal(oldService.exportState().campaign.balance_version, BALANCE_VERSION);
  assert.equal(oldService.exportState().campaign.id, "migrated-account");
  assert.equal(fresh.api.getBalanceBackup(), null);
  const copy = oldService.exportState();
  copy.campaign.money = 999999;
  assert.equal(oldService.exportState().campaign.money, 71);
  assert.equal(fresh.exportState().campaign.money, 100);
});

test("daily eligibility follows the injected server day across request restarts", async () => {
  let time = Date.parse("2026-12-11T23:59:59Z");
  let game = service("daily-account", { now: () => time });
  const first = await game.api.claimDailyLogin();
  await assert.rejects(game.api.claimDailyLogin());
  time += 2000;
  game = service("daily-account", { initialState: game.exportState(), now: () => time });
  const second = await game.api.claimDailyLogin();
  assert.equal(first.loginStreak, 1);
  assert.equal(second.loginStreak, 2);
  assert.equal(second.state.playerData.lastLoginDate, "2026-12-12");
  await assert.rejects(game.api.claimDailyLogin());
});

test("blueprint crafting, team unlocks, module transfers and retired gacha retain current rules", async () => {
  const game = seeded("economy-account", { diamonds: 140, modules: { parts: 20, stock: {}, offers: [] } });
  assert.deepEqual(TEAM_PRICES, [0, 0, 0, 40, 100]);
  await assert.rejects(game.api.unlockTeam(5));
  await game.api.unlockTeam(4);
  await game.api.unlockTeam(5);
  assert.equal(game.exportState().campaign.diamonds, 0);
  await game.api.craftModule("payload");
  await game.api.placeTower("normal", 0);
  await game.api.equipModule(0, "attack", "payload");
  await game.api.activateTeam(2);
  assert.equal(game.exportState().campaign.saved_teams.teams[0].towers[0].modules.attack, "payload");
  assert.equal(game.exportState().campaign.modules.stock.payload, 0);
  await game.api.activateTeam(1);
  await game.api.equipModule(0, "attack", null);
  assert.equal(game.exportState().campaign.modules.stock.payload, 1);
  for (const bad of ["__proto__", "constructor", "missing", null]) {
    await assert.rejects(game.api.craftTower(bad));
    await assert.rejects(game.api.craftModule(bad));
  }
  for (const slot of [-1, .5, 10, "1", null]) await assert.rejects(game.api.placeTower("normal", slot));
  const before = game.exportState();
  await assert.rejects(game.api.rollGacha("diamond", 10));
  await assert.rejects(game.api.recruitTower("normal"));
  await assert.rejects(game.api.exchangeTower("normal"));
  assert.deepEqual(game.exportState(), before);
});
