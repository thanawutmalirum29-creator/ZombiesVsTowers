import { ELEMENTAL_ROWS, ELEMENTAL_TILE, ELEMENTAL_FRAMES } from "../data/elementalArt.js";
import { loadAtlas } from "./outpostSprites.js";

const sheets = new Map();
const rows = new Map(ELEMENTAL_ROWS.map((kind, row) => [kind, row]));

function sheetFor(skin) {
  const key = skin === "Songkran" ? skin : "default";
  if (!sheets.has(key)) {
    const sheet = { image: null };
    sheet.ready = loadAtlas("elemental-effects/" + key + ".webp").then(image => { sheet.image = image; });
    sheets.set(key, sheet);
  }
  return sheets.get(key);
}
const marks = new Map();
let marksReady;
function loadMarks() {
  marksReady ??= Promise.all(["slow", "frozen", "burn", "rewind"].map(async kind => {
    marks.set(kind, await loadAtlas("status-marks/" + kind + ".svg"));
  }));
  return marksReady;
}
export function loadElementalSprites(skin) {
  return Promise.all([sheetFor(skin).ready, loadMarks()]);
}
export function drawStatusSprite(ctx, kind, x, y) {
  const image = marks.get(kind);
  if (!image) return false;
  ctx.drawImage(image, x - 6, y - 6, 12, 12);
  return true;
}

export function drawElementalSprite(ctx, kind, skin, phase, x, y, width, height = width) {
  const image = sheetFor(skin).image;
  if (!image) return false;
  const frame = Math.min(ELEMENTAL_FRAMES - 1, Math.floor(Math.max(0, phase) * ELEMENTAL_FRAMES));
  ctx.drawImage(image, frame * ELEMENTAL_TILE, rows.get(kind) * ELEMENTAL_TILE, ELEMENTAL_TILE, ELEMENTAL_TILE,
    x - width / 2, y - height / 2, width, height);
  return true;
}
