// Account entitlements depend on catalog data, never Canvas renderers or assets.
// All existing cosmetics remain free in this rules version.
import { TOWER_TYPES } from "./towerTypes.js";
import { ENEMY_BASE } from "./waveConfig.js";

export const defaultTowerSkin = { id: "default", name: "ฐานป่าสน" };
const festivalSkin = { id: "Songkran", name: "สงกรานต์" };
const obsidianSkin = { id: "obsidian", name: "Obsidian" };

export const SKIN_DATABASE = Object.fromEntries(Object.keys(TOWER_TYPES).map(type =>
  [type, type === "normal" ? [defaultTowerSkin, festivalSkin, obsidianSkin] : [defaultTowerSkin, festivalSkin]]
));
export const MAP_THEMES = [
  "default", "Songkran", "lava", "forest",
  "loy-krathong", "lunar-new-year", "halloween", "christmas",
];
export const ZOMBIE_TYPES = Object.keys(ENEMY_BASE);

export function zombieSkinsFor(type) {
  return Object.hasOwn(ENEMY_BASE, type) ? ["default", "Songkran"] : [];
}

// Preserve old group-wide skin choices when loading previous save versions.
export function zombieLoadout(equipped = {}) {
  return Object.fromEntries(ZOMBIE_TYPES.map(type => {
    const group = type.startsWith("boss_") ? type + "_melee" : `${ENEMY_BASE[type].type}_${ENEMY_BASE[type].attackMode}`;
    const skin = equipped[type] ?? equipped[group];
    return [type, zombieSkinsFor(type).includes(skin) ? skin : "default"];
  }));
}
