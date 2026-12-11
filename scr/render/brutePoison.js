import { BRUTE_POISON } from "../data/zombieCombat.js";
import { drawSplashWave, drawWaterFlower } from "./songkranWater.js";

const tau = 2 * Math.PI;
const burstSeconds = .52;

function blob(ctx, x, y, rx, ry, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, tau);
  ctx.fill();
}

// One hand-shaped puddle in unit coordinates, rotated per impact. Scalloped
// edges, pooled fluid and bursting surface bubbles keep it distinct from a range ring.
function puddleOutline(ctx) {
  ctx.beginPath();
  ctx.moveTo(-.96, -.14);
  ctx.bezierCurveTo(-1.06, -.45, -.69, -.46, -.65, -.65);
  ctx.bezierCurveTo(-.61, -.96, -.35, -.79, -.17, -.92);
  ctx.bezierCurveTo(.10, -1.08, .20, -.77, .44, -.82);
  ctx.bezierCurveTo(.76, -.91, .68, -.54, .86, -.43);
  ctx.bezierCurveTo(1.10, -.28, .85, -.07, .95, .15);
  ctx.bezierCurveTo(1.04, .42, .73, .41, .66, .63);
  ctx.bezierCurveTo(.53, .96, .28, .77, .08, .93);
  ctx.bezierCurveTo(-.16, 1.05, -.30, .79, -.54, .78);
  ctx.bezierCurveTo(-.84, .77, -.65, .49, -.87, .36);
  ctx.bezierCurveTo(-1.07, .22, -.85, .02, -.96, -.14);
  ctx.closePath();
}

function drawScentedWater(ctx, age, seed) {
  // Ripples spread from each floating blossom and fade back into the slick.
  for (let i = 0; i < 3; i++) {
    const angle = seed + i * tau / 3 + .09 * Math.sin(age + i);
    const x = Math.cos(angle) * (.50 + i * .045);
    const y = Math.sin(angle) * (.50 + i * .045);
    const t = (age * .78 + i / 3) % 1;
    ctx.save();
    ctx.globalAlpha *= 1 - t;
    ctx.strokeStyle = "#c3ffff"; ctx.lineWidth = .017;
    ctx.beginPath(); ctx.ellipse(x, y, .10 + .17 * t, .07 + .12 * t, .12, .18, 5.75); ctx.stroke();
    ctx.restore();
    drawWaterFlower(ctx, x, y, i === 1 ? .069 : .084, angle + age * .35, i !== 1);
  }
}

export function drawPoisonPools(ctx, pools, lead = 0) {
  for (const pool of pools) {
    const age = pool.age + lead;
    if (age >= BRUTE_POISON.poolSeconds) continue;
    const seed = pool.x * .13 + pool.y * .07;
    const festival = pool.skin === "Songkran";
    const bloom = Math.min(1, .51 + age * 2.8);
    const r = BRUTE_POISON.radius * bloom;
    ctx.save();
    ctx.translate(pool.x, pool.y);
    ctx.rotate(seed % tau);
    ctx.scale(r, r);
    ctx.globalAlpha *= Math.min(1, (BRUTE_POISON.poolSeconds - age) / .40);
    puddleOutline(ctx);
    const acid = ctx.createRadialGradient(-.13, -.16, .06, 0, 0, 1);
    acid.addColorStop(0, festival ? "#91b641c9" : "#759435ac");
    acid.addColorStop(.68, festival ? "#158d80d6" : "#4d802dbd");
    acid.addColorStop(.91, festival ? "#49d8dbdc" : "#9bbd46d8");
    acid.addColorStop(1, festival ? "#10698fdc" : "#2f4727ca");
    ctx.fillStyle = acid;
    ctx.fill();
    ctx.strokeStyle = festival ? "#14566b" : "#263d20";
    ctx.lineWidth = .034;
    ctx.stroke();
    ctx.strokeStyle = festival ? "#c7fcffdc" : "#c3d965b9";
    ctx.lineWidth = .013;
    ctx.stroke();

    // Thin films gather along the outer lobes, with dark vents in the middle.
    ctx.lineCap = "round";
    ctx.strokeStyle = festival ? "#d8ffff" : "#d0e88b99"; ctx.lineWidth = .019;
    ctx.beginPath(); ctx.moveTo(-.85, -.17); ctx.bezierCurveTo(-.90, -.34, -.66, -.34, -.58, -.56);
    ctx.moveTo(.12, .79); ctx.quadraticCurveTo(.28, .65, .43, .71); ctx.stroke();
    ctx.strokeStyle = "#385927a0"; ctx.lineWidth = .033;
    ctx.beginPath(); ctx.moveTo(-.36, .19); ctx.bezierCurveTo(-.18, .03, .06, .29, .28, .05); ctx.stroke();
    for (let i = 0; i < 5; i++) {
      const angle = i * 2.41;
      const x = Math.cos(angle) * .92, y = Math.sin(angle) * .92;
      blob(ctx, x, y, .044, .033, festival ? "#176885" : "#405b2a");
      blob(ctx, x, y - .006, .035, .024, festival ? "#89eeed" : "#a1c255");
    }

    for (let i = 0; i < 9; i++) {
      const angle = i * 2.40;
      const dist = .23 + .50 * ((i * .41) % 1);
      const x = Math.cos(angle) * dist, y = Math.sin(angle) * dist;
      const t = (age * .9 + i * .31) % 1;
      const size = .028 + .038 * t;
      blob(ctx, x, y, size * 1.55, size * .76, "#385b26bb");
      if (t < .78) {
        blob(ctx, x, y - size * .48, size, size * .81, "#accd59");
        blob(ctx, x - size * .25, y - size * .72, size * .29, size * .18, "#edffab");
      } else {
        ctx.strokeStyle = "#c6e3849c"; ctx.lineWidth = .009;
        ctx.beginPath(); ctx.ellipse(x, y, size * 1.8, size * .84, 0, 0, tau); ctx.stroke();
      }
    }
    if (festival) drawScentedWater(ctx, age, seed);
    ctx.restore();
  }
}

