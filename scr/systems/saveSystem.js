import { committedMirror } from "./api.js";
import { isOnlineMode } from "../services/onlineTransport.js";
import { restoreCondition, captureConditions } from "./savedTeams.js";
import { BALANCE_VERSION } from "./balanceSave.js";
import { state } from "../core/state.js";
import { pendingPlayTime } from "../core/playTime.js";
import { playerData, setPlayerData, ensurePlayerDataShape } from "./playerData.js";
import { Tower } from "../entities/Tower.js";
import { TOWER_TYPES, MAX_TOWER_LEVEL } from "../data/towerTypes.js";
import { EVOLVE_TREE } from "../data/evolveTree.js";
import { setTowerStats } from "../data/towerUpgrades.js";
import { checkNewlyUnlockedAchievements } from "./achievementSystem.js";
import { updateUI } from "../ui/hud.js";

export function getFullGameData() {
  const conditions = captureConditions(state.towers.filter(t => Number.isFinite(t.maxHp)));
  return {
    savedTeams: state.savedTeams,
    balanceVersion: BALANCE_VERSION, playerData, money: state.money, diamonds: state.diamonds, wave: state.wave,
    towerInventory: state.towerInventory, totalPlayTime: state.totalPlayTime,
    totalZombiesKilled: state.totalZombiesKilled,
    placedTowers: state.towers.map(tower => ({
      id: tower.id, condition: conditions[tower.id], slotIndex: tower.slot.index, type: tower.type, level: tower.level, totalInvest: tower.totalInvest,
      modules: tower.modules, creditInvest: tower.creditInvest, targetMode: tower.targetMode, targetPriority: tower.targetPriority,
    })),
  };
}

function reconcileTowers(savedTowers, research = {}, changedTeam = false) {
  const previous = new Map(changedTeam ? [] : state.towers.map(t => [t.id ?? t.slot.index, t]));
  const selected = state.selectedTower;
  state.towers.length = 0;
  for (const slot of state.buildSlots) {
    slot.occupied = false;
    slot.towerRef = null;
  }
  for (const saved of savedTowers) {
    const slot = state.buildSlots[saved?.slotIndex];
    const config = TOWER_TYPES[saved?.type];
    if (!slot || slot.occupied || !config) continue;
    const level = Math.min(config.maxLevel || MAX_TOWER_LEVEL, Math.max(1, Number(saved.level) || 1));
    let tower = previous.get(saved.id ?? slot.index);
    const evolved = tower && EVOLVE_TREE[tower.type]?.next === saved.type && tower.level === level;
    if (evolved) tower.type = saved.type;
    const fresh = !tower || tower.type !== saved.type || tower.level > level;
    if (fresh) {
      tower = new Tower(slot.x, slot.y, saved.type);
    }
    const modules = saved.modules || {};
    const rank = research[saved.type.replace(/_evo1$/, "")] || 0;
    if (evolved || (tower.research || 0) !== rank || tower.level !== level || tower.modules.attack !== modules.attack || tower.modules.utility !== modules.utility) {
      setTowerStats(tower, level, modules, rank);
    }
    tower.totalInvest = saved.totalInvest || 0;
    tower.creditInvest = saved.creditInvest || 0;
    tower.targetMode = saved.targetMode ?? tower.targetMode;
    tower.targetPriority = saved.targetPriority ?? tower.targetPriority;
    if (fresh) restoreCondition(tower, saved.condition);
    tower.id = saved.id;
    tower.x = slot.x;
    tower.y = slot.y;
    tower.slot = slot;
    slot.occupied = true;
    slot.towerRef = tower;
    state.towers.push(tower);
  }
  if (selected) state.selectedTower = state.towers.includes(selected) ? selected : null;
}

export function applyFullGameData(data, onApplied) {
  if (!data) return;
  const changedTeam = data.savedTeams?.generation !== state.savedTeams?.generation;
  state.savedTeams = data.savedTeams;
  state.waveActive = data.waveActive;
  state.challengeSession = data.playerData?.challengeSession || null;
  if (!state.challengeSession && data.playerData) setPlayerData(data.playerData);
  ensurePlayerDataShape();
  if (Number.isFinite(data.money)) state.money = state.confirmedMoney = data.money;
  if (Number.isFinite(data.diamonds)) state.diamonds = state.confirmedDiamonds = data.diamonds;
  if (Number.isFinite(data.wave)) state.wave = data.wave;
  state.totalPlayTime = (data.totalPlayTime || 0) + pendingPlayTime();
  state.totalZombiesKilled = data.totalZombiesKilled || 0;
  if (data.towerInventory) state.towerInventory = { ...data.towerInventory };
  if (Array.isArray(data.placedTowers)) reconcileTowers(data.placedTowers, data.playerData?.towerResearch, changedTeam);
  if (!state.challengeSession) checkNewlyUnlockedAchievements();
  updateUI();
  onApplied?.();
}
export function saveGame() {
  if (isOnlineMode() || state.challengeSession) return;
  localStorage.setItem("tvz_fullsave", JSON.stringify(committedMirror() ?? getFullGameData()));
}
export function loadGame(onApplied) {
  if (isOnlineMode()) return;
  const raw = localStorage.getItem("tvz_fullsave");
  if (raw) applyFullGameData(JSON.parse(raw), onApplied);
}
