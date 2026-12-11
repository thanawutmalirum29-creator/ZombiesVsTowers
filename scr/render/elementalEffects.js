import { slowFactor } from "../systems/statusEffects.js";
import { THAW_FX_SECONDS, BURN_END_SECONDS } from "../data/elementalArt.js";
import { SOURCE_TILE } from "./zombieMotion.js";
import { drawZombieRestPose } from "./outpostSprites.js";
import { equippedZombieSkin, zombieTypeOf } from "./zombieSkins/index.js";
import { drawElementalSprite, drawStatusSprite } from "./elementalSprites.js";

export function drawFireWalls(ctx, walls = [], time = 0) {
  if (!walls.length) return;
  // Overlapping walls occupy one strip. Match its art to the wall dealing damage.
  const wall = walls.reduce((a, b) => a.dps >= b.dps ? a : b);
  const height = 2 * wall.half, tileWidth = Math.round(height * 1.45);
  const width = ctx.canvas.width;
  ctx.save();
  ctx.globalAlpha *= Math.min(1, wall.remaining * 5);
  ctx.fillStyle = "#d54a252e";
  ctx.fillRect(0, wall.y - wall.half, width, height);
  ctx.strokeStyle = "#ffb04b"; ctx.lineWidth = 1;
  ctx.strokeRect(.5, wall.y - wall.half, width - 1, height);
  for (let x = 0; x < width; x += tileWidth) {
    drawElementalSprite(ctx, "fireWall", wall.skin, (time * 1.5) % 1,
      x + tileWidth / 2, wall.y, tileWidth, height);
  }
  ctx.restore();
}

function drawRewind(ctx, z, size, fx) {
  const phase = Math.max(0, 1 - fx.remaining / fx.duration);
  // The actual spawn may be above the viewport. Keep the mouth on the visible entry edge.
  const margin = size * .45;
  const endX = Math.max(margin, Math.min(ctx.canvas.width - margin, fx.toX));
  const endY = Math.max(margin, Math.min(ctx.canvas.height - margin, fx.toY));
  const dx = endX - fx.x, dy = endY - fx.y;
  const length = Math.hypot(dx, dy);
  const type = zombieTypeOf(z), targetSkin = equippedZombieSkin(type);
  ctx.save();
  ctx.globalAlpha *= Math.min(1, fx.remaining * 7);
  drawElementalSprite(ctx, "rewind", fx.skin, phase, fx.x, fx.y, size * 1.4);
  // The ghosts reuse the victim's own silhouette. The trail art is enemy-independent.
  for (let i = 0; i < 3; i++) {
    const at = Math.max(0, Math.min(1, phase * 1.25 - i * .16));
    if (at <= 0 || at >= 1) continue;
    const x = fx.x + dx * at, y = fx.y + dy * at;
    ctx.save();
    ctx.translate(x, y); ctx.rotate(Math.atan2(dy, dx));
    drawElementalSprite(ctx, "rewindTrail", fx.skin, phase, -size*.25, 0,
      Math.min(length*.48, size*2.2), size*.65);
    ctx.restore();
    ctx.save(); ctx.translate(x, y); ctx.globalAlpha *= .36 - i * .08;
    ctx.scale((Math.cos(z.aimAngle) < -.18 ? -1 : 1) * size / SOURCE_TILE, size / SOURCE_TILE);
    drawZombieRestPose(ctx, type, targetSkin);
    ctx.restore();
  }
  drawElementalSprite(ctx, "timePortal", fx.skin, phase, endX, endY, size * 1.45);
  ctx.restore();
}

export function drawZombieGroundEffects(ctx, z, size = 40, time = 0) {
  const s = z.status;
  if (s?.rewindFx) drawRewind(ctx, z, size, s.rewindFx);
  const factor = slowFactor(z);
  if (factor >= .9999 || s?.frozen > 0) return;
  const skin = s?.thaw?.factor === factor ? s.thaw.skin
    : z.pulse?.factor === factor ? z.pulse.skin : z.cryoSkin;
  drawElementalSprite(ctx, "slow", skin, (time * 1.4) % 1, z.x, z.y + size * .26, size * 1.25);
}

// This single badge renderer is shared by every equipment skin and target.
function statusMark(ctx,x,y,kind) {
  if (drawStatusSprite(ctx, kind, x, y)) return;
  ctx.fillStyle="#172029";ctx.fillRect(x-5,y-5,10,10);
  ctx.strokeStyle=kind==="burn"?"#ff9b4a":kind==="rewind"?"#c399ff":"#9eeeff";
  ctx.lineWidth=1.3;ctx.beginPath();
  if(kind==="frozen") {
    ctx.moveTo(x-3,y);ctx.lineTo(x+3,y);ctx.moveTo(x,y-3);ctx.lineTo(x,y+3);
    ctx.moveTo(x-2.5,y-2.5);ctx.lineTo(x+2.5,y+2.5);ctx.moveTo(x+2.5,y-2.5);ctx.lineTo(x-2.5,y+2.5);
  } else if(kind==="slow") {
    ctx.moveTo(x-3,y-2);ctx.lineTo(x,y+1);ctx.lineTo(x+3,y-2);
    ctx.moveTo(x-3,y+1);ctx.lineTo(x,y+4);ctx.lineTo(x+3,y+1);
  } else if(kind==="rewind") {
    ctx.arc(x,y,3,0,Math.PI*1.8);ctx.moveTo(x-3,y-1);ctx.lineTo(x-3,y-4);ctx.lineTo(x,y-4);
  } else {
    ctx.moveTo(x,y-4);ctx.lineTo(x+3,y+1);ctx.lineTo(x,y+4);ctx.lineTo(x-3,y+1);ctx.closePath();
  }
  ctx.stroke();
}
export function drawZombieStatus(ctx, z, size = 40, time = 0) {
  const s = z.status, slow = slowFactor(z) < .9999;
  const frozen = s?.frozen > 0, burn = s?.burn, immune = s?.rewindImmunity > 0 || s?.bossRewound;
  if (!slow && !frozen && !burn && !immune && !s?.thawFx && !s?.burnEnd) return;
  const { x, y } = z;
  ctx.save();
  if (frozen) drawElementalSprite(ctx, "freeze", s.freezeSkin, (time * .95) % 1, x, y, size * 1.17);
  if (s?.thawFx > 0) drawElementalSprite(ctx, "thaw", s.freezeSkin, 1 - s.thawFx / THAW_FX_SECONDS, x, y, size * 1.45);
  if (burn) drawElementalSprite(ctx, "burn", burn.skin, (time * 1.9) % 1, x, y, size * 1.20);
  if (s?.burnEnd) drawElementalSprite(ctx, "burnEnd", s.burnEnd.skin, 1 - s.burnEnd.remaining / BURN_END_SECONDS, x, y, size * 1.20);
  const marks = [];
  if (slow) marks.push("slow");
  if (frozen) marks.push("frozen");
  if (burn) marks.push("burn");
  if (immune) marks.push("rewind");
  marks.forEach((kind, i) => statusMark(ctx, x + (i - (marks.length - 1) / 2) * 12,
    y - size * .50 - (z.moveType === "air" ? 11 : 7) - 9, kind));
  ctx.restore();
}
