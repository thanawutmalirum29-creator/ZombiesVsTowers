// node devtools/campaign_trials.js [firstSeed=1] [seedCount=8] [lastWave=35] [maxAttempts=3]
//   [--output=path/to/results.json]
// Sequential S2 accounts, one documented spending policy. Every acquisition,
// upgrade, reward and retry uses the local API; no grants or max-level shortcuts.
import fs from "node:fs";
import { parseArgs } from "node:util";
import "./headless_env.js";
import { api } from "../scr/systems/api.js";
import { state } from "../scr/core/state.js";
import { ACHIEVEMENTS } from "../scr/data/achievements.js";
import { TOWER_TYPES } from "../scr/data/towerTypes.js";
import { BLUEPRINTS } from "../scr/data/blueprints.js";
import { MODULES, MODULE_COST, moduleFits } from "../scr/data/modules.js";
import { EVOLVE_TREE } from "../scr/data/evolveTree.js";
import { upgradePrice, researchCost, researchLimit } from "../scr/data/towerUpgrades.js";
import { setVFXEnabled } from "../scr/systems/vfxSystem.js";

const storage = new Map();
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value),
}});
storage.set("tvz_ach_notified", JSON.stringify(ACHIEVEMENTS.map(a => a.id)));
// Load the combat/runtime graph after the isolated store and notification baseline.
const { resetState, simulateField } = await import("./balance_sim.js");
const { applyFullGameData } = await import("../scr/systems/saveSystem.js");
const { moveTower } = await import("../scr/systems/towerSystem.js");
const { resetWave } = await import("../scr/systems/waveController.js");
setVFXEnabled(false);

// Keep two air specialists and at most two healers. Fill remaining slots by role.
const order = ["pomegranate_storm", "sharpshooter2_evo1", "diamond_cannon_evo1", "prism_cannon", "breacher",
  "storm", "executioner", "vanguard", "crusher", "healer", "sharpshooter2", "diamond_cannon", "barrier_relay", "pulse_relay", "artillery",
  "seismic", "sharpshooter1", "flak", "lightning", "gunner", "cryo", "coil", "sentinel", "soldier", "rapid", "normal"];
function rosterScore(type) {
  const exact = order.indexOf(type);
  if (exact >= 0) return order.length - exact;
  return rosterScore(type.replace(/_evo1$/, "")) + 1.5;
}

