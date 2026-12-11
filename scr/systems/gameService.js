// Shared economy and progression rules. Every instance owns its campaign,
// challenge, clock and random source. The server uses a trusted database row;
// this module is NOT a public API allowlist and never authenticates a request.
import { TOWER_TYPES, MAX_TOWER_LEVEL, canAttackAir } from "../data/towerTypes.js";
import { BLUEPRINTS } from "../data/blueprints.js";
import { killLoot, milestoneLoot } from "./lootEconomy.js";
import { CHALLENGES, challengeLevelFor, getChallengeDefinition, getTowerLimit } from "../data/challenges.js";
import { ENEMY_BASE, ARMOR_SCOUT_WAVE, HEALER_SUPPLY_MILESTONES, practiceWave } from "../data/waveConfig.js";
import { MODULES, MODULE_COST, rollModuleOffer, hasSpareModule, moduleFits } from "../data/modules.js";
import { EVOLVE_TREE } from "../data/evolveTree.js";
import { ACHIEVEMENTS, evaluateAchievement } from "../data/achievements.js";
import { DAILY_LOGIN_REWARDS, getDailyReward, getCycleDay } from "../data/dailyRewards.js";
import { selectDailyQuests, evaluateDailyQuest, emptyQuestProgress } from "../data/dailyQuests.js";
import { waveRoster, previewRoster } from "./waveGenerator.js";
import { expToNextLevel } from "./waveScaling.js";
import { BALANCE_VERSION, ROW_KEY, BACKUP_KEY, SURVIVAL_BACKUP_KEY, BLUEPRINT_BACKUP_KEY, readSavedRow, migrateBalance } from "./balanceSave.js";
import { GACHA_RULES_VERSION, migrateIndependentGacha } from "./gachaSave.js";
import { upgradePrice, researchCost, researchLimit } from "../data/towerUpgrades.js";
import { defaultTowerSkin, SKIN_DATABASE, ZOMBIE_TYPES, zombieSkinsFor, zombieLoadout, MAP_THEMES } from "../data/cosmeticsCatalog.js";

import { holdings, assertTransfer, migrateTeams, validateTeams, allMembers, teamById, unlockTeam, activateTeam, editRoster } from "./savedTeams.js";


export { getChallengeDefinition };

export function createMemoryStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
}

/**
 * initialState must come from the authenticated server repository, never an
 * uploaded client save. Call exportState only after a successful operation and
 * commit it with a revision compare-and-swap plus transaction log atomically.
 * Battle reward methods are internal; a verifier must authorize their use.
 */
export function createGameService({
  initialState = null,
  storage = createMemoryStorage(initialState?.campaign ? { [ROW_KEY]: JSON.stringify(initialState.campaign) } : {}),
  playerId = 1,
  now = () => Date.now(),
  random = () => Math.random(),
  makeId = () => globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2),
  transaction = operation => operation(),
  pageLifecycle = {},
  authoritative = false,
} = {}) {
const PLAYER_ID = playerId;

const defaultZombieLoadout = zombieLoadout();

function createDefaultRow() {
  return {
    id: PLAYER_ID,
    balance_version: BALANCE_VERSION,
    blueprints: {},
    tower_research: {},
    interrupted_waves: {},
    upgrade_credit: 0,
    modules: { parts: 0, stock: {}, offers: [] },
    claimed_first_clears: {},
    first_clear_legacy_through: 0,
    healer_supply_claims: {},
    name: "Player",
    money: 100,
    diamonds: 3,
    wave: 1,
    best_wave: 1,
    run_best_wave: 1,
    armor_supply_checked: false,
    air_supply_checked: false,
    air_supply_swap: false,
    gacha_rules_version: GACHA_RULES_VERSION,
    retired_gacha: { supplyPoints: {} },
    level: 1,
    exp: 0,
    total_money_earned: 0,
    total_zombies_killed: 0,
    total_play_time: 0,
    tower_inventory: { normal: 3 },
    placed_towers: [],
    skins: { unlocked: {}, equipped: {} },
    map_theme: { owned: ["default"], equipped: "default" },
    zombie_skin: { equipped: { ...defaultZombieLoadout } },
    active_wave: null,
    achievements: {},
    login_streak: 0,
    last_login_date: null,
    daily_quest_progress: emptyQuestProgress(),
    daily_quest_date: null,
    prestige_level: 0,
    prestige_bonus: { moneyMultiplier: 1 },
    challenge_session: null,
    challenge_best: {},
    challenge_progress: {},
  };
}

// Arena attempts live only in this tab. The campaign stays in its original save slot.
let challengeRun = initialState?.challenge ? structuredClone(initialState.challenge) : null;

function loadCampaignRow() {
  const existing = readSavedRow(storage);
  if (!existing) {
    const row = createDefaultRow();
    migrateTeams(row);
    saveRow(row);
    return row;
  }
  const { saved, raw } = existing;
  const row = { ...createDefaultRow(), ...saved };
  if (authoritative) row.id = PLAYER_ID;
  // Some older snapshots serialized their wallets as decimal strings.
  row.diamonds = Number(saved.diamonds ?? 0);
  row.money = Number(row.money);
  const prestige = Number(row.prestige_level);
  row.prestige_level = Number.isSafeInteger(prestige) && prestige >= 0 ? prestige : 0;
  row.blueprints ??= {};
  row.tower_research ??= {};
  row.interrupted_waves ??= {};
  row.tower_inventory ??= {};
  row.placed_towers ??= [];
  row.claimed_first_clears ??= {};
  row.healer_supply_claims ??= {};
  row.modules = { parts: 0, stock: {}, offers: [], ...row.modules };
  row.modules.stock ??= {};
  row.modules.offers ??= [];
  row.challenge_best ??= {};
  row.challenge_progress ??= {};
  if (ZOMBIE_TYPES.some(type => !row.zombie_skin?.equipped?.[type])) {
    row.zombie_skin = { equipped: zombieLoadout(row.zombie_skin?.equipped || {}) };
  }
  // Older saves only recorded the lifetime best. A previous Prestige starts a new run.
  row.run_best_wave = saved.run_best_wave ?? (row.prestige_level ? row.wave : Math.max(row.best_wave, row.wave));
  if (row.prestige_level && saved.prestige_bonus?.moneyMultiplier == null) {
    row.prestige_bonus = { moneyMultiplier: 1 + row.prestige_level * PRESTIGE_MONEY_BONUS_PER_LEVEL };
  }
  // Old saves prove at least one ten-wave clear per record, plus any unfinished attempt.
  if (!saved.challenge_progress) {
    row.challenge_progress = {};
    for (const id of Object.keys(CHALLENGES)) {
      const partial = saved.challenge_session?.id === id ? Number(saved.challenge_session.wavesCompleted) || 0 : 0;
      const waves = (row.challenge_best[id] ? 10 : 0) + Math.min(9, Math.max(0, Math.floor(partial)));
      if (waves) row.challenge_progress[id] = waves;
    }
  }
  row.challenge_session = null;
  row.best_wave = Math.max(row.wave, row.best_wave);
  let migrated = false;
  if ((saved.balance_version ?? 0) < BALANCE_VERSION) {
    row.balance_version = Number(saved.balance_version) || 0;
    migrateBalance(row, raw, storage);
    migrated = true;
  }
  row.gacha_rules_version = Number(saved.gacha_rules_version) || 0;
  migrated = migrateIndependentGacha(row, raw, storage) || migrated;
  if (migrateTeams(row) && storage.getItem("tvz_before_saved_teams") === null) {
    storage.setItem("tvz_before_saved_teams", raw);
  }
  if (migrated) saveRow(row);
  return row;
}

function loadRow() {
  return challengeRun ?? loadCampaignRow();
}

function checkArenaReservations(row, addingType) {
  if (!row.challenge_session) return;
  const free = loadCampaignRow().tower_inventory;
  const needed = {};
  for (const tower of row.placed_towers) needed[tower.type] = (needed[tower.type] || 0) + 1;
  if (addingType) needed[addingType] = (needed[addingType] || 0) + 1;
  if (Object.entries(needed).some(([type, count]) => count > (free[type] || 0))) throw apiError("ไม่มีป้อมว่างเพียงพอในคลัง");
}

function campaignInventoryRow() {
  if (challengeRun) throw apiError("จัดการคลังป้อมหลักได้เมื่อกลับฐาน");
  return loadCampaignRow();
}

function saveRow(row) {
  if (row === challengeRun) return;
  validateTeams(row);
  storage.setItem(ROW_KEY, JSON.stringify(row));
}

function apiError(message) {
  return new Error(message);
}

function requirePlanning(row) {
  if (row.active_wave) throw apiError("จัดป้อมและอัปเกรดได้ระหว่างเตรียมเวฟ");
}

function getTodayDateStr() {
  return new Date(now()).toISOString().slice(0, 10);
}

function daysBetween(fromStr, toStr) {
  const toUtcMs = (s) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtcMs(toStr) - toUtcMs(fromStr)) / 86400000);
}

