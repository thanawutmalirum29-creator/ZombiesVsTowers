// Bake the battle cels from the actual equipped heads. Run with Node and the
// project's Playwright Chromium (or set CHROMIUM_PATH to an installed browser).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { TOWER_HEADS, TOWER_TILE, TOWER_HEAD_SIZE } from "../scr/data/towerWeapons.js";
import { isSpecialTower } from "../scr/data/specialTowers.js";
import { CONDITION_CLIPS, CONDITION_COLUMNS, CONDITION_TILE } from "../scr/render/towerCondition.js";
import { drawNormalTower } from "../scr/render/towerSkins/base.js";

const art = new URL("../assets/art/", import.meta.url);
const types = Object.keys(TOWER_HEADS);
const radial = new Set(["storm", "healer", "seismic", "pulse_relay", "barrier_relay", "glacial_core", "chrono_rift", "inferno_wall"]);
const batteries = new Set(["rapid", "rapid_evo1", "vanguard", "flak", "lightning", "lightning_evo1", "pomegranate_storm"]);

// A dish loses its rim in sectors. A gun throws its barrel separately from
// its breech and covers. A battery sheds two banks of barrels.
const rigs = {
  dish:    [[64,64], [57,40], [40,59], [85,53], [50,84], [79,84]],
  gun:     [[63,64], [42,51], [45,78], [74,44], [76,83], [98,64]],
  battery: [[61,64], [43,49], [43,79], [72,45], [96,77], [97,52]],
};