async function plan(row) {
  const wave = row.wave;
  const crafted = [];
  for (const type of Object.keys(BLUEPRINTS).sort((a,b) => rosterScore(b) - rosterScore(a))) {
    const r = BLUEPRINTS[type];
    const cap = EVOLVE_TREE[type] ? 4 * EVOLVE_TREE[type].need : 4;
    const owned = () => (row.towerInventory[type] || 0) + row.placedTowers.filter(t => t.type === type).length;
    while (owned() < cap && row.diamonds >= r.diamonds && row.playerData.blueprints[type] >= r.sheets) {
      row = (await api.craftTower(type)).state;
      crafted.push(type);
    }
  }
  for (const t of row.placedTowers) {
    if (row.placedTowers.length >= 7 && row.towerInventory[t.type] >= EVOLVE_TREE[t.type]?.need - 1) row = (await api.evolve(t.type, t.slotIndex)).state;
  }
  const slots = [2, 1, 3, 6, 8, 0, 4, 7, 5, 9];
  for (const type of Object.keys(row.towerInventory).sort((a,b) => rosterScore(b) - rosterScore(a))) {
    while (row.towerInventory[type] > 0) {
      const count = row.placedTowers.filter(t => t.type === type).length;
      const role = TOWER_TYPES[type].target;
      if (count >= (role === "tower" ? 2 : 4)) break;
      const air = row.placedTowers.filter(t => TOWER_TYPES[t.type].target === "air");
      const replacingAir = role === "air" && air.length >= 2;
      let slot = slots.find(index => row.placedTowers.every(t => t.slotIndex !== index));
      if (slot == null || replacingAir) {
        const available = replacingAir ? air : row.placedTowers;
        const weakest = [...available].sort((a,b) => rosterScore(a.type) - rosterScore(b.type))[0];
        if (rosterScore(type) <= rosterScore(weakest.type)) break;
        slot = weakest.slotIndex;
        row = (await api.sellTower(slot)).state;
      }
      row = (await api.placeTower(type, slot)).state;
    }
  }
  // Give affordable upgrades to the strongest owned roles first.
  for (const t of [...row.placedTowers].sort((a,b) => rosterScore(b.type) - rosterScore(a.type))) {
    const max = TOWER_TYPES[t.type].maxLevel || 15;
    for (let level = t.level; level < max && row.money >= upgradePrice(t.type, level); level++) {
      row = (await api.upgradeTower(t.slotIndex)).state;
    }
    if (["crusher", "prism_cannon"].includes(t.type)) await api.setTowerTarget(t.slotIndex, "targetMode", "maxHpHigh");
    if (TOWER_TYPES[t.type].executeBonus) await api.setTowerTarget(t.slotIndex, "targetMode", "bossFirst");
  }
  const deployed = [...new Set(row.placedTowers.map(t => t.type.replace(/_evo1$/, "")))];
  for (const type of deployed) {
    const rank = row.playerData.towerResearch[type] || 0;
    if (rank < researchLimit(row.playerData.bestWave) && row.money >= researchCost(rank) + 12000) {
      row = (await api.researchTower(type)).state;
    }
  }
  const preferred = ["plating", "payload", "loader", "hunter", "optics"];
  for (const offer of row.playerData.modules.offers) {
    const id = preferred.find(id => offer.choices.includes(id));
    row = (await api.claimBossModule(offer.wave, id)).state;
  }
  while (row.playerData.modules.parts >= MODULE_COST.craft) {
    const id = row.placedTowers.some(t => !t.modules?.attack) ? "payload" : "plating";
    row = (await api.craftModule(id)).state;
  }
  for (const tower of [...row.placedTowers].sort((a,b) => rosterScore(b.type) - rosterScore(a.type))) {
    for (const slot of ["attack", "utility"]) {
      if (tower.modules?.[slot]) continue;
      const id = preferred.find(id => row.playerData.modules.stock[id] && moduleFits(tower.type, slot, id));
      if (id) row = (await api.equipModule(tower.slotIndex, MODULES[id].slot, id)).state;
    }
  }
  applyFullGameData(await api.getState());
  // Ranged enemies stop short of the front line. Put ground-capable guns where they can reach.
  if (formation === "guided" && wave >= 30) {
    const front = state.towers.filter(t => t.targetType === "both" || t.targetType === "ground")
      .sort((a,b) => (b.damage / b.cooldownMax * b.range) - (a.damage / a.cooldownMax * a.range)).slice(0, 3);
    for (const [i, slot] of [2, 1, 3].entries()) {
      if (front[i] && front[i].slot.index !== slot) await moveTower(front[i].slot.index, slot);
    }
  }
  // Ranged flyers stop beyond the reach of back-row Flak. Keep a long-range
  // sky specialist on the front line alongside the two leading ground guns.
  if (formation === "guided" && wave >= 45) {
    const sniper = state.towers.filter(t => t.targetType === "air" && t.range >= 225).sort((a,b) => b.damage - a.damage)[0];
    if (sniper && sniper.slot.index !== 3) await moveTower(sniper.slot.index, 3);
  }
  // Put recovery support behind the central firing positions. These are normal
  // between-wave moves, preserving paid levels rather than creating new copies.
  const healers = formation === "guided" ? state.towers.filter(t => t.isHealer) : [];
  for (const [i, slot] of [6, 8].entries()) {
    if (healers[i] && healers[i].slot.index !== slot) await moveTower(healers[i].slot.index, slot);
  }
  return crafted;
}