function normalizeDailyQuestProgress(row, todayStr) {
  if (row.daily_quest_date === todayStr && row.daily_quest_progress) {
    return row.daily_quest_progress;
  }
  return emptyQuestProgress();
}

function bumpQuestCount(progress, type, amount) {
  const counts = { ...(progress.counts || {}) };
  counts[type] = (counts[type] || 0) + amount;
  return { ...progress, counts };
}

const PRESTIGE_REQUIRED_WAVE = 100;
const PRESTIGE_MONEY_BONUS_PER_LEVEL = 0.05;
const PRESTIGE_START_MONEY = 100;

function getPrestigeMoneyMultiplier(row) {
  const stored = Number(row.prestige_bonus?.moneyMultiplier);
  if (Number.isFinite(stored) && stored >= 1) return stored;
  return 1 + (Number(row.prestige_level) || 0) * PRESTIGE_MONEY_BONUS_PER_LEVEL;
}

function addExpAndLevel(row, expGain) {
  let exp = Number(row.exp) + expGain;
  let level = row.level;
  while (exp >= expToNextLevel(level)) {
    exp -= expToNextLevel(level);
    level++;
  }
  row.exp = exp;
  row.level = level;
}

function towerSkinIds(type) {
  return (SKIN_DATABASE[type] || [defaultTowerSkin]).map(skin => skin.id);
}

function saveCosmetic(campaign, key, equipped) {
  campaign[key] = { ...campaign[key], equipped };
  saveRow(campaign);
  if (challengeRun) challengeRun[key] = campaign[key];
  return { state: toClientState(challengeRun ?? campaign) };
}

// ----- สูตรป้อม (ย้ายมาจาก backend/data/towerFormulas.js) -----
function getMaxLevel(type) {
  const cfg = TOWER_TYPES[type];
  if (!cfg) return null;
  return cfg.maxLevel || MAX_TOWER_LEVEL;
}
function storeModule(row, id) {
  row.modules.stock[id] = (row.modules.stock[id] || 0) + 1;
}

function returnModules(row, tower) {
  for (const id of Object.values(tower.modules || {})) storeModule(row, id);
}

function refundInvestment(row, tower) {
  returnModules(row, tower);
  const credit = Number(tower.creditInvest) || 0;
  row.upgrade_credit += credit;
  row.money = Number(row.money) + (Number(tower.totalInvest) || 0) - credit;
}

function issueArmorSupply(row) {
  if (row.armor_supply_checked || row.wave < ARMOR_SCOUT_WAVE) return false;
  row.armor_supply_checked = true;
  const countersArmor = type => {
    const t = TOWER_TYPES[type];
    return t && (t.target === "both" || t.target === "ground") && t.damage >= TOWER_TYPES.soldier.damage;
  };
  if (allMembers(row).some(t => countersArmor(t.type)) ||
      Object.entries(row.tower_inventory).some(([type, count]) => count > 0 && countersArmor(type))) return false;
  row.tower_inventory.soldier = (row.tower_inventory.soldier || 0) + 1;
  return true;
}

function issueAirSupply(row) {
  if (row.air_supply_checked || row.wave < ENEMY_BASE.air_melee.unlockWave) return false;
  row.air_supply_checked = true;
  const ownsAir = allMembers(row).some(t => canAttackAir(t.type))
    || Object.entries(row.tower_inventory).some(([type, count]) => count > 0 && canAttackAir(type));
  if (ownsAir) return false;
  row.tower_inventory.rapid = (row.tower_inventory.rapid || 0) + 1;
  row.air_supply_swap = true;
  return true;
}

function issueHealerSupply(row) {
  if (row.challenge_session) return 0;
  const clearedWave = Math.max(0, row.best_wave - 1);
  let granted = 0;
  HEALER_SUPPLY_MILESTONES.forEach((milestone, index) => {
    const key = index === 0 ? "first" : "second";
    if (clearedWave < milestone || row.healer_supply_claims[key]) return;
    row.healer_supply_claims[key] = true;
    row.tower_inventory.healer = (row.tower_inventory.healer || 0) + 1;
    granted++;
  });
  return granted;
}

function battleEnemies(row, wave) {
  return waveRoster(wave, row.challenge_session);
}

function settleChallengeWave(row, failure = null) {
  const session = row.challenge_session;
  const mission = getChallengeDefinition(session.id, session.level);
  const elapsedSeconds = Math.max(0, row.total_play_time - (session.waveStartedAt ?? row.total_play_time));
  const result = { id: session.id, level: session.level, wavesCompleted: session.wavesCompleted, elapsedSeconds };
  const campaign = failure ? null : loadCampaignRow();
  // A stale tab cannot pay out a checkpoint already banked by another tab.
  if (!failure && challengeLevelFor(campaign.challenge_progress[session.id] || 0) !== session.level) {
    failure = "ความคืบหน้าถูกเปลี่ยนจากอีกแท็บ กรุณาเข้าสนามใหม่";
  }
  if (failure) {
    session.endReason = failure;
    session.waveDeadline = null;
    row.active_wave = null;
    return { ...result, success: false, reason: failure };
  }

  result.wavesCompleted++;
  const key = challengeRecordKey(session.id, session.level);
  const score = Math.max(100, Math.round(mission.scoreBase - elapsedSeconds * 20));
  const time = Number(elapsedSeconds.toFixed(2));
  campaign.challenge_progress[session.id] = session.level;
  campaign.challenge_best[key] = { score, elapsedSeconds: time, achievedAt: new Date(now()).toISOString() };
  // Retain the latest 128 individual scores plus all original-format records.
  // The checkpoint and highest score never expire; storage does not grow with every future wave.
  delete campaign.challenge_best[challengeRecordKey(session.id, session.level - 128)];
  campaign.money = Number(campaign.money) + mission.rewardMoney;
  campaign.diamonds = Number(campaign.diamonds) + mission.rewardDiamonds;
  campaign.total_money_earned = Number(campaign.total_money_earned) + mission.rewardMoney;
  Object.assign(result, { success: true, score, isNewBest: true, rewardMoney: mission.rewardMoney, rewardDiamonds: mission.rewardDiamonds });
  // Bank the checkpoint, score and reward before advancing the live attempt.
  saveRow(campaign);
  session.bankedRewards.money += mission.rewardMoney;
  session.bankedRewards.diamonds += mission.rewardDiamonds;
  const next = getChallengeDefinition(session.id, challengeLevelFor(session.level));
  Object.assign(session, { level: next.level, wavesCompleted: result.wavesCompleted,
    timeLimitSeconds: next.timeLimitSeconds, waveStartedAt: null, waveDeadline: null });
  return result;
}

