import { TOWER_HEAD_SIZE, TOWER_TILE, headRecoil } from "../data/towerWeapons.js";
import { SURVIVAL_RULES } from "../systems/survival.js";
import { loadAtlas } from "./outpostSprites.js";

// Each row contains eight 144px cels. The head keeps its original 128px pivot
// and scale inside the padded cel, so turning and firing still use the same port.
export const CONDITION_TILE = 144;
export const CONDITION_COLUMNS = 8;
export const CONDITION_CLIPS = {
  critical: { start: 0, count: 8 },
  collapse: { start: 8, count: 8 },
  wreck:    { start: 16, count: 8 },
  rebuild:  { start: 24, count: 16 },
};

const wreckProgress = .10;
const cache = new Map();
const cacheLimit = 12; // The largest field has ten slots. Keep room for skin changes.

function cel(clip, progress) {
  return clip.start + Math.max(0, Math.min(clip.count - 1, Math.floor(progress * clip.count)));
}

export function towerConditionFrame(tower, elapsed = 0) {
  const { critical, collapse, wreck, rebuild } = CONDITION_CLIPS;
  if (tower.destroying) return cel(collapse, 1 - tower.destroyAnim / SURVIVAL_RULES.destructionSeconds);
  if (tower.dead || tower.waitingRespawn) {
    if (tower.waitingRespawn) return wreck.start;
    const progress = tower.respawnProgress;
    if (progress < wreckProgress) return cel(wreck, progress / wreckProgress);
    return cel(rebuild, (progress - wreckProgress) / (1 - wreckProgress));
  }
  if (tower.hp > 0 && tower.hp <= tower.maxHp * .35) {
    return critical.start + (Math.floor(elapsed * 9) + (tower.slot?.index ?? 0)) % critical.count;
  }
  return -1;
}

// Only deployed models warm their condition sheets. Browsing the roster uses
// the two idle atlases without downloading every tower's destruction sequence.
export function towerConditionSheet(type, skin) {
  const folder = skin === "Songkran" || (type === "normal" && skin === "obsidian") ? skin : "default";
  const key = folder + "/" + type;
  let sheet = cache.get(key);
  if (sheet) {
    cache.delete(key);
  } else {
    sheet = { image: null };
    sheet.ready = loadAtlas("tower-condition/" + key + ".webp").then(image => { sheet.image = image; });
    if (cache.size >= cacheLimit) cache.delete(cache.keys().next().value);
  }
  cache.set(key, sheet);
  return sheet;
}

export function drawConditionHead(ctx, image, frame, tower, skin, drawHead) {
  if (image) {
    const size = CONDITION_TILE * TOWER_HEAD_SIZE / TOWER_TILE;
    const recoil = frame < CONDITION_CLIPS.collapse.start ? headRecoil(tower) : 0;
    ctx.drawImage(image, frame % CONDITION_COLUMNS * CONDITION_TILE,
      Math.floor(frame / CONDITION_COLUMNS) * CONDITION_TILE, CONDITION_TILE, CONDITION_TILE,
      -size / 2 - recoil, -size / 2, size, size);
    return;
  }

  // A slow or failed download still shows the actual head, wreck and repair.
  const { collapse, wreck, rebuild } = CONDITION_CLIPS;
  const progress = frame < collapse.start ? 0
    : frame < wreck.start ? (frame - collapse.start) / (collapse.count - 1)
    : frame < rebuild.start ? 1 : 1 - (frame - rebuild.start) / (rebuild.count - 1);
  ctx.save();
  ctx.translate(0, progress * 4);
  ctx.rotate(progress * .30);
  ctx.scale(1 - progress * .26, 1 - progress * .52);
  ctx.globalAlpha *= 1 - progress * .38;
  drawHead(ctx, tower, skin);
  ctx.restore();
  if (frame < rebuild.start + rebuild.count - 1) {
    const repair = frame >= rebuild.start;
    const x = repair ? -10 + 20 * (1 - progress) : -6;
    const y = repair ? 3 : -6 - frame % 4;
    ctx.fillStyle = repair || skin === "Songkran" ? "#75f2e2" : "#ffac51";
    ctx.fillRect(x, y, 2 + frame % 3, 2);
    ctx.fillRect(x + 3, y - 2, 1, 1);
  }
}
