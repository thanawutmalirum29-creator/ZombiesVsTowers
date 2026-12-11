import { TOWER_TYPES, MAX_TOWER_LEVEL } from "../data/towerTypes.js";
import { investmentAtLevel } from "../data/towerUpgrades.js";
import { MODULES, MODULE_COST } from "../data/modules.js";
import { ARMOR_SCOUT_WAVE, ENEMY_BASE } from "../data/waveConfig.js";

export const ROW_KEY = "tvz_local_player";
export const BACKUP_KEY = "tvz_before_econ_b";
export const SURVIVAL_BACKUP_KEY = "tvz_before_survival_s2";
export const BLUEPRINT_BACKUP_KEY = "tvz_before_blueprints_v3";
export const BALANCE_VERSION = 3;

function parseObject(raw) {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function rowFromMirror(data) {
  const p = data.playerData || {};
  // Legacy mirrors omitted the supply checks. Once the lifetime campaign has
  // reached a supply gate, assume it was processed rather than grant it again.
  // Explicit flags in newer mirrors always win, including false before a gate.
  const reached = Math.max(Number(p.bestWave) || 1, Number(data.wave) || 1);
  const fields = {
    balance_version: data.balanceVersion, name: p.name, money: data.money, diamonds: data.diamonds,
    blueprints: p.blueprints, tower_research: p.towerResearch, interrupted_waves: p.interruptedWaves,
    wave: p.campaignWave ?? data.wave, best_wave: p.bestWave, level: p.level, exp: p.exp, total_money_earned: p.totalMoneyEarned,
    saved_teams: data.savedTeams, active_wave: data.activeWave,
    tower_inventory: data.towerInventory, placed_towers: data.placedTowers,
    total_play_time: data.totalPlayTime, total_zombies_killed: data.totalZombiesKilled,
    prestige_level: p.prestigeLevel, prestige_bonus: p.prestigeBonus, run_best_wave: p.runBestWave, supply_points: p.supplyPoints,
    first_diamond_used: p.firstDiamondUsed, air_supply_swap: p.airSupplySwap,
    armor_supply_checked: p.armorSupplyChecked ?? (reached >= ARMOR_SCOUT_WAVE),
    air_supply_checked: p.airSupplyChecked ?? (Boolean(p.airSupplySwap) || reached >= ENEMY_BASE.air_melee.unlockWave),
    gacha_rules_version: p.gachaRulesVersion, retired_gacha: p.retiredGacha,
    challenge_best: p.challengeBest, challenge_progress: p.challengeProgress,
    skins: p.skins, zombie_skin: p.zombieSkin, map_theme: p.mapTheme,
    login_streak: p.loginStreak, last_login_date: p.lastLoginDate,
    daily_quest_progress: p.dailyQuestProgress, daily_quest_date: p.dailyQuestDate,
    upgrade_credit: p.upgradeCredit, modules: p.modules,
    claimed_first_clears: p.claimedFirstClears, first_clear_legacy_through: p.firstClearLegacyThrough,
    healer_supply_claims: p.healerSupplyClaims,
    achievements: p.achievementClaims,
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value != null));
}

export function readSavedRow(storage = globalThis.localStorage) {
  const primary = storage.getItem(ROW_KEY);
  if (primary !== null) {
    const row = parseObject(primary);
    if (row) return { raw: primary, saved: Array.isArray(row.placedTowers) ? rowFromMirror(row) : row };
    // Preserve unreadable bytes before recovering from the last readable client snapshot.
    if (storage.getItem("tvz_unreadable_player") === null) storage.setItem("tvz_unreadable_player", primary);
  }
  const raw = storage.getItem("tvz_fullsave");
  const mirror = parseObject(raw);
  return Array.isArray(mirror?.placedTowers) ? { raw, saved: rowFromMirror(mirror) } : null;
}

export function migrateBalance(row, raw, storage = globalThis.localStorage) {
  const previousVersion = Number(row.balance_version) || 0;
  if (previousVersion < 3 && storage.getItem(BLUEPRINT_BACKUP_KEY) === null) storage.setItem(BLUEPRINT_BACKUP_KEY, raw);
  if (storage.getItem(BACKUP_KEY) === null) storage.setItem(BACKUP_KEY, raw);
  if (previousVersion < 1) for (const tower of row.placed_towers) {
    const cfg = TOWER_TYPES[tower?.type];
    if (!cfg) continue;
    tower.level = Math.max(1, Math.min(cfg.maxLevel || MAX_TOWER_LEVEL, Math.trunc(tower.level) || 1));
    if (cfg.growth === "diamond") {
      // Retain the level. Its gold-equivalent value can only fund future upgrades.
      tower.creditInvest = investmentAtLevel(tower.type, tower.level);
      tower.totalInvest = tower.creditInvest;
    } else if (tower.totalInvest == null) {
      // Early clients sometimes saved the level without the amount paid in the original gold curve.
      tower.totalInvest = 0;
      for (let level = 1; level < tower.level; level++) tower.totalInvest += Math.floor(cfg.cost / 2 * level ** .1);
    } else {
      tower.totalInvest = Number(tower.totalInvest) || 0;
    }
  }
  if (previousVersion < 2) {
    if (storage.getItem(SURVIVAL_BACKUP_KEY) === null) storage.setItem(SURVIVAL_BACKUP_KEY, raw);
    // Older versions used lifetime bestWave to protect first-clear rewards. Keep
    // that history as a watermark instead of allocating a potentially huge map.
    row.claimed_first_clears ??= {};
    row.first_clear_legacy_through = Math.max(Number(row.first_clear_legacy_through) || 0, (Number(row.best_wave) || 1) - 1);
    row.healer_supply_claims ??= {};
    row.modules = { parts: 0, stock: {}, offers: [], ...row.modules };
    row.modules.stock ??= {};
    let retired = Math.max(0, Number(row.modules.stock.repair) || 0);
    delete row.modules.stock.repair;
    for (const tower of row.placed_towers) {
      for (const [slot, id] of Object.entries(tower.modules || {})) if (id === "repair") {
        delete tower.modules[slot];
        retired++;
      }
    }
    // Refund the full crafting cost once, including equipped legacy copies.
    row.modules.parts = (Number(row.modules.parts) || 0) + retired * MODULE_COST.craft;
    row.modules.offers = (row.modules.offers || []).map(offer => {
      const choices = [...new Set((offer.choices || []).filter(id => Object.hasOwn(MODULES, id)))];
      for (const id of Object.keys(MODULES)) if (choices.length < 3 && !choices.includes(id)) choices.push(id);
      return { ...offer, choices };
    });
  }
  if (previousVersion < 3) {
    // Preserve a daily reward already collected under the retired objective.
    const claims = row.daily_quest_progress?.claimed;
    if (Array.isArray(claims)) for (const [oldId, newId] of [["gacha_3", "craft_1"], ["gacha_8", "craft_3"]]) {
      if (claims.includes(oldId) && !claims.includes(newId)) claims.push(newId);
    }
  }
  row.balance_version = BALANCE_VERSION;
}