function challengeRecordKey(id, level) {
  return id + "/wave/" + level;
}

function challengeRecord(row, id, level) {
  const cleared = challengeLevelFor(row.challenge_progress[id] || 0) - 1;
  const n = level ?? cleared;
  const best = row.challenge_best[challengeRecordKey(id, n)];
  return best ? { ...best, challengeLevel: n } : null;
}

function legacyChallengeRecord(row, id) {
  // Previous versions used five difficulty bands, not one level per wave.
  // Keep those scores separate instead of mislabelling them as new level records.
  for (let level = 5; level >= 1; level--) {
    const best = row.challenge_best[id + "/" + level];
    if (best) return { ...best, challengeLevel: level };
  }
  return row.challenge_best[id] ?? null;
}

// A spawn is identified by its encounter, group and ordinal. Draw the loot once
// when issuing the roster and commit its claimed bit with the wallet changes.
let encounterId = initialState?.encounterId ?? null;
const pageId = makeId();
let sequence = 0;

function freshLedger() {
  return { money: 0, diamonds: 0, exp: 0, blueprints: {} };
}

function prepareLoot(row, active) {
  const challenge = Boolean(row.challenge_session);
  const multiplier = getPrestigeMoneyMultiplier(row) * (CHALLENGES[row.challenge_session?.id]?.rewardMultiplier ?? 1);
  for (const group of active.enemies) {
    group.loot ??= Array.from({ length: group.count }, (_, index) => ({
      ...killLoot(group, active.wave, { multiplier, challenge }, random), claimed: index < (group.killed || 0),
    }));
  }
  active.earned ??= freshLedger();
  active.earned.blueprints ??= {};
}

function applyKill(row, active, group, index) {
  const drop = group.loot[index];
  if (drop.claimed) return null;
  drop.claimed = true;
  group.killed = (group.killed || 0) + 1;
  const earned = active.earned;
  earned.money += drop.money;
  earned.exp += drop.exp;
  row.money = Math.min(Number.MAX_SAFE_INTEGER, Number(row.money) + drop.money);
  row.total_money_earned = Math.min(Number.MAX_SAFE_INTEGER, Number(row.total_money_earned) + drop.money);
  row.total_zombies_killed = Math.min(Number.MAX_SAFE_INTEGER, Number(row.total_zombies_killed) + 1);
  if (drop.blueprint) {
    const type = drop.blueprint;
    row.blueprints[type] = Math.min(Number.MAX_SAFE_INTEGER, (row.blueprints[type] || 0) + 1);
    earned.blueprints[type] = (earned.blueprints[type] || 0) + 1;
  }
  addExpAndLevel(row, drop.exp);
  const today = getTodayDateStr();
  let progress = bumpQuestCount(normalizeDailyQuestProgress(row, today), "kill", 1);
  progress = bumpQuestCount(progress, "money", drop.money);
  if (group.isBoss) progress = bumpQuestCount(progress, "boss", 1);
  row.daily_quest_date = today;
  row.daily_quest_progress = progress;
  return drop;
}

function currentEncounter(row, id) {
  if (!row.active_wave || !id || row.active_wave.id !== id) throw apiError("ไม่มีเวฟที่กำลังเล่นในแท็บนี้");
  return row.active_wave;
}

async function ownerIsLive(active) {
  return active?.owner ? Boolean(await pageLifecycle.ownerIsLive?.(active.owner)) : false;
}

function suspendEncounter(row) {
  const active = row.active_wave;
  if (!active) return;
  prepareLoot(row, active);
  row.interrupted_waves[(active.practice ? "practice-" : "wave-") + active.wave] = active;
  row.active_wave = null;
}
// ----- แปลง row เป็นรูปแบบที่ applyFullGameData() ฝั่ง client ใช้ (ย้ายมาจาก backend/playerState.js) -----
function toClientState(row) {
  return {
    money: Number(row.money),
    diamonds: Number(row.diamonds),
    wave: row.active_wave && row.active_wave.id === encounterId ? row.active_wave.wave : row.wave,
    totalPlayTime: row.total_play_time,
    totalZombiesKilled: Number(row.total_zombies_killed),
    towerInventory: row.tower_inventory,
    placedTowers: row.placed_towers,
    savedTeams: row.saved_teams,
    waveActive: Boolean(row.active_wave),
    playerData: {
      playerId: row.id,
      name: row.name,
      level: row.level,
      exp: Number(row.exp),
      totalMoneyEarned: Number(row.total_money_earned),
      bestWave: row.best_wave,
      upgradeCredit: row.upgrade_credit,
      modules: row.modules,
      blueprints: row.blueprints,
      towerResearch: row.tower_research,
      campaignWave: row.wave,
      interruptedWaves: row.interrupted_waves,
      claimedFirstClears: row.claimed_first_clears,
      firstClearLegacyThrough: row.first_clear_legacy_through,
      healerSupplyClaims: row.healer_supply_claims,
      achievementClaims: row.achievements || {},
      prestigeLevel: row.prestige_level || 0,
      runBestWave: row.run_best_wave,
      prestigeBonus: row.prestige_bonus || { moneyMultiplier: 1 },
      challengeSession: row.challenge_session || null,
      challengeBest: row.challenge_best || {},
      challengeProgress: row.challenge_progress,
      armorSupplyChecked: row.armor_supply_checked,
      airSupplyChecked: row.air_supply_checked,
      airSupplySwap: row.air_supply_swap,
      dailyQuestProgress: row.daily_quest_progress,
      dailyQuestDate: row.daily_quest_date,
      gachaRulesVersion: row.gacha_rules_version,
      retiredGacha: row.retired_gacha,
      // Compatibility for older consumers only; current rolls never earn points.
      supplyPoints: {},
      // While cosmetics are free, availability comes from the catalog on every save version.
      skins: {
        unlocked: Object.fromEntries(Object.keys(TOWER_TYPES).map(type => [type, towerSkinIds(type)])),
        equipped: row.skins?.equipped || {},
      },
      mapTheme: { owned: [...MAP_THEMES], equipped: MAP_THEMES.includes(row.map_theme?.equipped) ? row.map_theme.equipped : "default" },
      zombieSkin: {
        owned: Object.fromEntries(ZOMBIE_TYPES.map(type => [type, zombieSkinsFor(type)])),
        equipped: row.zombie_skin?.equipped || {},
      },
      settings: { sound: true, gameSpeed: 1 },
      loginStreak: row.login_streak,
      lastLoginDate: row.last_login_date || null,
    },
  };
}

function changeTeam(edit) {
  const row = campaignInventoryRow();
  requirePlanning(row);
  const before = holdings(row);
  edit(row);
  assertTransfer(before, row);
  saveRow(row);
  return { state: toClientState(row) };
}

// The recovery mirror is a projection of one committed row. A suspended tab's
// old runtime must never pair its wallet with another team's parked rosters.
function committedMirror() {
  const raw = storage.getItem(ROW_KEY);
  if (!raw) return null;
  const row = JSON.parse(raw);
  if (!row.saved_teams) return null;
  return { ...toClientState(row), balanceVersion: row.balance_version, activeWave: row.active_wave };
}

