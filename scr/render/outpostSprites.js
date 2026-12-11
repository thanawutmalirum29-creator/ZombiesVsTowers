import { drawRoarPose } from "./bossRoar.js";
import { TOWER_HEADS, TOWER_TILE, TOWER_HEAD_SIZE, headRecoil } from "../data/towerWeapons.js";
import { ZOMBIE_ART, POSES, POSE_TILE, POSE_COLUMNS, SOURCE_TILE, poseFrame } from "./zombieMotion.js";
import { drawZombieAttackFrame, zombieAttackReady } from "./zombieAttacks.js";

import { SPECIAL_TYPES, isSpecialTower } from "../data/specialTowers.js";
const towerFrames = new Map(Object.keys(TOWER_HEADS).filter(type=>!isSpecialTower(type)).map((type, i) => [type, i]));
const standalone = new Map();
function specialHead(type,skin) {
  const variant=skin==="Songkran"?"Songkran":"default", key=variant+"/"+type;
  if(!standalone.has(key)) {
    const record={ image:null };
    record.ready=loadAtlas("special-towers/"+key+".webp").then(image=>{record.image=image;});
    standalone.set(key,record);
  }
  return standalone.get(key);
}

const towerSheets = { default: { file: "outpost-towers.webp" }, Songkran: { file: "songkran-towers.webp" } };
const zombieSheets = {
  default: { file: "outpost-zombie-motion.webp", still: "outpost-zombies.webp" },
  Songkran: { file: "songkran-zombie-motion.webp", still: "songkran-zombies.webp" },
};

export async function loadAtlas(filename) {
  const image = new Image();
  image.src = new URL(`../../assets/art/${filename}`, import.meta.url).href;
  try {
    await image.decode();
    return image;
  } catch {
    // The procedural renderers still let the player build and fight if an image fails to load.
    return null;
  }
}

function spriteSheet(sheets, skin) {
  const sheet = skin === "Songkran" ? sheets.Songkran : sheets.default;
  sheet.ready ??= loadAtlas(sheet.file).then(async image => {
    sheet.image = image;
    if (!image && sheet.still) sheet.portraits = await loadAtlas(sheet.still);
  });
  return sheet;
}

export function loadTowerSprites(skin) {
  return Promise.all([spriteSheet(towerSheets, skin).ready, ...SPECIAL_TYPES.map(type=>specialHead(type,skin).ready)]);
}

let roarSheet, roarReady;
export function loadZombieSprites(skin) {
  roarReady ??= loadAtlas("boss-roar.webp").then(image => { roarSheet = image; });
  return Promise.all([spriteSheet(zombieSheets, skin).ready, roarReady]);
}

function drawTile(ctx, atlas, frame, columns, tile, x, y, width, height) {
  ctx.drawImage(atlas, (frame % columns) * tile, Math.floor(frame / columns) * tile,
    tile, tile, x, y, width, height);
}

export function towerAtlasReady(type, skin) {
  if (isSpecialTower(type)) return Boolean(specialHead(type, skin).image);
  return !(type === "normal" && skin === "obsidian") &&
    Boolean((skin === "Songkran" ? towerSheets.Songkran : towerSheets.default).image);
}

// Compact fallback while the painted head sheet is unavailable.
export function drawRelayHead(ctx, tower, skin) {
  const pulse = tower.type === "pulse_relay";
  const festival = skin === "Songkran";
  ctx.fillStyle = festival ? "#20525e" : "#253742";
  ctx.strokeStyle = festival ? "#f3c872" : "#899a9d";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = festival ? "#8dfff0" : pulse ? "#62dce3" : "#85abff";
  ctx.fillStyle = ctx.strokeStyle;
  if (pulse) {
    for (const radius of [5, 9]) {
      for (const angle of [0, Math.PI]) {
        ctx.beginPath();
        ctx.arc(0, 0, radius, angle - .85, angle + .85);
        ctx.stroke();
      }
    }
    ctx.fillRect(-2, -2, 4, 4);
  } else {
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(8, -6);
    ctx.lineTo(6, 3);
    ctx.lineTo(0, 10);
    ctx.lineTo(-6, 3);
    ctx.lineTo(-8, -6);
    ctx.closePath();
    ctx.stroke();
    ctx.fillRect(-1, -4, 2, 9);
  }
}

export function drawOutpostTower(ctx, tower, skin) {
  if(isSpecialTower(tower.type)) {
    const image=specialHead(tower.type,skin).image;
    if(!image)return false;
    ctx.drawImage(image,-32-headRecoil(tower),-32,64,64);
    return true;
  }
  const frame = towerFrames.get(tower.type);
  if (!towerAtlasReady(tower.type, skin)) {
    if (skin !== "obsidian") loadTowerSprites(skin);
    return false;
  }
  const atlas = (skin === "Songkran" ? towerSheets.Songkran : towerSheets.default).image;
  if (frame === undefined) return false;
  const half = TOWER_HEAD_SIZE / 2;
  drawTile(ctx, atlas, frame, 8, TOWER_TILE, -half - headRecoil(tower), -half, TOWER_HEAD_SIZE, TOWER_HEAD_SIZE);
  return true;
}

