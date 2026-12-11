import { ZOMBIE_ART, SOURCE_TILE } from "./zombieMotion.js";
import { drawZombieRestPose, loadAtlas } from "./outpostSprites.js";
import { HAS_DEATH_48 } from "./zombieDeathAssets.js";

export const DEATH_FRAMES = 20;
export const DEATH_TILE = 176;
export const DEATH_COLUMNS = 5;
const fadeSeconds = .22;

// The contact frame also moves a falling flyer behind the living ground units.
export const DEATH_CLIPS = Object.fromEntries([
  ["ground_melee", 24, 11], ["swarm_fast", 30, 8], ["armored_ground", 23, 12],
  ["ground_ranged", 25, 10], ["siege_ground", 22, 12],
  ["ground_lightning", 24, 11], ["boss_ground", 20, 13], ["air_melee", 25, 12],
  ["air_swarm", 30, 9], ["air_ranged", 24, 11], ["air_gunship", 22, 12],
  ["air_lightning", 24, 11], ["boss_air", 20, 13],
].map(([type, fps, contact]) => [type, { fps, contact }]));

// 48 freshly baked cels, not a loop or repeated 20-cel sequence. The art
// pipeline places the contact pose at frame 30 for all models. Slower, heavy
// bodies take longer to fall; runners and small flyers hit the ground quickly.
export const DEATH_FRAMES_48 = 48;
export const DEATH_COLUMNS_48 = 8;
export const DEATH_CLIPS_48 = Object.fromEntries([
  ["ground_melee", 36], ["swarm_fast", 48], ["armored_ground", 32],
  ["ground_ranged", 40], ["siege_ground", 32],
  ["ground_lightning", 36], ["boss_ground", 28], ["air_melee", 40],
  ["air_swarm", 48], ["air_ranged", 36], ["air_gunship", 30],
  ["air_lightning", 36], ["boss_air", 28],
].map(([type, fps]) => [type, { fps, contact: 30 }]));

export function zombieDeathClip(type, extended = false) {
  const clip = (extended ? DEATH_CLIPS_48 : DEATH_CLIPS)[type];
  return clip && {
    ...clip, frames: extended ? DEATH_FRAMES_48 : DEATH_FRAMES,
    columns: extended ? DEATH_COLUMNS_48 : DEATH_COLUMNS,
  };
}

const sheets = new Map();
const validAtlas = (image, clip) => Boolean(image && image.width === clip.columns * DEATH_TILE &&
  image.height === Math.ceil(clip.frames / clip.columns) * DEATH_TILE);

export function zombieDeathSheet(type, skin) {
  const key = (skin === "Songkran" ? "Songkran" : "default") + "/" + type;
  let sheet = sheets.get(key);
  if (!sheet) {
    const legacy = zombieDeathClip(type);
    if (!legacy) return { image: null, clip: null, ready: Promise.resolve() };
    sheet = { image: null, clip: legacy };
    sheets.set(key, sheet);
    sheet.ready = (async () => {
      // Only request new sheets when the complete bake has been published.
      // A missing or malformed upgraded atlas never prevents the legacy art.
      if (HAS_DEATH_48) {
        const clip = zombieDeathClip(type, true);
        const image = await loadAtlas("zombie-deaths-48f/" + key + ".webp");
        if (validAtlas(image, clip)) { sheet.image = image; sheet.clip = clip; return; }
      }
      const image = await loadAtlas("zombie-deaths/" + key + ".webp");
      if (validAtlas(image, legacy)) sheet.image = image;
    })();
  }
  return sheet;
}

export function addZombieDeath(list, zombie, type, skin) {
  if (!DEATH_CLIPS[type]) return;
  const facing = zombie.attackAnimation?.facing ?? (Math.cos(zombie.aimAngle || 0) < -.18 ? -1 : 1);
  // Freeze the clip and skin when the kill occurs: a late image decode
  // cannot change the frame, layer or lifetime midway through a death.
  const sheet = typeof Image === "undefined" ? null : zombieDeathSheet(type, skin);
  list.push({ type, skin, facing, x: zombie.x, y: zombie.y, air: zombie.moveType === "air",
    age: 0, image: sheet?.image ?? null, clip: sheet?.clip ?? zombieDeathClip(type) });
}

export function advanceZombieDeaths(list, dt) {
  for (let i = list.length - 1; i >= 0; i--) {
    const death = list[i];
    death.age += dt;
    if (death.age >= death.clip.frames / death.clip.fps + fadeSeconds) list.splice(i, 1);
  }
}

export function drawZombieDeaths(ctx, list, airborne) {
  for (const death of list) {
    const { type, skin, facing, age, image, clip } = death;
    const { fps, contact, frames, columns } = clip;
    const frame = Math.min(frames - 1, Math.floor(age * fps));
    if ((death.air && frame < contact) !== airborne) continue;
    const art = ZOMBIE_ART[type];
    const scale = art.size / SOURCE_TILE;
    ctx.save();
    ctx.translate(death.x, death.y);
    ctx.scale(facing * scale, scale);
    ctx.globalAlpha *= Math.max(0, 1 - Math.max(0, age - frames / fps) / fadeSeconds);
    if (image) {
      ctx.drawImage(image, frame % columns * DEATH_TILE, Math.floor(frame / columns) * DEATH_TILE,
        DEATH_TILE, DEATH_TILE, -DEATH_TILE / 2, -DEATH_TILE / 2, DEATH_TILE, DEATH_TILE);
    } else {
      // Keep the painted costume visible while a slow or missing sheet falls back.
      const t = Math.min(1, age * fps / contact);
      const fall = t * t * (3 - 2 * t);
      const runner = type === "swarm_fast" || type === "air_swarm";
      const reverse = ["armored_ground", "ground_ranged", "ground_lightning"].includes(type) ? -1 : 1;
      const recoil = Math.sin(Math.PI * t) * (1 - t);
      ctx.translate(reverse * ((runner ? 22 : 7) * fall - 4 * recoil),
        art.halfHeight * SOURCE_TILE * fall * .68);
      ctx.scale(1 + .07 * recoil, 1 - .48 * fall);
      ctx.rotate(reverse * (1.3 * fall - .32 * recoil));
      drawZombieRestPose(ctx, type, skin);
    }
    ctx.restore();
  }
}