const actions = {
  unlockTeam: async id => changeTeam(row => unlockTeam(row, id)),
  activateTeam: async (id, generation, conditions) => changeTeam(row => activateTeam(row, id, generation, authoritative ? {} : conditions)),
  renameTeam: async (id, name) => changeTeam(row => {
    const team = teamById(row, id);
    const trimmed = typeof name === "string" && name.trim();
    if (!team.unlocked || !trimmed || trimmed.length > 24) throw apiError("กรุณาใส่ชื่อทีม 1–24 ตัวอักษร");
    team.name = trimmed;
  }),
  getBlueprintBackup: () => storage.getItem(BLUEPRINT_BACKUP_KEY),
  getSurvivalBackup: () => storage.getItem(SURVIVAL_BACKUP_KEY),
  restoreSurvivalBackup: () => {
    if (authoritative) throw apiError("ไม่อนุญาตให้นำเซฟในเครื่องเขียนทับบัญชีออนไลน์");
    const raw = storage.getItem(SURVIVAL_BACKUP_KEY);
    if (!raw) throw apiError("ไม่พบสำเนาเซฟก่อนปรับระบบเอาตัวรอด S2");
    storage.setItem(ROW_KEY, raw);
    challengeRun = null;
  },
  getBalanceBackup: () => storage.getItem(BACKUP_KEY),
  restoreBalanceBackup: () => {
    if (authoritative) throw apiError("ไม่อนุญาตให้นำเซฟในเครื่องเขียนทับบัญชีออนไลน์");
    const raw = storage.getItem(BACKUP_KEY);
    if (!raw) throw apiError("ไม่พบสำเนาเซฟก่อนปรับบาลานซ์");
    storage.setItem(ROW_KEY, raw);
  },

  getState: async ({ restartWave = false } = {}) => {
    if (authoritative && restartWave) throw apiError("กู้คืนเวฟผ่านระบบบัญชีออนไลน์เท่านั้น");
    if (restartWave) challengeRun = null;
    const row = loadRow();
    if (row.challenge_session) return toClientState(row);
    if (restartWave && row.active_wave) {
      if (row.active_wave.owner === pageId || !(await ownerIsLive(row.active_wave))) suspendEncounter(row);
    }
    issueArmorSupply(row);
    issueAirSupply(row);
    issueHealerSupply(row);
    if (row.level === 1 && row.exp >= expToNextLevel(1)) addExpAndLevel(row, 0);
    saveRow(row);
    return toClientState(row);
  },

  renamePlayer: async name => {
    if (authoritative && typeof name !== "string") throw apiError("ชื่อผู้เล่นไม่ถูกต้อง");
    const trimmed = String(name).trim().slice(0, 16);
    if (!trimmed) throw apiError("กรุณาใส่ชื่อผู้เล่น");
    const row = loadRow();
    row.name = trimmed;
    saveRow(row);
    return toClientState(row);
  },

  heartbeat: async (deltaSeconds) => {
    const row = loadRow();
    const delta = Math.max(0, Math.min(30, Number(deltaSeconds) || 0));
    row.total_play_time = (row.total_play_time || 0) + delta;
    saveRow(row);
    return { ok: true };
  },

  startWave: async ({ practice = false, practiceStage, generation } = {}) => {
    const row = loadRow();
    if (generation != null && generation !== row.saved_teams?.generation) throw apiError("ทีมที่ใช้งานเปลี่ยนแล้ว");
    const waveNumber = practice ? (practiceStage ?? practiceWave(row.best_wave)) : row.wave;
    if (practice && (row.challenge_session || !Number.isSafeInteger(waveNumber) || waveNumber < 1 || waveNumber >= row.best_wave)) throw apiError("ยังไม่มีเวฟที่กลับไปฝึกได้");
    if (row.active_wave) {
      if (row.active_wave.owner === pageId || !pageLifecycle.supportsLocks || await ownerIsLive(row.active_wave)) {
        throw apiError("เวฟนี้เริ่มแล้ว");
      }
      suspendEncounter(row);
    }
    if (!row.placed_towers.length) throw apiError("วางป้อมก่อนเริ่มเวฟ");
    if (row.challenge_session) {
      if (row.challenge_session.endReason) throw apiError("รอบท้าทายจบแล้ว");
      const session = row.challenge_session;
      const mission = getChallengeDefinition(session.id, waveNumber);
      session.waveStartedAt = row.total_play_time;
      session.timeLimitSeconds = mission.timeLimitSeconds;
      session.waveDeadline = mission.timeLimitSeconds ? row.total_play_time + mission.timeLimitSeconds : null;
    }
    checkArenaReservations(row);
    const key = (practice ? "practice-" : "wave-") + waveNumber;
    if (practice) for (const previous of Object.keys(row.interrupted_waves)) {
      if (previous.startsWith("practice-") && previous !== key) delete row.interrupted_waves[previous];
    }
    const active = row.interrupted_waves[key] ?? { wave: waveNumber, practice, enemies: battleEnemies(row, waveNumber) };
    delete row.interrupted_waves[key];
    prepareLoot(row, active);
    active.id = pageId + "-" + ++sequence;
    active.owner = pageId;
    row.active_wave = active;
    saveRow(row);
    encounterId = active.id;
    const enemies = active.enemies.map(({ loot, killed, ...group }) => group);
    return { state: toClientState(row), wave: waveNumber, encounterId, enemies, challengeSession: row.challenge_session };
  },

  killZombie: async (groupIndex, index, id = encounterId) => {
    const row = loadRow();
    const active = currentEncounter(row, id);
    const group = Number.isInteger(groupIndex) && active.enemies[groupIndex];
    if (!group || !Number.isInteger(index) || index < 0 || index >= group.count) throw apiError("ไม่พบซอมบี้ตัวนี้ในเวฟ");
    const drop = applyKill(row, active, group, index);
    if (drop) saveRow(row);
    return { rewardMoney: drop?.money || 0, rewardDiamonds: 0, rewardExp: drop?.exp || 0,
      blueprint: drop?.blueprint || null, state: toClientState(row) };
  },

  completeWave: async (id = encounterId) => {
    const row = loadRow();
    const activeWave = currentEncounter(row, id);
    for (const tower of row.placed_towers) delete tower.condition;
    const session = row.challenge_session;
    if (session?.waveDeadline != null && row.total_play_time >= session.waveDeadline) {
      const challengeCompleted = settleChallengeWave(row, "หมดเวลาภารกิจ");
      return { challengeCompleted, nextWavePreview: [], state: toClientState(row) };
    }

    const before = { ...activeWave.earned };
    for (const group of activeWave.enemies) {
      for (let index = 0; index < group.count; index++) applyKill(row, activeWave, group, index);
    }
    const newWave = activeWave.practice ? row.wave : activeWave.wave + 1;
    const waveLoot = activeWave.earned;
    let challengeCleared = null;
    let firstClearDiamonds = 0, firstClearGold = 0, repeatDiamonds = 0, supplyTower = null;
    if (session) {
      challengeCleared = settleChallengeWave(row);
      if (!challengeCleared.success) {
        return { challengeCompleted: challengeCleared, nextWavePreview: [], state: toClientState(row) };
      }
    } else if (activeWave.wave % 5 === 0) {
      const first = !activeWave.practice && activeWave.wave > row.first_clear_legacy_through && !row.claimed_first_clears[activeWave.wave];
      if (first) row.claimed_first_clears[activeWave.wave] = true;
      const bonus = milestoneLoot(activeWave.wave, first);
      firstClearDiamonds = bonus.firstDiamonds;
      firstClearGold = bonus.gold;
      repeatDiamonds = bonus.repeatDiamonds;
      supplyTower = bonus.tower;
      if (supplyTower === "sharpshooter1") {
        const longAir = type => canAttackAir(type) && TOWER_TYPES[type].range >= TOWER_TYPES.sharpshooter1.range;
        if (allMembers(row).some(t => longAir(t.type)) ||
            Object.entries(row.tower_inventory).some(([type,count]) => count > 0 && longAir(type))) supplyTower = null;
      }
      if (supplyTower) row.tower_inventory[supplyTower] = (row.tower_inventory[supplyTower] || 0) + 1;
      row.diamonds = Math.min(Number.MAX_SAFE_INTEGER, Number(row.diamonds) + firstClearDiamonds + repeatDiamonds);
      row.money = Math.min(Number.MAX_SAFE_INTEGER, row.money + firstClearGold);
      row.total_money_earned = Math.min(Number.MAX_SAFE_INTEGER, row.total_money_earned + firstClearGold);
    }

    let moduleParts = 0;
    if (!session && activeWave.wave % 10 === 0) {
      moduleParts = firstClearDiamonds ? MODULE_COST.firstBoss : MODULE_COST.repeatBoss;
      row.modules.parts += moduleParts;
      if (firstClearDiamonds) row.modules.offers.push({ wave: activeWave.wave, choices: rollModuleOffer(random) });
    }
    const nextWavePreview = previewRoster(battleEnemies(row, newWave));

    row.wave = newWave;
    row.best_wave = Math.max(row.best_wave, newWave);
    row.run_best_wave = Math.max(row.run_best_wave, newWave);
    const armorSupplyGranted = !session && issueArmorSupply(row);
    const airSupplyGranted = !session && issueAirSupply(row);
    const healerSupplyGranted = !session ? issueHealerSupply(row) : 0;

    row.active_wave = null;

    const today = getTodayDateStr();
    let questProgress = normalizeDailyQuestProgress(row, today);
    questProgress = bumpQuestCount(questProgress, "wave", 1);
    if (firstClearGold) questProgress = bumpQuestCount(questProgress, "money", firstClearGold);
    row.daily_quest_progress = questProgress;
    row.daily_quest_date = today;

    saveRow(row);

    return {
      completedWave: activeWave.wave, practice: Boolean(activeWave.practice), nextWavePreview, waveLoot,
      rewardMoney: waveLoot.money - before.money + firstClearGold, rewardDiamonds: firstClearDiamonds + repeatDiamonds, rewardExp: waveLoot.exp - before.exp,
      repeatDiamonds, supplyTower,
      challengeCompleted: null, challengeCleared, firstClearDiamonds, firstClearGold, moduleParts,
      armorSupplyGranted, airSupplyGranted, healerSupplyGranted, state: toClientState(row),
    };
  },

  failWave: async (id = encounterId) => {
    const row = loadRow();
    const active = currentEncounter(row, id);
    for (const tower of row.placed_towers) delete tower.condition;
    if (row.challenge_session) {
      if (row.challenge_session.endReason) throw apiError("รอบท้าทายจบแล้ว");
      const deadline = row.challenge_session.waveDeadline;
      const expired = deadline != null && row.total_play_time >= deadline;
      const challengeFailed = settleChallengeWave(row, expired ? "หมดเวลาภารกิจ" : "ป้องกันเวฟไม่สำเร็จ");
      return { state: toClientState(row), challengeFailed };
    }
    row.active_wave = null;
    row.challenge_session = null;
    saveRow(row);
    return { state: toClientState(row), challengeFailed: null, waveLoot: active.earned };
  },

  placeTower: async (type, slotIndex, context) => {
    const row = loadRow();
    const before = holdings(row);
    const placedTowers = editRoster(row, context, slotIndex);
    requirePlanning(row);
    if (!Object.hasOwn(TOWER_TYPES, type)) throw apiError("ไม่รู้จักป้อมชนิดนี้");
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= 10) throw apiError("ไม่พบช่องวางป้อม");
    const inventory = row.tower_inventory || {};
    if (row.challenge_session?.id === "one_tower") {
      const allowed = row.challenge_session.allowedTowerType;
      if (allowed && allowed !== type) throw apiError("Challenge นี้ใช้ป้อมได้เพียงชนิดเดียว");
    }
    if (placedTowers.some(t => t.slotIndex === slotIndex)) throw apiError("ช่องนี้มีป้อมอยู่แล้ว");
    const limit = getTowerLimit(row.challenge_session, 10);
    if (placedTowers.length >= limit) throw apiError(`สนามนี้วางได้เพียง ${limit} ป้อม`);

    if (!(inventory[type] > 0)) throw apiError("ไม่มีป้อมชนิดนี้ในคลัง");
    checkArenaReservations(row, type);
    inventory[type] -= 1;
    if (canAttackAir(type)) row.air_supply_swap = false;
    placedTowers.push({ id: pageId + "-tower-" + ++sequence, slotIndex, type, level: 1, totalInvest: 0 });

    if (row.challenge_session?.id === "one_tower" && !row.challenge_session.allowedTowerType) {
      row.challenge_session = { ...row.challenge_session, allowedTowerType: type };
    }
    row.tower_inventory = inventory;
    assertTransfer(before, row);
    saveRow(row);
    return { state: toClientState(row) };
  },

  deployAirSupply: async (slotIndex, context) => {
    const row = campaignInventoryRow();
    const before = holdings(row);
    const placedTowers = editRoster(row, context, slotIndex);
    if (!row.air_supply_swap || !(row.tower_inventory.rapid > 0)) throw apiError("ใช้สิทธิ์วางป้อมเสบียงแล้ว");
    if (row.active_wave) throw apiError("สลับป้อมเสบียงได้ระหว่างเตรียมเวฟ");
    const tower = placedTowers.find(t => t.slotIndex === slotIndex);
    if (!tower || canAttackAir(tower.type)) throw apiError("เลือกช่องป้อมที่ยังยิงอากาศไม่ได้");
    row.tower_inventory[tower.type] = (row.tower_inventory[tower.type] || 0) + 1;
    refundInvestment(row, tower);
    row.tower_inventory.rapid--;
    placedTowers[placedTowers.indexOf(tower)] = { id: pageId + "-tower-" + ++sequence, slotIndex, type: "rapid", level: 1, totalInvest: 0 };
    row.air_supply_swap = false;
    assertTransfer(before, row);
    saveRow(row);
    return { state: toClientState(row) };
  },

  upgradeTower: async (slotIndex, context) => {
    const row = loadRow();
    const before = holdings(row);
    const placedTowers = editRoster(row, context, slotIndex);
    requirePlanning(row);
    if (row.challenge_session?.id === "no_upgrade") throw apiError("Challenge No Upgrade ห้ามอัปเกรดป้อม");
    const tower = placedTowers.find(t => t.slotIndex === slotIndex);
    if (!tower) throw apiError("ไม่พบป้อมในช่องนี้");
    const maxLevel = getMaxLevel(tower.type);
    if (tower.level >= maxLevel) throw apiError("เลเวลสูงสุดแล้ว");
    const cost = upgradePrice(tower.type, tower.level);
    const fromCredit = Math.min(row.upgrade_credit, cost);
    if (row.money < cost - fromCredit) throw apiError("เหรียญไม่พอ");
    row.upgrade_credit -= fromCredit;
    row.money -= cost - fromCredit;
    tower.level++;
    tower.totalInvest = (tower.totalInvest || 0) + cost;
    if (fromCredit) tower.creditInvest = (tower.creditInvest || 0) + fromCredit;
    assertTransfer(before, row);
    saveRow(row);
    return { state: toClientState(row) };
  },

  moveTower: async (from, to, context) => {
    const row = loadRow();
    const before = holdings(row);
    const placedTowers = editRoster(row, context, from);
    if (row.active_wave) throw apiError("ย้ายป้อมได้ระหว่างเตรียมเวฟ");
    if (!Number.isInteger(to) || to < 0 || to >= 10 || to === from) throw apiError("เลือกช่องปลายทางใหม่");
    const source = placedTowers.find(t => t.slotIndex === from);
    if (!source) throw apiError("ไม่พบป้อมที่จะย้าย");
    const other = placedTowers.find(t => t.slotIndex === to);
    // A saved-team formation picker must not silently swap a different
    // destination member if another tab changed that slot while it was open.
    if (context && Object.hasOwn(context, "destinationExpected")) {
      editRoster(row, { ...context, expected: context.destinationExpected,
        memberVersion: context.destinationMemberVersion }, to);
    }
    source.slotIndex = to;
    if (other) other.slotIndex = from;
    assertTransfer(before, row);
    saveRow(row);
    return { state: toClientState(row) };
  },

  setTowerTarget: async (slotIndex, setting, value, context) => {
    const row = loadRow();
    const before = holdings(row);
    const placedTowers = editRoster(row, context, slotIndex);
    const tower = placedTowers.find(t => t.slotIndex === slotIndex);
    if (!tower) throw apiError("ไม่พบป้อมในช่องนี้");
    const modes = ["nearest", "maxHpLow", "maxHpHigh", "hpPercentLow", "bossFirst"];
    if (!(setting === "targetMode" && modes.includes(value)) &&
        !(setting === "targetPriority" && ["ground", "air"].includes(value))) throw apiError("ไม่พบโหมดเล็งนี้");
    tower[setting] = value;
    assertTransfer(before, row);
    saveRow(row);
    return { state: toClientState(row) };
  },

  sellTower: async (slotIndex, context) => {
    const row = loadRow();
    const before = holdings(row);
    const placedTowers = editRoster(row, context, slotIndex);
    if (row.active_wave) throw apiError("คืนป้อมได้ระหว่างเตรียมเวฟ");
    const idx = placedTowers.findIndex(t => t.slotIndex === slotIndex);
    if (idx === -1) throw apiError("ไม่พบป้อมในช่องนี้");
    const [tower] = placedTowers.splice(idx, 1);
    refundInvestment(row, tower);
    const inventory = row.tower_inventory || {};
    inventory[tower.type] = (inventory[tower.type] || 0) + 1;
    row.tower_inventory = inventory;
    assertTransfer(before, row);
    saveRow(row);
    return { state: toClientState(row) };
  },

  craftTower: async type => {
    const row = campaignInventoryRow();
    requirePlanning(row);
    if (!Object.hasOwn(BLUEPRINTS, type)) throw apiError("ไม่พบพิมพ์เขียวป้อมนี้");
    const recipe = BLUEPRINTS[type];
    const sheets = row.blueprints[type] || 0;
    const owned = row.tower_inventory[type] || 0;
    if (row.best_wave < recipe.firstWave) throw apiError("ยังไม่ปลดล็อกป้อมนี้");
    if (!Number.isSafeInteger(sheets) || sheets < recipe.sheets) throw apiError("พิมพ์เขียวไม่พอ");
    if (!Number.isSafeInteger(row.diamonds) || row.diamonds < recipe.diamonds) throw apiError("เพชรไม่พอ");
    if (!Number.isSafeInteger(owned) || owned >= Number.MAX_SAFE_INTEGER) throw apiError("คลังป้อมเต็ม");
    row.blueprints[type] -= recipe.sheets;
    row.diamonds -= recipe.diamonds;
    row.tower_inventory[type] = owned + 1;
    const today = getTodayDateStr();
    row.daily_quest_progress = bumpQuestCount(normalizeDailyQuestProgress(row, today), "craft", 1);
    row.daily_quest_date = today;
    saveRow(row);
    return { type, state: toClientState(row) };
  },

  researchTower: async type => {
    const row = campaignInventoryRow();
    requirePlanning(row);
    if (!Object.hasOwn(BLUEPRINTS, type)) throw apiError("ไม่พบป้อมนี้");
    const forms = [type, type + "_evo1"];
    if (!forms.some(t => row.tower_inventory[t] > 0) && !allMembers(row).some(t => forms.includes(t.type))) throw apiError("ต้องมีป้อมชนิดนี้ก่อนวิจัย");
    const rank = row.tower_research[type] || 0;
    if (!Number.isSafeInteger(rank) || rank < 0 || rank >= researchLimit(row.best_wave)) throw apiError("ยังไม่ถึงด่านที่ปลดล็อกขั้นถัดไป");
    const cost = researchCost(rank);
    if (row.money < cost) throw apiError("เหรียญไม่พอ");
    row.money -= cost;
    row.tower_research[type] = rank + 1;
    saveRow(row);
    return { state: toClientState(row) };
  },

  rollGacha: async () => { throw apiError("ปิดการสุ่มป้อมแล้ว"); },
  recruitTower: async () => {
    // Retired direct purchases cannot charge money or grant inventory, including stale callers.
    throw apiError("ยกเลิกการซื้อป้อมโดยตรงแล้ว");
  },

  exchangeTower: async () => {
    // Keep a rejecting endpoint for stale callers. Do not load, migrate or save
    // anything here: retired points can never turn into a selected tower.
    throw apiError("ยกเลิกการแลกแต้มกาชาแล้ว");
  },

  claimBossModule: async (wave, id) => {
    const row = campaignInventoryRow();
    const index = row.modules.offers.findIndex(offer => offer.wave === wave);
    if (!row.modules.offers[index]?.choices.includes(id)) throw apiError("ไม่มีโมดูลนี้ในรางวัลที่รอรับ");
    row.modules.offers.splice(index, 1);
    storeModule(row, id);
    saveRow(row);
    return { state: toClientState(row) };
  },

  craftModule: async id => {
    const row = campaignInventoryRow();
    if (!Object.hasOwn(MODULES, id)) throw apiError("ไม่พบโมดูลนี้");
    if (row.modules.parts < MODULE_COST.craft) throw apiError("ชิ้นส่วนไม่พอ");
    row.modules.parts -= MODULE_COST.craft;
    storeModule(row, id);
    saveRow(row);
    return { state: toClientState(row) };
  },

  salvageModule: async id => {
    const row = campaignInventoryRow();
    if (!Object.hasOwn(MODULES, id) || !hasSpareModule(row.modules.stock, allMembers(row), id)) {
      throw apiError("ย่อยได้เฉพาะโมดูลสำรองที่ซ้ำกัน");
    }
    row.modules.stock[id]--;
    row.modules.parts += MODULE_COST.salvage;
    saveRow(row);
    return { state: toClientState(row) };
  },

  equipModule: async (slotIndex, slot, id, context) => {
    const row = campaignInventoryRow();
    const before = holdings(row);
    if (row.active_wave) throw apiError("เปลี่ยนโมดูลได้ระหว่างเตรียมเวฟ");
    const tower = editRoster(row, context, slotIndex).find(t => t.slotIndex === slotIndex);
    if (!tower || !["attack", "utility"].includes(slot)) throw apiError("ไม่พบช่องโมดูล");
    const equipped = tower.modules ??= {};
    if (id != null && !moduleFits(tower.type, slot, id)) throw apiError("โมดูลไม่เหมาะกับช่องนี้");
    if (id === equipped[slot]) return { state: toClientState(row) };
    if (id != null && !(row.modules.stock[id] > 0)) throw apiError("ไม่มีโมดูลนี้ในคลัง");
    if (equipped[slot]) storeModule(row, equipped[slot]);
    if (id == null) delete equipped[slot];
    else {
      row.modules.stock[id]--;
      equipped[slot] = id;
    }
    assertTransfer(before, row);
    saveRow(row);
    return { state: toClientState(row) };
  },

  evolve: async (type, slotIndex = null, context) => {
    const row = campaignInventoryRow();
    requirePlanning(row);
    const data = EVOLVE_TREE[type];
    if (!Object.hasOwn(EVOLVE_TREE, type)) throw apiError("ป้อมนี้อีโวไม่ได้");
    const inventory = row.tower_inventory || {};
    const placed = slotIndex !== null;
    const need = placed ? data.need - 1 : data.need;
    if (!(inventory[type] >= need)) throw apiError(`ต้องมีป้อมชนิดนี้ในคลังอย่างน้อย ${need} ตัว`);
    if (placed) {
      const tower = editRoster(row, context, slotIndex).find(t => t.slotIndex === slotIndex && t.type === type);
      if (!tower) throw apiError("ไม่พบป้อมหลักในช่องที่เลือก");
      tower.type = data.next;
    } else {
      inventory[data.next] = (inventory[data.next] || 0) + 1;
    }
    inventory[type] -= need;
    row.tower_inventory = inventory;
    saveRow(row);
    return { next: data.next, state: toClientState(row) };
  },

  equipTowerSkin: async (type, skinId) => {
    if (!Object.hasOwn(TOWER_TYPES, type)) throw apiError("ไม่รู้จักป้อมชนิดนี้");
    if (!towerSkinIds(type).includes(skinId)) throw apiError("ไม่มีสกินนี้สำหรับป้อมชนิดนี้");
    const campaign = loadCampaignRow();
    return saveCosmetic(campaign, "skins", { ...campaign.skins?.equipped, [type]: skinId });
  },

  equipMapTheme: async (theme) => {
    if (!MAP_THEMES.includes(theme)) throw apiError("ไม่รู้จักธีมนี้");
    return saveCosmetic(loadCampaignRow(), "map_theme", theme);
  },

  equipZombieSkin: async (type, skinName) => {
    if (type === "boss_ground_melee" || type === "boss_air_melee") type = type.replace("_melee", "");
    if (!ZOMBIE_TYPES.includes(type)) throw apiError("ไม่รู้จักซอมบี้ชนิดนี้");
    if (!zombieSkinsFor(type).includes(skinName)) throw apiError("ไม่มีสกินนี้สำหรับซอมบี้ชนิดนี้");
    const campaign = loadCampaignRow();
    return saveCosmetic(campaign, "zombie_skin", { ...campaign.zombie_skin?.equipped, [type]: skinName });
  },

  getAchievements: async () => {
    const row = loadRow();
    const claimedMap = row.achievements || {};
    const achievements = ACHIEVEMENTS.map((def) => ({
      id: def.id, name: def.name, desc: def.desc, reward: def.reward,
      unlocked: evaluateAchievement(row, def), claimed: !!claimedMap[def.id],
    }));
    return { achievements };
  },

  claimAchievement: async (id) => {
    const row = loadRow();
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) throw apiError("ไม่รู้จักความสำเร็จนี้");
    const claimedMap = row.achievements || {};
    if (claimedMap[def.id]) throw apiError("รับรางวัลความสำเร็จนี้ไปแล้ว");
    if (!evaluateAchievement(row, def)) throw apiError("ยังไม่ปลดล็อกความสำเร็จนี้");
    const rewardMoney = def.reward.money || 0;
    const rewardDiamonds = def.reward.diamonds || 0;
    row.achievements = { ...claimedMap, [def.id]: true };
    row.money = Number(row.money) + rewardMoney;
    row.diamonds = Number(row.diamonds) + rewardDiamonds;
    row.total_money_earned = Number(row.total_money_earned) + rewardMoney;
    saveRow(row);
    return { rewardMoney, rewardDiamonds, state: toClientState(row) };
  },

  // ออฟไลน์: ไม่มีผู้เล่นคนอื่นให้เทียบอีกต่อไป โชว์แค่ตัวเองเป็นอันดับ 1 เสมอ
  // (ระบบ leaderboard ข้ามเครื่องต้องมี server ถึงจะทำได้จริง — รอไว้ค่อยทำตอนกลับมาทำออนไลน์)
  getLeaderboard: async (limit = 50) => {
    const row = loadRow();
    return { leaderboard: [{ playerId: row.id, rank: 1, name: row.name, bestWave: row.best_wave, level: row.level }] };
  },
  getMyRank: async () => {
    const row = loadRow();
    return { playerId: row.id, rank: 1, name: row.name, bestWave: row.best_wave, level: row.level };
  },

  claimDailyLogin: async () => {
    const row = loadRow();
    const today = getTodayDateStr();
    if (row.last_login_date === today) throw apiError("รับรางวัลล็อกอินวันนี้ไปแล้ว");
    const isConsecutive = !!row.last_login_date && daysBetween(row.last_login_date, today) === 1;
    const newStreak = isConsecutive ? row.login_streak + 1 : 1;
    const reward = getDailyReward(newStreak);
    const cycleDay = getCycleDay(newStreak);
    row.login_streak = newStreak;
    row.last_login_date = today;
    row.money = Number(row.money) + reward.money;
    row.diamonds = Number(row.diamonds) + reward.diamonds;
    row.total_money_earned = Number(row.total_money_earned) + reward.money;
    saveRow(row);
    return {
      rewardMoney: reward.money, rewardDiamonds: reward.diamonds,
      loginStreak: newStreak, cycleDay, cycleLength: DAILY_LOGIN_REWARDS.length,
      state: toClientState(row),
    };
  },

  getDailyQuests: async () => {
    const row = loadRow();
    const today = getTodayDateStr();
    const progress = normalizeDailyQuestProgress(row, today);
    const quests = selectDailyQuests(PLAYER_ID, today);
    return {
      date: today,
      quests: quests.map((def) => ({
        id: def.id, name: def.name, desc: def.desc, type: def.type, target: def.target, reward: def.reward,
        progress: Math.min(Number(progress.counts?.[def.type]) || 0, def.target),
        completed: evaluateDailyQuest(progress, def),
        claimed: !!progress.claimed?.includes(def.id),
      })),
    };
  },

  claimDailyQuest: async (id) => {
    const row = loadRow();
    const today = getTodayDateStr();
    const quests = selectDailyQuests(PLAYER_ID, today);
    const def = quests.find((q) => q.id === id);
    if (!def) throw apiError("ไม่พบเควสนี้ในชุดของวันนี้");
    const progress = normalizeDailyQuestProgress(row, today);
    if (progress.claimed?.includes(def.id)) throw apiError("รับรางวัลเควสนี้ไปแล้ว");
    if (!evaluateDailyQuest(progress, def)) throw apiError("ยังทำเควสนี้ไม่สำเร็จ");
    const rewardMoney = def.reward.money || 0;
    const rewardDiamonds = def.reward.diamonds || 0;
    row.daily_quest_progress = { ...progress, claimed: [...(progress.claimed || []), def.id] };
    row.daily_quest_date = today;
    row.money = Number(row.money) + rewardMoney;
    row.diamonds = Number(row.diamonds) + rewardDiamonds;
    row.total_money_earned = Number(row.total_money_earned) + rewardMoney;
    saveRow(row);
    return { rewardMoney, rewardDiamonds, state: toClientState(row) };
  },

  getPrestige: async () => {
    const row = loadCampaignRow();
    const level = Number(row.prestige_level) || 0;
    const moneyMultiplier = getPrestigeMoneyMultiplier(row);
    const blockedReason = challengeRun ? "กลับฐานก่อนเกิดใหม่" : row.active_wave ? "จบหรือถอนกำลังจากเวฟปัจจุบันก่อน" : null;
    return { prestigeLevel: level, moneyMultiplier, runBestWave: row.run_best_wave,
      requiredBestWave: PRESTIGE_REQUIRED_WAVE, maxBattleSpeed: level >= 1 ? 2 : 1, blockedReason,
      canPrestige: !blockedReason && row.run_best_wave >= PRESTIGE_REQUIRED_WAVE };
  },

  prestige: async () => {
    const row = campaignInventoryRow();
    const before = holdings(row);
    if (row.active_wave) throw apiError("ต้องจบหรือแพ้เวฟที่กำลังเล่นอยู่ก่อนเกิดใหม่");
    if (row.run_best_wave < PRESTIGE_REQUIRED_WAVE) throw apiError(`รอบนี้ต้องไปถึงเวฟ ${PRESTIGE_REQUIRED_WAVE} ก่อนจึงจะเกิดใหม่ได้`);
    const nextLevel = (Number(row.prestige_level) || 0) + 1;
    const moneyMultiplier = 1 + nextLevel * PRESTIGE_MONEY_BONUS_PER_LEVEL;
    for (const tower of allMembers(row)) {
      row.tower_inventory[tower.type] = (row.tower_inventory[tower.type] || 0) + 1;
      returnModules(row, tower);
      row.upgrade_credit += tower.creditInvest || 0;
    }
    row.interrupted_waves = {};
    row.run_best_wave = 1;
    row.challenge_session = null;
    row.money = PRESTIGE_START_MONEY;
    row.wave = 1;
    row.placed_towers = [];
    for (const team of row.saved_teams.teams) if (team.towers) team.towers = [];
    row.saved_teams.generation++;
    row.active_wave = null;
    row.prestige_level = nextLevel;
    row.prestige_bonus = { moneyMultiplier };
    assertTransfer(before, row);
    saveRow(row);
    return { prestigeLevel: nextLevel, moneyMultiplier, state: toClientState(row) };
  },

  getChallenges: async () => {
    const row = loadCampaignRow();
    return {
      challenges: Object.keys(CHALLENGES).map(id => {
        const wavesCleared = challengeLevelFor(row.challenge_progress[id] || 0) - 1;
        return {
          ...getChallengeDefinition(id, challengeLevelFor(wavesCleared)), wavesCleared,
          best: challengeRecord(row, id), legacyBest: legacyChallengeRecord(row, id),
        };
      }),
    };
  },

  startChallenge: async id => {
    if (!Object.hasOwn(CHALLENGES, id)) throw apiError("ไม่พบภารกิจนี้");
    if (challengeRun) throw apiError("กำลังอยู่ในสนามท้าทาย");
    const campaign = loadCampaignRow();
    if (campaign.active_wave) throw apiError("ถอนกำลังหรือจบเวฟแคมเปญก่อนเข้าสนามท้าทาย");
    const level = challengeLevelFor(campaign.challenge_progress[id] || 0);
    const mission = getChallengeDefinition(id, level);
    const session = { id, level, timeLimitSeconds: mission.timeLimitSeconds, waveStartedAt: null,
      waveDeadline: null, wavesCompleted: 0, allowedTowerType: null, bankedRewards: { money: 0, diamonds: 0 } };
    const inventory = { ...campaign.tower_inventory };
    challengeRun = { ...createDefaultRow(), wave: level, best_wave: level, run_best_wave: level,
      skins: campaign.skins, zombie_skin: campaign.zombie_skin, map_theme: campaign.map_theme,
      money: mission.startingMoney, diamonds: 0, tower_inventory: inventory, challenge_session: session };
    return { state: toClientState(challengeRun) };
  },

  exitChallenge: async () => {
    // Read the campaign before discarding the arena so a read failure leaves
    // the current attempt intact. Cleared checkpoints are already banked.
    const campaign = toClientState(loadCampaignRow());
    const session = challengeRun?.challenge_session;
    const summary = session ? { id: session.id, level: session.level, wavesCompleted: session.wavesCompleted,
      rewards: { ...session.bankedRewards }, reason: session.endReason || "จบการท้าทายด้วยตนเอง" } : null;
    challengeRun = null;
    return { state: campaign, summary };
  },

  getChallengeLeaderboard: async (id, limit = 50, level) => {
    if (!getChallengeDefinition(id, level)) throw apiError("ไม่พบภารกิจหรือระดับนี้");
    const row = loadCampaignRow();
    const best = challengeRecord(row, id, level) ?? (level === undefined ? legacyChallengeRecord(row, id) : null);
    const leaderboard = best && limit > 0 ? [{ ...best, rank: 1, name: row.name, level: row.level }] : [];
    return { challengeId: id, leaderboard };
  },
  getMyChallengeLeaderboard: async (id, level) => {
    if (!getChallengeDefinition(id, level)) throw apiError("ไม่พบภารกิจหรือระดับนี้");
    const row = loadCampaignRow();
    const best = challengeRecord(row, id, level) ?? (level === undefined ? legacyChallengeRecord(row, id) : null);
    return { challengeId: id, rank: best ? 1 : null, best: best ?? null };
  },
};


