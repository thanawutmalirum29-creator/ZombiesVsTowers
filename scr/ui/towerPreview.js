import { loadTowerSprites } from "../render/outpostSprites.js";
import { animateVisible } from "./previewAnimation.js";
import { Tower } from "../entities/Tower.js";
import { drawTowerUnit, equippedTowerSkin } from "../render/towerSkins/index.js";

// Reuse the existing preview when only inspector stats, level or modules change.
const previews = new WeakMap();
export function animateTowerPreview(canvas, type, skin, { animate = true } = {}) {
  const effectiveSkin = skin ?? equippedTowerSkin(type);
  const still = !animate || matchMedia("(prefers-reduced-motion: reduce)").matches;
  const key = JSON.stringify([type, effectiveSkin, still, canvas.width, canvas.height]);
  if (previews.get(canvas) === key) return;
  previews.set(canvas, key);
  const ctx = canvas.getContext("2d");
  const tower = new Tower(0, 0, type);
  const scale = Math.min(canvas.width, canvas.height) / 58;

  animateVisible(canvas, () => {
    if (!canvas.isConnected) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(canvas.width * .46, canvas.height * .52);
    ctx.scale(scale, scale);
    tower.angle = -.32 + (still ? 0 : Math.sin(performance.now() * .0008) * .32);
    drawTowerUnit(ctx, tower, tower.angle, effectiveSkin);
    ctx.restore();
  }, loadTowerSprites(effectiveSkin), { animate: !still });
}
