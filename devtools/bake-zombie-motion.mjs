// Rebuild the two movement sheets with the project's Playwright Chromium.
// CHROMIUM_PATH may point to a system Chromium. This runs only when the art changes.
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { drawSpriteMesh } from "./sprite-mesh.mjs";
import { ZOMBIE_ART, POSES, POSE_TILE, POSE_COLUMNS, SOURCE_TILE } from "../scr/render/zombieMotion.js";

const artFolder = new URL("../assets/art/", import.meta.url);
const types = Object.keys(ZOMBIE_ART);

function bakeSkin({ source, festival, types, frames, tile, columns, sourceTile }) {
  const tau = 2 * Math.PI;
  const pad = (tile - sourceTile) / 2;
  function canvas(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c.getContext("2d", { willReadFrequently: true });
  }

  // Hip, feet and hands in the original 96px cel. Stride, lift and arm travel
  // are in pixels. A trailing leg gives the walker and brute their uneven gait.
  function gait(hip, feet, hands, stride, lift, swing, rock, drag = 1) {
    return { hip, feet, hands, stride, lift, swing, rock, drag };
  }
  const walkers = {
    ground_melee: gait([46,58], [[30,86],[55,87]], [[19,47],[80,63]], 6,8,7,2.5,.58),
    swarm_fast: gait([49,53], [[42,85],[50,68]], [[14,52],[77,73]], 10,12,11,4),
    armored_ground: gait([48,63], [[30,87],[56,85]], [[16,60],[83,66]], 4,6,4,2),
    brute_ground: gait([51,60], [[27,85],[63,88]], [[23,72],[82,71]], 7,7,8,4,.65),
    ground_ranged: gait([46,62], [[32,87],[57,88]], [[34,56],[79,65]], 5,7,3,1.8),
    siege_ground: gait([49,65], [[30,87],[62,87]], [[30,65],[79,63]], 4,5,4,2.5,.8),
    ground_lightning: gait([46,62], [[30,87],[56,87]], [[15,66],[78,60]], 6,8,6,2),
    boss_ground: gait([51,62], [[31,87],[65,88]], [[24,73],[83,69]], 7,8,7,4.5),
  };
  if (festival) {
    walkers.ground_melee.hands = [[18,46],[71,55]]; // Water bowl
    walkers.swarm_fast.hands = [[17,73],[78,75]];  // Swing the bucket with its handle
    walkers.brute_ground.hands = [[23,75],[81,71]];
    walkers.ground_ranged.hands = [[40,56],[71,48]]; // Two-handed water pistol
    walkers.boss_ground.hands = [[25,72],[75,62]];
  }

  function walkPins(rig, t) {
    const [hipX, hipY] = rig.hip;
    const weight = Math.sin(t);
    const drop = .5 + .5 * Math.cos(2 * t - .55);
    const sway = rig.rock * weight;
    const bob = rig.rock * (drop - .55);
    const pins = [
      [hipX, hipY, sway, bob],
      [hipX + 1, 30, sway * .5, bob * .8],
      [hipX + 2, 10, -sway * .3, bob * .8 + .7 * Math.sin(t - .5)],
    ];
    for (const [i, side] of [-1, 1].entries()) {
      const p = t + i * Math.PI;
      const swing = Math.cos(p);
      const lift = Math.max(0, Math.sin(p)) ** 1.4 * rig.lift * (i ? rig.drag : 1);
      const [fx, fy] = rig.feet[i];
      const [hx, hy] = rig.hands[i];
      // Lead with the knee, then lift and plant the boot. The opposite arm advances.
      pins.push(
        [fx, fy, rig.stride * swing, 2.4 * swing - lift],
        [fx + 1, fy - 12, sway * .3 + rig.stride * .75 * Math.cos(p + .48), bob * .3 - lift * .70],
        [hipX + side * 12, hipY - 1, sway * .75, bob - side * weight],
        [hipX + side * 20, 34, -sway * .55, bob + side * weight],
        [hx, hy, -swing * rig.swing, bob - Math.cos(p - .6) * rig.swing * .55],
        [(hx + hipX + side * 20) / 2, (hy + 34) / 2, -rig.swing * .5 * Math.cos(p + .32), bob],
      );
    }
    return pins;
  }

  // Pin weighting gives a continuous skin across the knees, cuffs and shoulders.
  function moveWalker(x, y, pins) {
    let dx = 0, dy = 0, total = 0;
    for (const [px, py, ox, oy] of pins) {
      const d = (x - px) ** 2 + (y - py) ** 2 + 3;
      const w = 1 / (d * d);
      dx += ox * w;
      dy += oy * w;
      total += w;
    }
    return [x + dx / total, y + dy / total];
  }

  // Shoulder roots, wing sweep, wrist fold and trailing-edge delay for each flyer.
  const wings = {
    air_melee:     { left: 37, right: 61, sweep: .76, fold: .29, lag: .62, heave: 2.6 },
    air_swarm:     { left: 39, right: 58, sweep: .80, fold: .37, lag: .32, heave: 2.0 },
    air_lightning: { left: 37, right: 60, sweep: .67, fold: .25, lag: .90, heave: 3.2 },
    boss_air:      { left: 32, right: 63, sweep: .84, fold: .32, lag: .76, heave: 3.0 },
  };
  function clamp(n) { return Math.max(0, Math.min(1, n)); }
  function moveWing(x, y, rig, t) {
    const side = x < 48 ? -1 : 1;
    const root = side < 0 ? rig.left : rig.right;
    const span = Math.max(0, (x - root) * side);
    // The hands and dangling cloth below the wings follow the torso.
    const membrane = clamp((76 - y) / 18);
    const bend = t - rig.lag * clamp((y - 17) / 44) - .23 * span / 34;
    const beat = Math.sin(bend) + .13 * Math.sin(2 * bend);
    const fold = .5 + .5 * Math.sin(bend + .70);
    const tail = clamp((y - 52) / 34);
    return [
      x - side * span * membrane * rig.fold * fold + tail * 2.3 * Math.sin(t - .85),
      y + rig.heave * Math.sin(t - 1.3) + span * membrane * rig.sweep * (.15 + beat)
        + tail * 1.5 * Math.cos(t - .6),
    ];
  }

  // The runner's back leg is hidden completely in the source illustration.
  // Articulate two copies of the painted leg underneath the overlapping jacket.
  function runnerLayers(body) {
    const leg = canvas(sourceTile, sourceTile);
    const upper = canvas(sourceTile, sourceTile);
    function legMask(ctx, overlap) {
      ctx.beginPath();
      ctx.moveTo(25, 63 + overlap);
      ctx.lineTo(34, 52 + overlap); ctx.lineTo(49, 50 + overlap);
      ctx.lineTo(61, 54 + overlap); ctx.lineTo(63, 75);
      ctx.lineTo(54, 95); ctx.lineTo(26, 95);
      ctx.closePath();
    }
    legMask(leg, 0);
    leg.clip();
    leg.drawImage(body, 0, 0);
    upper.drawImage(body, 0, 0);
    upper.globalCompositeOperation = "destination-out";
    legMask(upper, 6);
    upper.fill();
    return { upper: upper.canvas, leg: leg.canvas };
  }

  function runningLegs(ctx, leg, phase, hip) {
    const [x, y, dx, dy] = hip;
    // The nearer knee passes in front of the far knee on the crossover.
    for (const side of [1, -1]) {
      const t = phase + (side < 0 ? Math.PI : 0);
      const lift = Math.max(0, Math.sin(t));
      ctx.save();
      ctx.globalCompositeOperation = "destination-over";
      ctx.translate(pad + x + dx + side * 3.5, pad + y + dy - (side < 0 ? 2 : 0));
      ctx.rotate(-.39 * Math.cos(t) + .10 * lift);
      ctx.scale(side < 0 ? .9 : 1, 1 - .26 * lift);
      ctx.drawImage(leg, -x, -y);
      ctx.restore();
    }
  }

  function rotorcraft(ctx, body, type, t) {
    ctx.save();
    ctx.translate(pad + 48, pad + 48 + 1.8 * Math.sin(t));
    ctx.rotate(.035 * Math.sin(t - .4));
    ctx.translate(-48, -48);
    if (type === "air_ranged") {
      // Rotate the painted blades in a tilted disc, keeping the mast stationary.
      const cx = festival ? 49 : 48, cy = festival ? 12 : 15, cut = festival ? 18 : 21;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.transform(Math.cos(t), .19 * Math.sin(t), -Math.sin(t) / .28, Math.cos(t), 0, 0);
      // Leave the axial cap out of the rotating disc.
      for (const [start, end] of [[0, cx - 4], [cx + 4, sourceTile]]) {
        ctx.drawImage(body, start, 0, end - start, cut, start - cx, -cy, end - start, cut);
      }
      ctx.restore();
      ctx.drawImage(body, 0, cut, sourceTile, sourceTile - cut, 0, cut, sourceTile, sourceTile - cut);
      ctx.drawImage(body, cx - 4, 4, 8, cut - 4, cx - 4, 4, 8, cut - 4);
    } else {
      ctx.drawImage(body, 0, 0);
      const fans = festival ? [[22,32,7.2],[75,32,7.0]] : [[16,36,8.7],[81,36,8.7]];
      for (const [i, [x, y, r]] of fans.entries()) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(1, 1.13);
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, tau);
        ctx.clip();
        ctx.rotate(t * (i ? -2 : 2));
        ctx.scale(1, 1 / 1.13);
        ctx.drawImage(body, -x, -y);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  return (async () => {
    const image = new Image();
    image.src = source;
    await image.decode();
    const sheet = canvas(columns * tile, Math.ceil(types.length * frames / columns) * tile);
    for (const [row, type] of types.entries()) {
      const body = canvas(sourceTile, sourceTile);
      body.drawImage(image, row % 4 * sourceTile, Math.floor(row / 4) * sourceTile,
        sourceTile, sourceTile, 0, 0, sourceTile, sourceTile);
      const runner = type === "swarm_fast" ? runnerLayers(body.canvas) : null;
      const hi = canvas(sourceTile * 3, sourceTile * 3);
      hi.drawImage(runner?.upper ?? body.canvas, 0, 0, hi.canvas.width, hi.canvas.height);
      const texture = hi.getImageData(0, 0, hi.canvas.width, hi.canvas.height);
      const frame = canvas(tile, tile);
      for (let i = 0; i < frames; i++) {
        frame.clearRect(0, 0, tile, tile);
        const phase = tau * i / frames;
        if (walkers[type]) {
          const pins = walkPins(walkers[type], phase);
          window.drawSpriteMesh(frame, texture, (x, y) => moveWalker(x, y, pins), sourceTile, tile);
          if (runner) runningLegs(frame, runner.leg, phase, pins[0]);
        } else if (wings[type]) {
          window.drawSpriteMesh(frame, texture, (x, y) => moveWing(x, y, wings[type], phase), sourceTile, tile);
        } else {
          rotorcraft(frame, body.canvas, type, phase);
        }
        const index = row * frames + i;
        sheet.drawImage(frame.canvas, index % columns * tile, Math.floor(index / columns) * tile);
      }
    }
    return sheet.canvas.toDataURL("image/webp", .91).split(",")[1];
  })();
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: "window.drawSpriteMesh = " + drawSpriteMesh.toString() });
  for (const prefix of ["outpost", "songkran"]) {
    const input = await readFile(new URL(prefix + "-zombies.webp", artFolder));
    const data = await page.evaluate(bakeSkin, {
      source: "data:image/webp;base64," + input.toString("base64"), festival: prefix === "songkran",
      types, frames: POSES, tile: POSE_TILE, columns: POSE_COLUMNS, sourceTile: SOURCE_TILE,
    });
    const output = new URL(prefix + "-zombie-motion.webp", artFolder);
    await writeFile(output, Buffer.from(data, "base64"));
    console.log(output.pathname);
  }
} finally {
  await browser.close();
}
