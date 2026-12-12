// src/systems/playerData.js
import { isOnlineMode } from "../services/onlineTransport.js";
import { rewardSpeedLimit } from "../shared/rewardedBattleEffects.js";
export let playerData = {
  name: "Player",
  level: 1,
  exp: 0,
  totalMoneyEarned: 0,
  bestWave: 1,
  prestigeLevel: 0,

  skins: {
    unlocked: {
      normal: ["default"],
      rapid: ["default"],
      diamond_cannon: ["default"],
    },
    equipped: {
      normal: "default",
      rapid: "default",
      diamond_cannon: "default",
    },
  },
  mapTheme: {
    owned: ["default"],
    equipped: "default",
  },
  zombieSkin: { owned: {}, equipped: {} },

  settings: {
    sound: true,
    music: true,
    masterVolume: 0.8,
    sfxVolume: 0.65,
    musicVolume: 0.22,
    gameSpeed: 1,
  },
};

// บั๊กเดิม: ฟังก์ชันนี้เคยเขียน `playerData = data;` ตรงๆ ซึ่งแทนที่ playerData ทั้งก้อน — แต่ `data`
// ที่ส่งมาจาก applyFullGameData() มาจาก api.js (toClientState) ซึ่ง "ไม่เคย" เก็บ settings จริงไว้เลย
// (ตอบกลับมาแค่ค่า hardcode ตายตัว) ทำให้ทุกครั้งที่ applyFullGameData ทำงาน (วางป้อม/อัปเกรด/ขายป้อม/
// สุ่มกาชา/อีโว/เปลี่ยนสกิน/จบเวฟ ฯลฯ — เกิดขึ้นแทบตลอดเวลา) settings เสียง/เพลง/ระดับเสียงที่ผู้เล่น
// เพิ่งปรับจะถูกเขียนทับกลับเป็นค่า default ทันที เพราะ settings เป็นเรื่องของฝั่ง client ล้วนๆ (ไม่มี
// "ของจริง" ฝั่ง server ให้ sync กลับมา) จึงต้องคง settings ปัจจุบันไว้เสมอ ไม่ใช่รับค่าที่ส่งมาตรงๆ
// Only a campaign state application establishes the entitlement, not the
// editable profile mirror, the UI label, or a developer-speed setting.
let campaignSpeedLimit = 1;
let rewardedSpeedLimit = 1;
let campaignLoaded = false;
export function setPlayerData(data) {
  const prevSettings = playerData.settings;
  playerData = { ...data, settings: prevSettings || data.settings };
  const level = Number(data.prestigeLevel);
  campaignSpeedLimit = Number.isSafeInteger(level) && level >= 1 ? 2 : 1;
  campaignLoaded = true;
  ensurePlayerDataShape();
}

// Campaign identity is retained when entering a challenge. Both fields use
// the same earned unlock and setting, never the temporary arena's prestige.
export function maxBattleSpeed() {
  return Math.max(campaignSpeedLimit, rewardedSpeedLimit);
}

export function getBattleSpeed() {
  return availableBattleSpeeds().includes(playerData.settings?.gameSpeed) ? playerData.settings.gameSpeed : 1;
}

export function availableBattleSpeeds() {
  return [1, ...(campaignSpeedLimit === 2 ? [2] : []), ...(rewardedSpeedLimit === 3 ? [3] : [])];
}

export function nextBattleSpeed() {
  const choices = availableBattleSpeeds();
  return choices[(choices.indexOf(getBattleSpeed()) + 1) % choices.length];
}

/** Ephemeral display allowance from the authenticated battle snapshot. This
 * never grants a server entitlement and is never restored from local settings. */
export function setRewardedBattleSpeed(boost, remainingUnits = 0, mode = null) {
  rewardedSpeedLimit = isOnlineMode() && mode === 'practice'
    ? rewardSpeedLimit(boost, remainingUnits, campaignSpeedLimit) : 1;
  if (playerData.settings?.gameSpeed === 3 && rewardedSpeedLimit !== 3)
    playerData.settings.gameSpeed = campaignSpeedLimit;
}

export function setBattleSpeed(speed) {
  if (!availableBattleSpeeds().includes(speed)) return false;
  const previous = playerData.settings.gameSpeed;
  playerData.settings.gameSpeed = speed;
  try { savePlayerData(); }
  catch (error) { playerData.settings.gameSpeed = previous; throw error; }
  return true;
}

export function savePlayerData() {
  if (isOnlineMode()) {
    localStorage.setItem("tvz_online_settings", JSON.stringify(playerData.settings));
    return;
  }
  localStorage.setItem("tvz_player", JSON.stringify(playerData));
}

export function loadPlayerData(applySettings) {
  if (isOnlineMode()) {
    // Device preferences are the only legacy values an online account may use.
    try {
      const dedicated = JSON.parse(localStorage.getItem("tvz_online_settings") || "null");
      const legacySettings = dedicated ?? JSON.parse(localStorage.getItem("tvz_player") || "null")?.settings;
      if (legacySettings && typeof legacySettings === "object" && !Array.isArray(legacySettings)) playerData.settings = { ...legacySettings };
    } catch { /* Use default preferences if local settings are unreadable. */ }
    ensurePlayerDataShape();
    applySettings?.();
    return;
  }
  const data = localStorage.getItem("tvz_player");
  if (data) {
    let saved;
    try { saved = JSON.parse(data); } catch { return; }
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return;
    playerData = { ...playerData, ...saved };
    if (applySettings) applySettings();
  }
}

export function ensurePlayerDataShape() {
  if (!playerData.settings || typeof playerData.settings !== "object" || Array.isArray(playerData.settings)) playerData.settings = {};
  // The preference is loaded before the authoritative local campaign row.
  // Preserve a legitimate saved 2x choice until that row has been applied.
  playerData.settings.gameSpeed = campaignLoaded ? getBattleSpeed() : playerData.settings.gameSpeed === 2 ? 2 : 1;
  if (typeof playerData.settings.sound !== "boolean") playerData.settings.sound = true;
  if (typeof playerData.settings.music !== "boolean") playerData.settings.music = true;
  if (!Number.isFinite(playerData.settings.masterVolume)) playerData.settings.masterVolume = 0.8;
  if (!Number.isFinite(playerData.settings.sfxVolume)) playerData.settings.sfxVolume = 0.65;
  if (!Number.isFinite(playerData.settings.musicVolume)) playerData.settings.musicVolume = 0.22;
  if (!playerData.mapTheme) {
    playerData.mapTheme = { owned: ["default"], equipped: "default" };
  }
  if (!playerData.zombieSkin || Array.isArray(playerData.zombieSkin.owned)) {
    playerData.zombieSkin = { owned: {}, equipped: {} };
  }
}