// The browser supplies its cross-tab transaction; the server commits the whole
// exported result through its own atomic, revision-checked repository.
const api = Object.fromEntries(Object.entries(actions).map(([name, action]) => {
  if (["getBalanceBackup", "getSurvivalBackup", "getBlueprintBackup"].includes(name)) return [name, action];
  return [name, (...args) => {
    if (name === "startWave" && pageLifecycle.supportsLocks) {
      return Promise.resolve(pageLifecycle.register?.(pageId)).then(() => transaction(() => action(...args)));
    }
    return transaction(() => action(...args));
  }];
}));

return {
  api,
  committedMirror,
  clientState: () => toClientState(loadRow()),
  exportState: () => structuredClone({ campaign: loadCampaignRow(), challenge: challengeRun, encounterId }),
  // Internal verifier adapter, deliberately absent from api and the HTTP
  // command allowlist. All inputs here must come from the server replay.
  applyVerifiedBattleProgress({ kills, elapsedSeconds, targets = [] }) {
    if (!authoritative) throw apiError("ต้องใช้สถานะการต่อสู้จากเซิร์ฟเวอร์");
    const row = loadRow();
    const active = currentEncounter(row, encounterId);
    if (!Array.isArray(kills) || kills.length > 4096 || !Number.isFinite(elapsedSeconds) || elapsedSeconds < 0 || elapsedSeconds > 2.000001) throw apiError("ช่วงตรวจสอบการต่อสู้ไม่ถูกต้อง");
    for (const [groupIndex, ordinal] of kills) {
      const group = Number.isInteger(groupIndex) && active.enemies[groupIndex];
      if (!group || !Number.isInteger(ordinal) || ordinal < 0 || ordinal >= group.count) throw apiError("ไม่พบซอมบี้ในผลตรวจสอบ");
      applyKill(row, active, group, ordinal);
    }
    row.total_play_time = (row.total_play_time || 0) + elapsedSeconds;
    for (const target of targets) {
      const tower = row.placed_towers.find(t => t.slotIndex === target.slot);
      if (tower) { tower.targetMode = target.mode; tower.targetPriority = target.priority; }
    }
    saveRow(row);
    return toClientState(row);
  },
};
}
