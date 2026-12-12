// scr/render/mapThemes.js
import { playerData } from "../systems/playerData.js";
import { canvasRef } from "../core/canvasRef.js";
export { MAP_THEMES } from "../data/cosmeticsCatalog.js";

function operationArt(suffix) {
  return Object.fromEntries(["supply-crate", "field-radio", "power-core"].map(item =>
    [item, new URL(`../../assets/art/${item}${suffix}.webp`, import.meta.url).href]
  ));
}
const baseOperations = operationArt("");

function theme(name, suffix, fallback, operations = baseOperations) {
  return {
    name,
    cover: new URL(`../../assets/art/outpost${suffix}.webp`, import.meta.url).href,
    field: new URL(`../../assets/art/battlefield${suffix}.webp`, import.meta.url).href,
    operations,
    fallback,
  };
}

const catalog = {
  default: theme("ฐานป่าสน", "", drawDefaultTheme),
  Songkran: theme("ท่าน้ำสงกรานต์", "-songkran", drawSongkranTheme, operationArt("-songkran")),
  lava: theme("ฐานปล่องลาวา", "-lava", drawLavaTheme),
  forest: theme("ฐานป่าดิบชื้น", "-forest", drawForestTheme),
  "loy-krathong": theme("ท่าน้ำลอยกระทง", "-loy-krathong", drawDefaultTheme),
  "lunar-new-year": theme("ย่านโคมตรุษจีน", "-lunar-new-year", drawDefaultTheme),
  halloween: theme("คืนฮาโลวีน", "-halloween", drawDefaultTheme),
  christmas: theme("หมู่บ้านคริสต์มาส", "-christmas", drawDefaultTheme),
};

export function getMapTheme(id = playerData.mapTheme?.equipped) {
  return Object.hasOwn(catalog, id) ? catalog[id] : catalog.default;
}

// Start during lobby initialization, not inside the first visible canvas frame.
export function loadBattlefield(map = getMapTheme()) {
  if (!map.ready) {
    const image = new Image();
    image.src = map.field;
    map.ready = image.decode().then(() => {
      map.image = image;
    }).catch(error => {
      // A failed asset must not prevent offline play.
      console.warn("Battlefield artwork unavailable; using the fallback map.", error);
    });
  }
  return map.ready;
}

function drawDefaultTheme(ctx, canvas) {
  // Only used if the artwork fails: a readable lane and defense area, not a flat green screen.
  const { width, height } = canvas;
  ctx.fillStyle = "#293826";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#455340";
  ctx.fillRect(width * .22, 0, width * .56, height);
  ctx.fillStyle = "#7a755f";
  ctx.fillRect(width * .26, 0, width * .48, height);
  ctx.fillStyle = "#4b5546";
  ctx.fillRect(0, height - 180, width, 180);
  ctx.fillStyle = "#a7a288";
  ctx.fillRect(0, height - 182, width, 3);
  ctx.fillStyle = "#d0c7a0";
  for (let y = 12; y < height - 200; y += 44) {
    ctx.fillRect(width / 2 - 2, y, 4, 20);
  }
}

function drawWaterGun(ctx, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#ff5252";
  ctx.fillRect(0, 0, 30, 12);
  ctx.fillStyle = "#29b6f6";
  ctx.fillRect(25, 4, 20, 4);
  ctx.fillStyle = "#66bb6a";
  ctx.fillRect(8, 10, 10, 15);
  ctx.restore();
}

function drawFlower(ctx, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  for (let i = 0; i < 5; i++) {
    ctx.rotate((Math.PI * 2) / 5);
    ctx.beginPath();
    ctx.ellipse(0, size / 2, size / 3, size / 1.6, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(0, 0, size / 4, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,0,0.3)";
  ctx.fill();
  ctx.restore();
}

function drawSongkranTheme(ctx, canvas) {
  ctx.fillStyle = "#f2efe6";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const laneWidth = canvas.width * 0.35;
  const laneX = canvas.width / 2 - laneWidth / 2;
  ctx.fillStyle = "#d7ccc8";
  ctx.fillRect(laneX, 0, laneWidth, canvas.height);

  ctx.strokeStyle = "rgba(255,255,255,0.6)";
  ctx.lineWidth = 4;
  for (let y = 0; y < canvas.height; y += 60) {
    ctx.beginPath();
    ctx.moveTo(canvas.width / 2, y);
    ctx.lineTo(canvas.width / 2, y + 30);
    ctx.stroke();
  }

  ctx.fillStyle = "rgba(0,150,255,0.25)";
  for (let i = 0; i < 20; i++) {
    const x = (i * 173) % canvas.width;
    const y = (i * 97) % canvas.height;
    ctx.beginPath();
    ctx.ellipse(x, y, 25, 15, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  drawWaterGun(ctx, 30, canvas.height - 260);
  drawWaterGun(ctx, canvas.width - 60, 60);

  ctx.globalAlpha = 0.08;
  for (let i = 0; i < 12; i++) {
    const x = (i * 211) % canvas.width;
    const y = (i * 149) % canvas.height;
    drawFlower(ctx, x, y, 50, "#ff4081");
  }
  ctx.globalAlpha = 1;
}

function drawLavaTheme(ctx, canvas) {
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0, "#3b0f0f");
  grad.addColorStop(1, "#8b1a1a");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

function drawForestTheme(ctx, canvas) {
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0, "#1e3d1e");
  grad.addColorStop(1, "#355e3b");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

export function drawMapTheme() {
  const { ctx, canvas } = canvasRef;
  const map = getMapTheme();
  if (map.image) ctx.drawImage(map.image, 0, 0, canvas.width, canvas.height);
  else map.fallback(ctx, canvas);
}