export function drawEmplacement(ctx, tower, skin) {
  // A stationary steel collar with four bolted feet keeps the rotation readable.
  const festival = skin === "Songkran";
  ctx.fillStyle = "#172018";
  ctx.fillRect(-14, -13, 28, 30);
  ctx.fillRect(-16, -8, 32, 19);
  ctx.fillStyle = festival ? "#387d80" : "#515e44";
  ctx.fillRect(-13, -12, 26, 25);
  ctx.fillStyle = festival ? "#1c535a" : "#303e30";
  ctx.fillRect(-14, -8, 28, 17);
  ctx.fillStyle = festival ? "#e4ba68" : "#91977a";
  ctx.fillRect(-10, -13, 20, 2);
  for (const x of [-14, 9]) {
    for (const y of [-12, 8]) {
      ctx.fillStyle = "#19231c";
      ctx.fillRect(x, y, 6, 6);
      ctx.fillStyle = festival ? "#e4ba68" : "#819074";
      ctx.fillRect(x + 1, y + 1, 3, 2);
    }
  }
  if (tower.dead) {
    ctx.fillStyle = "#171c18";
    ctx.fillRect(-8, -7, 16, 14);
    ctx.fillStyle = "#ce8751";
    ctx.fillRect(-5, -1, 10, 2);
  }
}

// Native portrait coordinates centred at (0, 0), without a health bar or shadow.
export function drawZombieRestPose(ctx, type, skin) {
  const art = ZOMBIE_ART[type], sheet = spriteSheet(zombieSheets, skin);
  if (sheet.image) {
    drawTile(ctx, sheet.image, art.row * POSES, POSE_COLUMNS, POSE_TILE,
      -POSE_TILE / 2, -POSE_TILE / 2, POSE_TILE, POSE_TILE);
  } else if (sheet.portraits) {
    drawTile(ctx, sheet.portraits, art.row, 4, SOURCE_TILE, -SOURCE_TILE / 2, -SOURCE_TILE / 2, SOURCE_TILE, SOURCE_TILE);
  } else {
    ctx.fillStyle = skin === "Songkran" ? "#499995" : "#67704e";
    ctx.beginPath(); ctx.ellipse(0, 7, 15, 23, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#96945e"; ctx.beginPath(); ctx.arc(0, -15, 10, 0, Math.PI * 2); ctx.fill();
  }
}

export function drawOutpostZombie(ctx, z, family, skin) {
  const art = ZOMBIE_ART[z.subtype] ?? ZOMBIE_ART[family];
  const sheet = spriteSheet(zombieSheets, skin);
  const preview = z.preview === true;
  const attacking = !preview && zombieAttackReady(z.attackAnimation?.clip);
  const roaring = !preview && z.roar && roarSheet;
  if ((!sheet.image && !sheet.portraits && !attacking && !roaring) || !art) return false;

  const air = z.moveType === "air";
  const size = preview ? Math.min(ctx.canvas.width, ctx.canvas.height) * SOURCE_TILE / POSE_TILE : art.size;
  const angle = z.aimAngle || 0;
  const moving = preview || (z.moving ?? (Math.hypot(z.vx || 0, z.vy || 0) > 4));
  const pose = moving || air ? poseFrame(z.animTime || 0) : 0;
  const strike = !preview && !z.attackAnimation && z.attackTimer > z.attackCooldown - .14
    ? Math.max(0, (z.attackTimer - z.attackCooldown + .14) / .14) : 0;
  const reach = z.attackMode === "melee" ? 2.5 : -1.5;
  const halfHeight = size * art.halfHeight;

  ctx.save();
  ctx.translate(preview ? ctx.canvas.width / 2 : z.x, preview ? ctx.canvas.height / 2 : z.y);
  if (!preview) {
    ctx.fillStyle = air ? "#0d191961" : "#111b18a8";
    ctx.beginPath();
    ctx.ellipse(0, halfHeight + (air ? 3 : -1), size * (air ? .18 : .27), air ? 2 : 3, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (roaring) {
    drawRoarPose(ctx, roarSheet, z, skin, size);
  } else if (attacking) {
    drawZombieAttackFrame(ctx, z);
  } else {
    ctx.save();
    ctx.translate(Math.cos(angle) * strike * reach, (air && !preview ? -3 : 0) + Math.sin(angle) * strike * reach);
    if (!preview && Math.cos(angle) < -.18) ctx.scale(-1, 1);
    if (sheet.image) {
      const padded = size * POSE_TILE / SOURCE_TILE;
      drawTile(ctx, sheet.image, art.row * POSES + pose, POSE_COLUMNS, POSE_TILE, -padded / 2, -padded / 2, padded, padded);
    } else {
      const stride = Math.sin(z.animTime || 0);
      if (air) ctx.translate(0, stride * 1.5);
      else if (moving) ctx.rotate(stride * .025);
      drawTile(ctx, sheet.portraits, art.row, 4, SOURCE_TILE, -size / 2, -size / 2, size, size);
    }
    ctx.restore();
  }

  if (!preview) {
    const width = z.isBoss ? 40 : 23;
    const x = -Math.floor(width / 2);
    const y = Math.round(-halfHeight - (air ? 11 : 7));
    ctx.fillStyle = "#161c17";
    ctx.fillRect(x - 1, y - 1, width + 2, 5);
    ctx.fillStyle = "#523d2f";
    ctx.fillRect(x, y, width, 3);
    ctx.fillStyle = z.bossPhase >= 2 ? "#ff7358" : "#e6a059";
    ctx.fillRect(x, y, Math.round(width * Math.max(0, Math.min(1, z.hp / z.maxHp))), 3);
    if (z.isBoss) {
      ctx.fillStyle = "#30271c";
      for (const threshold of [.2, .5]) ctx.fillRect(x + Math.round(width * threshold), y, 1, 3);
    }
    if (z.regenPercent > 0 && z.hp < z.maxHp) {
      ctx.fillStyle = "#b0e778";
      ctx.fillRect(x + width + 3, y + 1, 5, 1);
      ctx.fillRect(x + width + 5, y - 1, 1, 5);
    }
  }
  ctx.restore();
  return true;
}
