// Bake the inhale, open-jaw pulses and recovery using the four painted bosses.
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { drawSpriteMesh } from "./sprite-mesh.mjs";
import { ROAR_TILE, ROAR_FRAMES } from "../scr/render/bossRoar.js";
import { ZOMBIE_ART, SOURCE_TILE } from "../scr/render/zombieMotion.js";

const artDir = new URL("../assets/art/", import.meta.url);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: "window.drawSpriteMesh = " + drawSpriteMesh.toString() });
  const images = await Promise.all(["outpost", "songkran"].map(async prefix => {
    const bytes = await readFile(new URL(prefix + "-zombies.webp", artDir));
    return "data:image/webp;base64," + bytes.toString("base64");
  }));
  const webp = await page.evaluate(bake, {
    images, frames: ROAR_FRAMES, tile: ROAR_TILE, native: SOURCE_TILE,
    rows: [ZOMBIE_ART.boss_ground.row, ZOMBIE_ART.boss_air.row],
  });
  await writeFile(new URL("boss-roar.webp", artDir), Buffer.from(webp, "base64"));
} finally {
  await browser.close();
}

async function bake({ images, frames, tile, native, rows }) {
  const sheets = await Promise.all(images.map(async src => {
    const image = new Image();
    image.src = src;
    await image.decode();
    return image;
  }));
  function canvas(w, h) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    return c.getContext("2d");
  }
  const smooth = v => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t); };
  // Body compression, vocal extension. Feet stay planted while the heavy
  // shoulders roll back. In flight the outer wing membranes carry the motion.
  const keys = [
    [0,0], [.22,0], [.51,0], [.81,0], [1,.04], [.73,.22],
    [0,1], [0,.97], [0,.91], [0,.82], [.03,.71], [.08,.62], [.12,.52], [.17,.46],
    [.17,.43], [.15,.33], [.11,.22], [.07,.12], [.03,.04], [0,0],
  ];
  const atlas = canvas(frames * tile, 4 * tile);
  const frame = canvas(tile, tile);
  const hi = canvas(native * 3, native * 3);
  const pad = (tile - native) / 2;
  for (let row = 0; row < 4; row++) {
    const air = row >= 2, skin = row % 2;
    const sourceRow = rows[Number(air)];
    hi.clearRect(0, 0, native * 3, native * 3);
    hi.drawImage(sheets[skin], sourceRow % 4 * native, Math.floor(sourceRow / 4) * native,
      native, native, 0, 0, native * 3, native * 3);
    const texture = hi.getImageData(0, 0, native * 3, native * 3);
    const mouthX = [53, 54, 51, 51][row], mouthY = [31, 31, 43, 42][row];

    for (const [i, [brace, voice]] of keys.entries()) {
      function move(x, y) {
        const side = Math.sign(x - 48);
        const span = Math.abs(x - 48);
        const torso = air ? 1 : smooth((90 - y) / 30);
        const arm = smooth((span - 13) / 16) * smooth((y - 24) / 20) * smooth((89 - y) / 14);
        const face = (1 - smooth((Math.abs(x - mouthX) - 7) / 13)) * smooth((mouthY + 20 - y) / 13);
        const upperLip = smooth((mouthY + 2 - y) / 5);
        let dx = (x - 48) * torso * (.09 * voice - .055 * brace);
        let dy = torso * (7 * brace - 4 * voice);
        dx += side * arm * (12 * voice - 7 * brace);
        dy += arm * (-14 * voice - 6 * brace);
        // Open the face from the upper teeth to the chin, with a lifted brow.
        dy += face * voice * (4 - 13 * upperLip);
        if (air) {
          const wing = Math.max(0, span - 12) * smooth((72 - y) / 24);
          dx += side * wing * (.19 * voice - .29 * brace);
          dy += wing * (.64 * brace - .47 * voice);
          dy += smooth((y - 58) / 26) * (6 * voice - 4 * brace);
        }
        return [x + dx, y + dy];
      }
      window.drawSpriteMesh(frame, texture, move, native, tile);
      if (voice > .04) {
        const [mx, upper] = move(mouthX, mouthY - 2);
        const [, lower] = move(mouthX, mouthY + 2);
        const w = (air ? 4.0 : 5.3) + 2.9 * voice, h = lower - upper;
        frame.save();
        frame.translate(pad + mx, pad + upper);
        frame.globalAlpha = Math.min(1, voice * 2.6);
        frame.beginPath();
        frame.moveTo(-w, h * .18);
        frame.bezierCurveTo(-w*.66, -h*.16, w*.48, -h*.12, w, h*.15);
        frame.bezierCurveTo(w*.88, h*.76, w*.30, h*1.08, -w*.37, h*.97);
        frame.quadraticCurveTo(-w*.96, h*.79, -w, h*.18);
        frame.fillStyle = "#381e20"; frame.fill();
        frame.clip();
        frame.fillStyle = "#180f13"; frame.beginPath();
        frame.ellipse(0, h*.32, w*.79, h*.47, 0, 0, Math.PI*2); frame.fill();
        frame.fillStyle = "#ad6158"; frame.beginPath();
        frame.ellipse(-.3, h*.94, w*.60, h*.22, -.12, 0, Math.PI*2); frame.fill();
        for (const shift of [-.76, -.41, .03, .44, .78]) {
          const x = w * shift, fang = Math.abs(shift) > .7;
          frame.fillStyle = fang ? "#eddaa2" : "#baaa85";
          frame.beginPath(); frame.moveTo(x - 1.1, 0); frame.lineTo(x + 1.0, -.3);
          frame.lineTo(x - shift*.65, h * (fang ? .38 : .18)); frame.fill();
          if (fang) {
            frame.beginPath(); frame.moveTo(x - 1, h); frame.lineTo(x + .9, h);
            frame.lineTo(x - shift*.6, h*.67); frame.fill();
          }
        }
        frame.restore();
      }
      atlas.drawImage(frame.canvas, i * tile, row * tile);
    }
  }
  return atlas.canvas.toDataURL("image/webp", .95).split(",")[1];
}