export function drawPoisonBursts(ctx, pools, lead = 0) {
  for (const pool of pools) {
    const t = (pool.age + lead) / burstSeconds;
    if (t >= 1) continue;
    const travel = 1 - (1 - t) ** 2;
    const phase = (pool.x + pool.y) % tau;
    ctx.save();
    ctx.translate(pool.x, pool.y);
    ctx.globalAlpha *= 1 - t * t;
    const front = 10 + (BRUTE_POISON.radius - 10) * travel;
    if (pool.skin === "Songkran") {
      // A crown of scented water breaks outward and leaves the floating flowers below.
      drawSplashWave(ctx, front, 4.5 + 5 * Math.sin(Math.PI * t), phase + .22 * t);
      for (let i = 0; i < 6; i++) {
        const a = phase + i * tau / 6;
        const reach = front * (.57 + .09 * (i % 3));
        const lift = 16 * Math.sin(Math.PI * t);
        drawWaterFlower(ctx, Math.cos(a) * reach, Math.sin(a) * reach - lift,
          (3 + i % 2) * (1 - .55 * t), a + 2.8 * t, i % 2 === 0);
      }
      const flash = 8 * Math.max(0, 1 - t / .42);
      if (flash > 0) blob(ctx, 0, -1, flash, flash * .85, "#efffff");
      ctx.restore();
      continue;
    }
    ctx.strokeStyle = "#dbff94";
    ctx.lineWidth = 3.2 * (1 - t) + .6;
    ctx.beginPath(); ctx.arc(0, 0, front, 0, tau); ctx.stroke();
    // A cloud rolls out beneath the flying droplets, thinning as the fluid lands.
    ctx.save();
    ctx.globalAlpha *= .8 * (1 - t);
    for (let i = 0; i < 7; i++) {
      const a = phase + i * tau / 7;
      const spread = 7 + 19 * travel;
      const x = Math.cos(a) * spread, y = Math.sin(a) * spread * .76 - 17 * travel;
      const puff = 6 + (i % 3) + 6 * Math.sin(Math.PI * t);
      blob(ctx, x, y, puff, puff * .9, "#52792e");
      blob(ctx, x - 1, y - 2, puff * .8, puff * .7, "#b1cf5c");
    }
    ctx.restore();
    // Heavy globs arc out of the bright core and break up around the shock front.
    for (let i = 0; i < 12; i++) {
      const angle = phase + i * tau / 12;
      const distance = (12 + travel * (39 + (i * 7) % 18));
      const x = Math.cos(angle) * distance;
      const y = Math.sin(angle) * distance - 18 * Math.sin(Math.PI * t);
      const size = (4 + i % 4) * (1 - .67 * t);
      blob(ctx, x, y, size, size * .82, "#2f4528");
      blob(ctx, x, y - 1, size * .78, size * .66, "#bed85d");
      blob(ctx, x - size * .18, y - size * .35, size * .24, size * .16, "#effab2");
    }
    if (t < .63) {
      const core = (1 - t / .63) * (17 + 27 * travel);
      ctx.fillStyle = "#e7fa9c";
      ctx.beginPath();
      for (let i = 0; i < 20; i++) {
        const a = i * tau / 20 + phase;
        const ray = core * (i % 2 ? .47 : 1.18);
        const x = Math.cos(a) * ray, y = Math.sin(a) * ray;
        if (!i) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath(); ctx.fill();
      blob(ctx, 0, -1, core * .44, core * .39, "#fff9dc");
    }
    ctx.restore();
  }
}

// Local to the emplacement, so the slime and warning glyph remain legible
// as the barrel rotates. The HP plate is drawn in front of this layer.
export function drawPoisonedTower(ctx, tower, time) {
  ctx.save();
  const festival = tower.poison?.skin === "Songkran";
  ctx.lineCap = "round";
  ctx.strokeStyle = "#25452d"; ctx.lineWidth = 4.5;
  ctx.beginPath(); ctx.moveTo(-14, 8); ctx.quadraticCurveTo(-6, 15, 10, 9); ctx.stroke();
  ctx.strokeStyle = "#b2e158"; ctx.lineWidth = 2.3;
  ctx.stroke();
  if (festival) {
    ctx.strokeStyle = "#70e4ef"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-13, 7); ctx.quadraticCurveTo(-7, 11, -2, 10); ctx.stroke();
    drawWaterFlower(ctx, -12, 8, 4.3, -.4, true);
  }
  for (let i = 0; i < 3; i++) {
    const t = (time * .85 + i / 3 + Math.abs(tower.x) * .015) % 1;
    const x = -15 + i * 11 + 1.6 * Math.sin(t * tau);
    const y = 9 - 20 * t;
    blob(ctx, x, y, 2.1 - t, 2.4 - t, "#a7e863");
  }
  ctx.translate(15, -14);
  ctx.fillStyle = "#223527"; ctx.strokeStyle = "#d6f78b"; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(0, 0, 6.5, 0, tau); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#c4ef6f";
  ctx.beginPath(); ctx.moveTo(0, -4.8); ctx.quadraticCurveTo(-5.9, 1.7, -1.7, 3.6);
  ctx.quadraticCurveTo(4, 5.1, 3.2, .4); ctx.closePath(); ctx.fill();
  ctx.restore();
}
