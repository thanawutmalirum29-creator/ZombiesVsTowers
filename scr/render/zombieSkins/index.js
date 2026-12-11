// src/render/zombieSkins/index.js
import { ENEMY_BASE } from "../../data/waveConfig.js";
import { playerData } from "../../systems/playerData.js";
import { drawOutpostZombie } from "../outpostSprites.js";
import { zombieDeathSheet } from "../zombieDeaths.js";
import * as base from "./base.js";
import * as songkran from "./songkran.js";
import { ZOMBIE_TYPES } from "../../data/cosmeticsCatalog.js";
export { ZOMBIE_TYPES, zombieSkinsFor, zombieLoadout } from "../../data/cosmeticsCatalog.js";

function legacyGroup(key) {
  if (key.startsWith("boss_")) return key + "_melee";
  const { type, attackMode } = ENEMY_BASE[key];
  return `${type}_${attackMode}`;
}

export function zombieTypeOf(z) {
  if (z.subtype && Object.hasOwn(ENEMY_BASE, z.subtype)) return z.subtype;
  return z.isBoss ? `boss_${z.moveType}` : `${z.moveType}_${z.attackMode}`;
}

const fallbackBodies = {
  ground_melee: base.drawGroundMelee,
  ground_ranged: base.drawGroundRanged,
  ground_lightning: base.drawGroundLightning,
  air_melee: base.drawAirMelee,
  air_ranged: base.drawAirRanged,
  air_lightning: base.drawAirLightning,
  boss_ground_melee: base.drawBossGroundMelee,
  boss_air_melee: base.drawBossAirMelee,
};

const songkranBodies = {
  ground_melee: songkran.drawGroundMeleeSongkran,
  ground_ranged: songkran.drawGroundRangedSongkran,
  air_melee: songkran.drawAirMeleeSongkran,
};

function zombieRenderers(skin, fallbacks) {
  return Object.fromEntries(ZOMBIE_TYPES.map(key => {
    const group = legacyGroup(key);
    const fallback = fallbacks[group] ?? fallbackBodies[group];
    return [key, (ctx, z) => {
      if (!drawOutpostZombie(ctx, z, key, skin)) fallback(ctx, z);
    }];
  }));
}

export const DEFAULT_RENDERERS = zombieRenderers("default", fallbackBodies);
export const SKIN_RENDERERS = {
  default: DEFAULT_RENDERERS,
  Songkran: zombieRenderers("Songkran", songkranBodies),
};

export const ZOMBIE_SKIN_AVAILABILITY = Object.fromEntries(
  Object.entries(SKIN_RENDERERS).map(([skin, renderers]) => [skin, Object.keys(renderers)])
);

export function getZombieSkinDrawFn(skinName, type) {
  return SKIN_RENDERERS[skinName]?.[type] || DEFAULT_RENDERERS[type] || null;
}

export function equippedZombieSkin(type) {
  return playerData.zombieSkin.equipped[type] || "default";
}

export function renderZombie(ctx, z) {
  const type = zombieTypeOf(z);
  const skin = z.roar?.skin ?? equippedZombieSkin(type);
  if (type !== "brute_ground") zombieDeathSheet(type, skin);
  getZombieSkinDrawFn(skin, type)?.(ctx, z);
}