function bake({ skin, index, standalone, sourceSize, fieldSize, tile, columns, clips, joints }) {
  function canvas(width, height = width) {
    const element = document.createElement("canvas");
    element.width = width;
    element.height = height;
    return element.getContext("2d", { willReadFrequently: true });
  }
  const clamp = x => Math.max(0, Math.min(1, x));
  const ease = x => { const t = clamp(x); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;
  const tau = 2 * Math.PI;
  const wet = skin === "Songkran";
  const cold = wet || skin === "obsidian";
  const light = cold ? "#82faff" : "#ffc15d";
  const hot = cold ? "#d8ffff" : "#fff4b1";
  const head = canvas(sourceSize);

  if (skin === "obsidian") {
    head.save();
    head.translate(sourceSize / 2, sourceSize / 2);
    head.scale(sourceSize / fieldSize, sourceSize / fieldSize);
    window.drawObsidian(head, { fireAnim: 0 });
    head.restore();
  } else if (standalone) {
    head.drawImage(window.singleHead, 0, 0, sourceSize, sourceSize);
  } else {
    head.drawImage(window.headAtlas, index % 8 * sourceSize, Math.floor(index / 8) * sourceSize,
      sourceSize, sourceSize, 0, 0, sourceSize, sourceSize);
  }

  const source = head.getImageData(0, 0, sourceSize, sourceSize);
  const worn = canvas(sourceSize);
  const damageMask = canvas(sourceSize);
  const patina = worn.createImageData(sourceSize, sourceSize);
  const regions = new Uint8Array(sourceSize * sourceSize);
  const drift = index * .73;
  const vent = { x: 53 + index % 5, y: 48 + index % 4 };
  const parts = joints.map(() => {
    const bright = canvas(sourceSize), burned = canvas(sourceSize);
    return { bright, burned, pixels: bright.createImageData(sourceSize, sourceSize),
      soot: burned.createImageData(sourceSize, sourceSize), area: 0, cx: 0, cy: 0 };
  });

  // Assign each original texel exactly once. The small irregularity cuts a
  // jagged seam into the paint but preserves recognisable armour and flowers.
  for (let y = 0; y < sourceSize; y++) for (let x = 0; x < sourceSize; x++) {
    const px = x + 3.1 * Math.sin(y * .18 + drift) + 1.3 * Math.sin(y * .49);
    const py = y + 2.8 * Math.sin(x * .24 + drift);
    let nearest = 0, distance = Infinity;
    joints.forEach(([jx, jy], i) => {
      const d = (px - jx) ** 2 + (py - jy) ** 2;
      if (d < distance) { nearest = i; distance = d; }
    });
    regions[y * sourceSize + x] = nearest;
  }
  for (let y = 0; y < sourceSize; y++) for (let x = 0; x < sourceSize; x++) {
    const at = y * sourceSize + x, k = at * 4, alpha = source.data[k + 3];
    if (!alpha) continue;
    const region = regions[at], part = parts[region];
    part.area += alpha; part.cx += x * alpha; part.cy += y * alpha;
    const rgb = source.data.subarray(k, k + 4);
    part.pixels.data.set(rgb, k);
    const lum = .30 * rgb[0] + .53 * rgb[1] + .17 * rgb[2];
    const seam = regions[at + 1] !== region || regions[at + sourceSize] !== region;
    const edge = regions[at - 1] !== region || regions[at - sourceSize] !== region;
    const ash = seam ? .27 : .67;
    part.soot.data.set([lum * ash + rgb[0] * .1 + 12, lum * ash + rgb[1] * .08 + 9,
      lum * ash + rgb[2] * .08 + 8, alpha], k);
    const burn = clamp(1 - Math.hypot(x - vent.x, (y - vent.y) * .78) / 32);
    const crack = seam && burn > .16;
    for (let c = 0; c < 3; c++) {
      patina.data[k + c] = crack ? 23 + c : rgb[c] * (1 - .49 * burn);
    }
    if (edge && burn > .36 && (x + 2 * y) % 8 < 5) {
      patina.data.set(cold ? [72, 173, 178] : [202, 117, 47], k);
    }
    patina.data[k + 3] = alpha;
  }
  worn.putImageData(patina, 0, 0);
  // A sprung seam exposes the hot conductor beneath the left armour plate.
  damageMask.translate(vent.x, vent.y);
  for (const [offset, width, paint] of [[0, 3.5, "#25251f"], [-.6, 1.25, cold ? "#72d1d2" : "#ed9a48"]]) {
    damageMask.strokeStyle = paint; damageMask.lineWidth = width;
    damageMask.beginPath(); damageMask.moveTo(-10, -5+offset); damageMask.lineTo(-4, -3+offset);
    damageMask.lineTo(-5, 1+offset); damageMask.lineTo(2, 4+offset); damageMask.lineTo(1, 9+offset); damageMask.stroke();
  }
  damageMask.setTransform(1,0,0,1,0,0);
  damageMask.globalCompositeOperation = "destination-in"; damageMask.drawImage(head.canvas, 0, 0);
  worn.drawImage(damageMask.canvas, 0, 0);
  for (const part of parts) {
    if (!part.area) continue;
    part.cx /= part.area; part.cy /= part.area;
    part.bright.putImageData(part.pixels, 0, 0);
    part.burned.putImageData(part.soot, 0, 0);
  }

  const size = columns * tile;
  const total = Math.max(...Object.values(clips).map(clip => clip.start + clip.count));
  const g = canvas(size, Math.ceil(total / columns) * tile);
  function polygon(points, color) {
    g.fillStyle = color;
    g.beginPath(); g.moveTo(...points[0]);
    for (const p of points.slice(1)) g.lineTo(...p);
    g.closePath(); g.fill();
  }
  function line(points, color, width) {
    g.strokeStyle = color; g.lineWidth = width; g.lineJoin = "bevel";
    g.beginPath(); g.moveTo(...points[0]);
    for (const p of points.slice(1)) g.lineTo(...p);
    g.stroke();
  }
  function dot(x, y, width, height, color) {
    g.fillStyle = color; g.fillRect(Math.round(x), Math.round(y), width, height);
  }
  function puff(x, y, radius, opacity) {
    g.save(); g.globalAlpha *= opacity; g.translate(x, y); g.scale(radius, radius);
    polygon([[-1,.16],[-.96,-.28],[-.64,-.54],[-.58,-.83],[-.17,-1.0],[.20,-.94],
      [.5,-.71],[.83,-.65],[1,-.28],[.93,.24],[.5,.46],[-.11,.48],[-.35,.67],[-.78,.58]], wet ? "#537775" : "#4f4a42");
    polygon([[-.84,-.23],[-.55,-.46],[-.5,-.71],[-.16,-.87],[.17,-.82],[.37,-.59],
      [.10,-.54],[-.12,-.63],[-.32,-.41],[-.64,-.28]], wet ? "#b6d8d1" : "#ada38b");
    g.restore();
  }
  function ventSmoke(frame, strength, x = vent.x, y = vent.y) {
    for (const offset of [0, .49]) {
      const t = (frame / 8 + offset) % 1;
      const driftX = -3 - 9 * t + 3 * Math.sin(t * tau + drift);
      puff(x + driftX, y - 5 - 21 * t, (4.5 + 7 * t) * strength, .88 * Math.sin(Math.PI * t));
    }
    dot(x - 2, y, 4, 2, light);
    dot(x + 2, y - 1, 2, 1, hot);
  }
  function sparks(x, y, t, weld = false) {
    for (let i = 0; i < 7; i++) {
      const age = (t + i * .173) % 1;
      const a = -2.78 + i * .40 + .17 * Math.sin(drift + i);
      const travel = age * (9 + i % 3 * 5);
      const px = x + Math.cos(a) * travel, py = y + Math.sin(a) * travel + 5 * age * age;
      g.save(); g.globalAlpha *= 1 - age;
      dot(px, py, i % 3 === 0 ? 3 : 2, 2, weld ? "#8cf1e7" : light);
      if (i % 2 === 0) dot(px, py - 1, 1, 1, hot);
      g.restore();
    }
  }
  function chassis(exposure) {
    g.save(); g.globalAlpha = exposure;
    g.fillStyle = wet ? "#1b3939a1" : "#201f1ba1";
    g.beginPath(); g.ellipse(64,70,33,18,-.08,0,tau); g.fill();
    for (const [x,y] of [[34,66],[41,76],[53,82],[76,45],[88,78],[92,68]]) {
      dot(x,y,4,3,"#38352f"); dot(x,y,2,1,wet ? "#a58960" : "#867d6d");
    }
    polygon([[46,48],[74,44],[83,54],[82,75],[74,82],[50,81],[43,71]], "#242725");
    line([[46,56],[51,50],[72,48],[78,54]], "#716c58", 2.4);
    g.fillStyle = "#181d1b"; g.beginPath(); g.ellipse(63,64,12,10,0,0,tau); g.fill();
    line([[50,73],[55,67],[58,70],[64,64],[69,67]], "#a66f42", 2.3);
    line([[75,72],[70,68],[70,61],[65,56]], wet ? "#439d9c" : "#657c77", 2);
    for (const [x,y] of [[48,55],[75,52],[48,75],[76,76]]) dot(x,y,3,2,"#b19d71");
    g.restore();
  }

  const landX = [0, -8, -8, 9, 8, 6], landY = [3, -5, 9, -7, 11, 4];
  const roll = [.14, -.52, .43, .56, -.67, .73];
  function fragment(part, i, separation, loft, burn) {
    if (!part.area) return;
    const { cx, cy } = part;
    const x = mix(cx, 64 + (cx - 64) * .84 + landX[i], separation) + landX[i] * .85 * loft;
    const y = mix(cy, 66 + (cy - 64) * .68 + landY[i], separation) - (9 + i * 1.1) * loft;
    if (separation > 0) {
      g.save(); g.globalAlpha = .43 * separation; g.fillStyle = "#181a16";
      g.beginPath(); g.ellipse(x+1, y+5+9*loft, 6+i%3*2, 3+i%2, roll[i], 0, tau);
      g.fill(); g.restore();
    }
    g.save(); g.translate(x, y);
    g.rotate(roll[i] * (separation + .45 * loft));
    g.scale(1 - separation * .22, 1 - separation * (.32 + i % 3 * .07));
    g.drawImage(part.burned.canvas, -cx, -cy);
    if (burn < 1) { g.globalAlpha = 1 - burn; g.drawImage(part.bright.canvas, -cx, -cy); }
    g.restore();
  }
  function jacks(t) {
    const reach = Math.sin(t * Math.PI) ** .65;
    if (reach < .02) return;
    for (const side of [-1,1]) {
      const x = 64 + side * (38 - 8 * reach), y = 72 - 14 * reach;
      const rail = [[64 + side * 21,79],[64 + side * 32,80],[x,y+9],[x,y-4],[x-side*5,y-7]];
      line(rail, "#262a26", 6 * reach);
      line(rail, wet ? "#d6a04e" : "#8d9c88", 3.1 * reach);
      dot(x - 1,y - 6,3,2,"#adf5dc");
    }
  }
  function paint(phase, frame, count) {
    const t = frame / (count - 1);
    if (phase === "critical") {
      g.drawImage(worn.canvas, 0, 0);
      ventSmoke(frame, 1.05);
      if (frame === 2 || frame === 3 || frame === 6) sparks(vent.x, vent.y, frame / 8);
      return;
    }
    if (phase === "rebuild" && frame === count - 1) { g.drawImage(head.canvas, 0, 0); return; }
    if (phase === "collapse") {
      if (frame === 0) { g.drawImage(worn.canvas, 0, 0); sparks(vent.x,vent.y,.18); return; }
      const split = ease(t);
      chassis(split);
      parts.forEach((part, i) => fragment(part, i, split, Math.sin(t * Math.PI), split));
      if (frame < 6) {
        g.save(); g.globalAlpha = 1 - t;
        sparks(62, 63, t * .85); puff(55-10*t, 54-13*t, 4+9*t, .75); g.restore();
      }
      return;
    }
    if (phase === "wreck") {
      chassis(1);
      parts.forEach((part, i) => fragment(part, i, 1, .08 * (1-t) * Math.sin(t*tau), 1));
      ventSmoke(frame, 1 - .52*t, 60, 65);
      dot(66, 65, frame % 3 + 1, 1, cold ? "#56bdbf" : "#e17c40");
      return;
    }
    chassis(1 - ease(t));
    jacks(t);
    // The motor seats first, then the covers, then the emitter locks in.
    parts.forEach((part, i) => {
      const seat = ease((t - i * .073) / .59);
      fragment(part, i, 1 - seat, .33 * Math.sin(seat * Math.PI), 1 - seat);
    });
    const x = 43 + 44 * t, y = 69 - 10 * Math.sin(t * Math.PI);
    dot(x - 3,y,7,2,"#81c9c0"); dot(x,y-2,2,6,"#d5fff2");
    sparks(x,y,frame * .29,true);
  }
  for (const [phase, clip] of Object.entries(clips)) for (let f = 0; f < clip.count; f++) {
    const index = clip.start + f, x = index % columns * tile, y = Math.floor(index / columns) * tile;
    g.save(); g.beginPath(); g.rect(x,y,tile,tile); g.clip();
    g.translate(x+(tile-sourceSize)/2, y+(tile-sourceSize)/2);
    paint(phase,f,clip.count); g.restore();
  }
  return g.canvas.toDataURL("image/webp", .85).split(",")[1];
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: "window.drawObsidian = " + drawNormalTower.toString() });
  const elementalOnly = process.argv.includes("--elemental");
  for (const [skin, sheet] of [["default","outpost-towers.webp"],["Songkran","songkran-towers.webp"],["obsidian",null]]) {
    if (elementalOnly && !sheet) continue;
    const output = new URL("tower-condition/" + skin + "/", art);
    await mkdir(output, { recursive: true });
    if (sheet) await page.evaluate(async data => {
      const im = new Image(); im.src = "data:image/webp;base64," + data; await im.decode(); window.headAtlas = im;
    }, (await readFile(new URL(sheet, art))).toString("base64"));
    for (const [index, type] of (sheet ? types : ["normal"]).entries()) {
      const standalone = isSpecialTower(type);
      if (elementalOnly && !standalone) continue;
      if (standalone) {
        const file = new URL("special-towers/" + skin + "/" + type + ".webp", art);
        await page.evaluate(async data => {
          const image = new Image();
          image.src = "data:image/webp;base64," + data;
          await image.decode();
          window.singleHead = image;
        }, (await readFile(file)).toString("base64"));
      }
      const joints = radial.has(type) ? rigs.dish : batteries.has(type) ? rigs.battery : rigs.gun;
      const data = await page.evaluate(bake, { skin, index, standalone, joints, sourceSize: TOWER_TILE,
        fieldSize: TOWER_HEAD_SIZE, tile: CONDITION_TILE, columns: CONDITION_COLUMNS, clips: CONDITION_CLIPS });
      await writeFile(new URL(type + ".webp", output), Buffer.from(data, "base64"));
    }
    console.log("Baked", skin);
  }
} finally {
  await browser.close();
}
