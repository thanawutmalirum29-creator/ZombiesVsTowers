import { ENEMY_BASE } from "../data/waveConfig.js";
import { loadZombieSprites } from "../render/outpostSprites.js";
import { getZombieSkinDrawFn } from "../render/zombieSkins/index.js";

const portraits = new WeakMap();

function previewRenderer(canvas, type, skin) {
  const ctx = canvas.getContext("2d");
  const cfg = ENEMY_BASE[type];
  const draw = getZombieSkinDrawFn(skin, type);
  const isBoss = type.startsWith("boss_");
  const zombie = {
    preview: true, subtype: type, isBoss,
    x: canvas.width / 2, y: canvas.height / 2 + (isBoss ? 8 : 4),
    moveType: cfg.type, attackMode: cfg.attackMode, hp: 1, maxHp: 1,
    electricTime: 0, aimAngle: Math.PI, animTime: 0,
  };
  return () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    draw(ctx, zombie);
    ctx.restore();
  };
}

// Menus use a fixed pose regardless of motion preferences. Repaint only
// when the atlas finishes loading or the player selects another skin.
// The field renderer retains walking, flying and attack animation.
export function drawZombiePortrait(canvas, type, skin = "default") {
  const draw = previewRenderer(canvas, type, skin);
  portraits.set(canvas, draw);
  draw();
  loadZombieSprites(skin).then(() => {
    if (canvas.isConnected && portraits.get(canvas) === draw) draw();
  }, () => { /* Retain the still procedural fallback if decoding fails. */ });
}
