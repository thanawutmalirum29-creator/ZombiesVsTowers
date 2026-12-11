import { test, expect } from "@playwright/test";

test("every falling zombie and equipped skin draws the complete death clip, mirrored and on the correct layer", async ({ page }) => {
  test.slow();
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const issues = await page.evaluate(async () => {
    const { ENEMY_BASE } = await import("/scr/data/waveConfig.js");
    const { DEATH_TILE, addZombieDeath, drawZombieDeaths, zombieDeathSheet } =
      await import("/scr/render/zombieDeaths.js");
    const { HAS_DEATH_48 } = await import("/scr/render/zombieDeathAssets.js");
    const problems = [];
    if (!HAS_DEATH_48) problems.push("Published 48-frame atlases must be enabled");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const ctx = canvas.getContext("2d");
    const draw = ctx.drawImage.bind(ctx);
    let crop, mirrored, columns;
    ctx.drawImage = (image, sx, sy, ...rest) => {
      crop = sy / DEATH_TILE * columns + sx / DEATH_TILE;
      mirrored = ctx.getTransform().a < 0;
      draw(image, sx, sy, ...rest);
    };
    for (const [type, enemy] of Object.entries(ENEMY_BASE)) for (const skin of ["default", "Songkran"]) {
      const sheet = zombieDeathSheet(type, skin);
      if (type === "brute_ground") {
        if (sheet.clip || sheet.image) problems.push("The exploding brute still has a falling pose");
        continue;
      }
      await sheet.ready;
      const clip = sheet.clip;
      if (!clip || clip.frames !== 48 || clip.contact !== 30 ||
        sheet.image?.width !== clip.columns * DEATH_TILE ||
        sheet.image.height !== Math.ceil(clip.frames/clip.columns) * DEATH_TILE) {
        problems.push(type + "/" + skin); continue;
      }
      columns = clip.columns;
      const list = [];
      addZombieDeath(list, { x: 47, y: 42, moveType: enemy.type, aimAngle: Math.PI }, type, skin);
      const pictures = new Set();
      for (let f = 0; f < clip.frames; f++) {
        list[0].age = (f + .1) / clip.fps;
        const airborne = enemy.type === "air" && f < clip.contact;
        ctx.clearRect(0, 0, 96, 96);
        crop = -1;
        drawZombieDeaths(ctx, list, !airborne);
        if (crop !== -1) problems.push([type, skin, f, "wrong layer"]);
        drawZombieDeaths(ctx, list, airborne);
        if (crop !== f || !mirrored) problems.push([type, skin, f, "wrong cel or facing"]);
        pictures.add(canvas.toDataURL());
      }
      // The native bake checks every pre-contact cel. At reduced display
      // size a few final subpixel settling frames may look identical.
      if (pictures.size < 40) problems.push([type,skin,pictures.size]);
    }
    return problems;
  });
  expect(issues).toEqual([]);
});

test("the last kill earns credit once, finishes falling, and autoplay starts the next wave", async ({ page }) => {
  test.slow();
  await page.goto("/");
  await page.locator("#deployBtn").click();
  await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { api } = await import("/scr/systems/api.js");
    const { applyFullGameData } = await import("/scr/systems/saveSystem.js");
    const { spawnWave } = await import("/scr/systems/waveController.js");
    const { Zombie } = await import("/scr/entities/Zombie.js");
    const { zombieDeathSheet } = await import("/scr/render/zombieDeaths.js");
    applyFullGameData((await api.placeTower("normal", 0)).state);
    applyFullGameData((await api.equipZombieSkin("ground_melee", "Songkran")).state);
    const sheet = zombieDeathSheet("ground_melee", "Songkran");
    await sheet.ready;
    await spawnWave();
    state.autoPlay = true;
    const z = new Zombie("ground", 12, 30, 5, 1, false, "melee", 0, 0, 0, "ground_melee");
    Object.assign(z, { x: 120, y: 260, hp: 0 });
    Object.assign(state, { spawnQueue: [], zombiesPendingSpawn: 0, zombiesTotalThisWave: 1, zombies: [z] });
    const report = window.deathReport = { credits: 0, duringBriefing: [], revived: false, settledAt: null, nextStartAt: null, finishedAt: null };
    const realComplete = api.completeWave.bind(api);
    api.completeWave = async (...args) => {
      const result = await realComplete(...args);
      report.settledAt = performance.now();
      return result;
    };
    const realStart = api.startWave.bind(api);
    api.startWave = (...args) => {
      report.nextStartAt = performance.now();
      report.finishedAt = state.effects.zombieDeaths.length;
      return realStart(...args);
    };
    const realKill = api.killZombie.bind(api);
    api.killZombie = (...args) => { report.credits++; return realKill(...args); };
    const ctx = document.querySelector("#game").getContext("2d"), draw = ctx.drawImage.bind(ctx);
    ctx.drawImage = (image, ...args) => {
      if (image === sheet.image && state.planning) {
        report.duringBriefing.push(state.effects.zombieDeaths[0]?.age ?? 0);
        report.revived ||= state.zombies.includes(z);
      }
      draw(image, ...args);
    };
  });
  await expect.poll(() => page.evaluate(() => Math.max(0, ...window.deathReport.duringBriefing))).toBeGreaterThan(.45);
  await expect.poll(() => page.evaluate(async () => (await import("/scr/core/state.js")).state.effects.zombieDeaths.length)).toBe(0);
  const { credits, revived } = await page.evaluate(() => window.deathReport);
  expect(credits).toBe(1);
  expect(revived).toBe(false);
  await expect.poll(() => page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    return [state.wave, state.waveOutcome];
  }), { timeout: 10000 }).toEqual([2, "active"]);
  const report = await page.evaluate(() => window.deathReport);
  expect(report.nextStartAt - report.settledAt).toBeGreaterThanOrEqual(2950);
  expect(report.finishedAt).toBe(0);
});