console.log("seed,wave,attempt,status,seconds,tower_deaths,gold,diamonds,placed,healer_grants,roster");
const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  output: { type: "string" }, formation: { type: "string", default: "guided" },
} });
if (positionals.length > 4) throw new Error("Expected at most four positional arguments");
const [firstSeed, seedCount, lastWave, maxAttempts] = [1, 8, 35, 3].map((fallback, index) => Number(positionals[index] ?? fallback));
if (![firstSeed, seedCount, lastWave, maxAttempts].every(value => Number.isSafeInteger(value) && value > 0)) {
  throw new Error("Seed, count, wave and attempt arguments must be positive integers");
}
const formation = values.formation;
if (!["guided","fixed"].includes(formation)) throw new Error("Choose guided or fixed formation");
const outputPath = values.output || "blueprint-campaign-results.json";
const originalRandom = Math.random;
const report = {
  kind: "continuous_blueprint_campaign", formation, firstSeed, seedCount, lastWave, maxAttempts,
  simulationStepSeconds: 1/60, observationCutoffSeconds: 300,
  economy: "Fresh account. Actual combat, local API, craft prices, evolution, upgrades, drops, first clears and module offers.",
  policy: "Craft affordable owned designs in role order. Prioritize upgrades, take no optional daily or achievement rewards.",
  accounts: [], rows: [],
};
try {
for (let seed = firstSeed; seed < firstSeed + seedCount; seed++) {
  let n = seed;
  Math.random = () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  storage.clear();
  storage.set("tvz_ach_notified", JSON.stringify(ACHIEVEMENTS.map(a => a.id)));
  resetState();
  let row = await api.getState();
  if (row.wave !== 1 || row.money !== 100) throw new Error("Trial did not start on a fresh account");
  let attempt = 1;
  let elapsedCombatSeconds = 0;
  let endStatus = "target_cleared";
  while (row.wave <= lastWave && attempt <= maxAttempts) {
    applyFullGameData(row);
    resetWave();
    const beforePlan = { gold: row.money, diamonds: row.diamonds };
    const priorResearch = row.playerData.towerResearch;
    const crafts = await plan(row);
    const planned = await api.getState();
    const wave = row.wave;
    await api.startWave();
    const result = simulateField(wave, { maxTime: 300 });
    let healerGrants = 0;
    if (result.cleared) {
      const completed = await api.completeWave();
      healerGrants = completed.healerSupplyGranted || 0;
      row = completed.state;
    } else {
      for (const [group, kills] of result.kills) {
        for (let i = 0; i < kills; i++) await api.killZombie(group, i);
      }
      // A measurement cutoff cannot invent an in-game defeat or pay clear rewards.
      if (result.status === "censored") {
        row = await api.getState();
        endStatus = "censored";
      } else row = (await api.failWave()).state;
    }
    const duration = result.elapsedSeconds ?? result.elapsed ?? result.time ?? result.clearTime ?? 300;
    elapsedCombatSeconds += duration;
    const record = { seed, wave, attempt, status: result.status, duration, elapsedCombatSeconds,
      towerDeaths: result.towerDeaths, healerGrants,
      crafts,
      beforePlan, afterPlan: { gold: planned.money, diamonds: planned.diamonds },
      afterFight: { gold: row.money, diamonds: row.diamonds },
      netPrepGoldSpent: beforePlan.gold - planned.money,
      researchSpend: Object.entries(planned.playerData.towerResearch).reduce((sum,[type,rank]) => sum +
        (rank > (priorResearch[type] || 0) ? researchCost(rank-1) : 0),0),
      roster: planned.placedTowers, inventory: planned.towerInventory,
      healerSupplyClaims: row.playerData.healerSupplyClaims,
      bossAt60: result.atDeadline?.bossFraction ?? null,
    };
    report.rows.push(record);
    console.log([seed, wave, attempt, result.status, duration.toFixed(2), result.towerDeaths,
      row.money, row.diamonds, row.placedTowers.length, healerGrants,
      row.placedTowers.map(t => t.type + ":" + t.level).join(" ")].join(","));
    if (result.status === "censored") break;
    attempt = result.cleared ? 1 : attempt + 1;
  }
  if (attempt > maxAttempts) endStatus = "attempt_budget_exhausted";
  report.accounts.push({ seed, endStatus, nextWave: row.wave, clearedThrough: row.playerData.bestWave - 1,
    elapsedCombatSeconds, gold: row.money, diamonds: row.diamonds,
    healerSupplyClaims: row.playerData.healerSupplyClaims, roster: row.placedTowers,
  });
}
} finally { Math.random = originalRandom; }
fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