test("missing extended sheet falls back to the legacy atlas without switching a playing clip", async ({ page }) => {
  await page.route("**/assets/art/zombie-deaths-48f/**", route => route.abort());
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const { zombieDeathSheet, addZombieDeath, advanceZombieDeaths, zombieDeathClip } =
      await import("/scr/render/zombieDeaths.js");
    const sheet = zombieDeathSheet("boss_air", "default");
    const list = [];
    addZombieDeath(list, { x: 40, y: 40, moveType: "air" }, "boss_air", "default");
    const early = list[0].clip;
    await sheet.ready;
    const locked = list[0].clip === early;
    addZombieDeath(list, { x: 40, y: 40, moveType: "air" }, "boss_air", "default");
    const frames = list[1].clip.frames;
    const loaded = !!list[1].image;
    advanceZombieDeaths(list, 3);
    const timing = Object.keys((await import("/scr/render/zombieMotion.js")).ZOMBIE_ART).every(type => {
      const clip = zombieDeathClip(type, true);
      if (type === "brute_ground") return !clip;
      return clip.contact === 30 && clip.frames / clip.fps + .22 < 3;
    });
    return { frames, loaded, locked, cleared: !list.length, timing };
  });
  expect(result).toEqual({ frames: 20, loaded: true, locked: true, cleared: true, timing: true });
});

test("both brute skins erupt into a pool and mark each poisoned tower on the field", async ({ page }) => {
  const oldAtlases = [];
  page.on("request", request => {
    if (/zombie-deaths[^/]*\/[^/]+\/brute_ground\.webp/.test(request.url())) oldAtlases.push(request.url());
  });
  await page.goto("/");
  await page.locator("#deployBtn").click();
  await expect(page.locator("#battleView")).toBeVisible();
  const frames = await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { drawInitialBattlefield } = await import("/scr/core/gameLoop.js");
    const { advanceCombatStep } = await import("/scr/systems/combatStep.js");
    const { Zombie } = await import("/scr/entities/Zombie.js");
    const { Tower } = await import("/scr/entities/Tower.js");
    const { playerData } = await import("/scr/systems/playerData.js");
    const { loadTowerSprites } = await import("/scr/render/outpostSprites.js");
    await loadTowerSprites("default");
    const ctx = document.getElementById("game").getContext("2d");
    const pixel = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3);
    // The top half of the spill is clear of tower art. Count both water and petals.
    function spillColors() {
      const pixels = ctx.getImageData(125, 446, 110, 49).data;
      let water = 0, petals = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const [r, g, b] = pixels.subarray(i, i + 3);
        if (g > 120 && b > r + 48 && g > r + 40) water++;
        if (r > 180 && r > g + 45 && b > g + 12) petals++;
      }
      return { water, petals };
    }
    const capture = [];
    for (const skin of ["default", "Songkran"]) {
      playerData.zombieSkin.equipped.brute_ground = skin;
      const brute = new Zombie("ground", 100, 40, 20, 0, false, "melee", 0, null, .02, "brute_ground");
      Object.assign(brute, { x: 180, y: 500 });
      const towers = [new Tower(146, 535, "normal"), new Tower(214, 535, "healer"), new Tower(305, 535, "rapid")];
      Object.assign(state, { towers, zombies: [brute], bullets: [], zombieProjectiles: [],
        poisonPools: [], waveOutcome: "active", planning: false, zombiesPendingSpawn: 1 });
      drawInitialBattlefield();
      brute.hp = 0;
      advanceCombatStep(1 / 60);
      drawInitialBattlefield();
      const core = pixel(180, 499);
      playerData.zombieSkin.equipped.brute_ground = skin === "default" ? "Songkran" : "default";
      advanceCombatStep(.19);
      drawInitialBattlefield();
      const burst = spillColors();
      advanceCombatStep(.51);
      drawInitialBattlefield();
      const ground = pixel(180, 499);
      const pool = spillColors();
      const sources = towers.map(t => t.poison?.skin ?? null);
      const marked = towers.map(t => pixel(t.x + 15, t.y - 13));
      const falling = state.effects.zombieDeaths.length;
      advanceCombatStep(6);
      drawInitialBattlefield();
      capture.push({ skin, core, ground, cleared: pixel(180, 499), marked, falling, burst, pool, sources,
        after: towers.map(t => pixel(t.x + 15, t.y - 13)) });
    }
    return capture;
  });
  for (const { skin, core, ground, cleared, marked, falling, after, sources } of frames) {
    expect(core).toEqual(skin === "Songkran" ? [239, 255, 255] : [255, 249, 220]);
    expect(sources).toEqual([skin, skin, null]);
    expect(ground).not.toEqual(core);
    expect(ground).not.toEqual(cleared);
    expect(marked.slice(0, 2)).toEqual([[196, 239, 111], [196, 239, 111]]);
    expect(after[0]).not.toEqual(marked[0]);
    expect(after[1]).not.toEqual(marked[1]);
    expect(after[2]).toEqual(marked[2]);
    expect(falling).toBe(0);
  }
  for (const stage of ["burst", "pool"]) {
    expect(frames[1][stage].water).toBeGreaterThan(frames[0][stage].water + 100);
    expect(frames[1][stage].petals).toBeGreaterThan(frames[0][stage].petals + 8);
  }
  expect(oldAtlases).toEqual([]);
});
