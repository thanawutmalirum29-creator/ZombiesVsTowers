import { test, expect } from "@playwright/test";

test("reloading while the startup module is pending cannot start the obsolete document", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error" && message.text().startsWith("Game startup failed")) errors.push(message.text());
  });
  let first = true;
  await page.route("**/scr/main.js", async route => {
    if (!first) return route.continue();
    first = false;
    const response = await route.fetch();
    // Hold module evaluation, then complete the obsolete import in the same
    // beforeunload turn that previously started a fetch on a departing document.
    await route.fulfill({ response, body: `await new Promise(resolve => {
      window.releaseStartupModule = resolve;
      window.addEventListener("beforeunload", resolve, { once: true });
    });\n${await response.text()}` });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => typeof window.releaseStartupModule === "function");
  await expect(page.locator("#deployBtn")).toBeDisabled();
  await expect(page.locator("#deployBtn")).toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#deployLabel")).toHaveText("กำลังโหลดเกม...");
  await page.evaluate(() => localStorage.setItem("tvz_local_player", JSON.stringify({
    name: "Reload survivor", wave: 34, best_wave: 51, money: 4321, diamonds: 85,
  })));
  await page.reload();
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await expect(page.locator("#contentGate")).toBeHidden();
  const save = await page.evaluate(() => JSON.parse(localStorage.getItem("tvz_local_player")));
  expect([save.name, save.wave, save.money, save.diamonds]).toEqual(["Reload survivor", 34, 4321, 85]);
  expect(errors).toEqual([]);
});

test("reloading during the manifest request cancels startup and preserves the next document's save", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error" && message.text().startsWith("Game startup failed")) errors.push(message.text());
  });
  let signalRequested;
  const requested = new Promise(resolve => { signalRequested = resolve; });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let first = true;
  await page.route("**/zombie-attacks/manifest.json", async route => {
    if (!first) return route.continue();
    first = false;
    signalRequested();
    await gate;
    await route.continue();
  });
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await requested;
    await expect(page.locator("#deployBtn")).toBeDisabled();
    await page.evaluate(() => localStorage.setItem("tvz_local_player", JSON.stringify({
      name: "Manifest survivor", wave: 34, best_wave: 51, money: 4321, diamonds: 85,
    })));
    await page.reload();
    release();
    await expect(page.locator("#deployBtn")).toBeEnabled();
    await expect(page.locator("#contentGate")).toBeHidden();
    const save = await page.evaluate(() => JSON.parse(localStorage.getItem("tvz_local_player")));
    expect([save.name, save.wave, save.money, save.diamonds]).toEqual(["Manifest survivor", 34, 4321, 85]);
    expect(errors).toEqual([]);
  } finally { release(); }
});

test("a live manifest failure stays visible and the retry action recovers startup", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  let requests = 0;
  await page.route("**/zombie-attacks/manifest.json", route => {
    if (++requests === 1) return route.fulfill({ status: 503, contentType: "text/plain", body: "Unavailable" });
    return route.continue();
  });
  await page.goto("/");
  await expect(page.locator("#contentGate")).toBeVisible();
  await expect(page.locator("#contentMessage")).toContainText("Cannot load zombie attack manifest");
  await expect(page.locator("#deployBtn")).toBeDisabled();
  await page.locator("#contentRetry").click();
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await expect(page.locator("#contentGate")).toBeHidden();
  expect(requests).toBe(2);
  expect(errors).toEqual([]);
});

test("all 28 attack sheets render every frame with centered, mirrored sockets and return to locomotion", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const result = await page.evaluate(async () => {
    const { ENEMY_BASE } = await import("/scr/data/waveConfig.js");
    const { ZOMBIE_ART } = await import("/scr/render/zombieMotion.js");
    const { loadZombieSprites } = await import("/scr/render/outpostSprites.js");
    const { getZombieAttackClip, loadZombieAttackSprites, zombieAttackSockets } = await import("/scr/render/zombieAttacks.js");
    const { renderZombie } = await import("/scr/render/zombieSkins/index.js");
    const { playerData } = await import("/scr/systems/playerData.js");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 160;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const contact = document.createElement("canvas");
    contact.width = 4 * 160;
    contact.height = 7 * 160;
    const contactCtx = contact.getContext("2d");
    contactCtx.fillStyle = "#17222a";
    contactCtx.fillRect(0, 0, contact.width, contact.height);
    const calls = [];
    const draw = ctx.drawImage.bind(ctx);
    ctx.drawImage = (image, ...args) => {
      const matrix = ctx.getTransform();
      calls.push({ src: image.src, dimensions: [image.naturalWidth, image.naturalHeight], args,
        transform: [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f] });
      draw(image, ...args);
    };
    const errors = [];
    const portraits = [];
    let rendered = 0;
    const equal = (a, b, tolerance = 1e-8) => a.length === b.length && a.every((value, i) => Math.abs(value - b[i]) < tolerance);
    let index = 0;
    for (const skin of ["default", "Songkran"]) {
      await Promise.all([loadZombieSprites(skin), loadZombieAttackSprites(skin)]);
      for (const [type, base] of Object.entries(ENEMY_BASE)) {
        playerData.zombieSkin.equipped[type] = skin;
        const clip = getZombieAttackClip(type, skin);
        const scale = ZOMBIE_ART[type].size / 96;
        const zombie = { x: 80, y: 75, moveType: base.type, attackMode: base.attackMode,
          subtype: type, isBoss: type.startsWith("boss_"), hp: 100, maxHp: 100,
          aimAngle: 0, animTime: 1, moving: true, attackTimer: 1, attackCooldown: 2.1 };
        const samples = new Set();
        for (const facing of [1, -1]) {
          for (let frame = 0; frame < 20; frame++) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            calls.length = 0;
            zombie.attackAnimation = { clip, frame, facing };
            renderZombie(ctx, zombie);
            const attacks = calls.filter(call => call.src.includes("/zombie-attacks/"));
            const label = `${type}/${skin}/${facing}/${frame}`;
            const [call] = attacks;
            if (attacks.length !== 1 || !call.src.endsWith(clip.sheet) ||
                !equal(call.dimensions, [960, 768]) ||
                !equal(call.args, [(frame % 5) * 192, Math.floor(frame / 5) * 192, 192, 192, -96, -96, 192, 192]) ||
                // Canvas implementations may store their transform in float32 precision.
                !equal(call.transform, [facing * scale, 0, 0, scale, 80, 75], 1e-6)) errors.push(label);
            const sockets = zombieAttackSockets(zombie);
            for (let i = 0; i < sockets.length; i++) {
              const source = clip.sockets[i];
              const transformed = new DOMPoint(source.x - 96, source.y - 96).matrixTransform(
                new DOMMatrix([facing * scale, 0, 0, scale, 80, 75]));
              if (!equal([sockets[i].x, sockets[i].y], [transformed.x, transformed.y])) errors.push(`${label}/socket${i}`);
            }
            if (facing === 1) samples.add(canvas.toDataURL());
            if (facing === -1 && frame === clip.event.frame) {
              const column = index % 4, row = Math.floor(index / 4);
              contactCtx.drawImage(canvas, column * 160, row * 160);
              contactCtx.fillStyle = "#7de7ed";
              for (const socket of sockets) {
                contactCtx.beginPath();
                contactCtx.arc(column * 160 + socket.x, row * 160 + socket.y, 2, 0, Math.PI * 2);
                contactCtx.fill();
              }
              contactCtx.fillStyle = "#e3ebef";
              contactCtx.font = "11px monospace";
              contactCtx.textAlign = "center";
              contactCtx.fillText(type, column * 160 + 80, row * 160 + 140);
              contactCtx.fillStyle = "#a4b6c3";
              contactCtx.fillText(`${skin} · ${clip.event.frame}`, column * 160 + 80, row * 160 + 154);
              portraits.push(canvas.toDataURL());
            }
            rendered++;
          }
        }
        if (samples.size < 2) errors.push(`${type}/${skin}/frozen-art`);
        zombie.attackAnimation = null;
        calls.length = 0;
        renderZombie(ctx, zombie);
        if (calls.length !== 1 || !calls[0].src.endsWith(skin === "default" ? "outpost-zombie-motion.webp" : "songkran-zombie-motion.webp")) {
          errors.push(`${type}/${skin}/locomotion`);
        }
        index++;
      }
    }
    return { errors, rendered, unique: new Set(portraits).size, preview: contact.toDataURL("image/png") };
  });
  await testInfo.attach("zombie-attacks-left-facing", {
    body: Buffer.from(result.preview.split(",")[1], "base64"), contentType: "image/png",
  });
  expect(result.errors).toEqual([]);
  expect(result.rendered).toBe(14 * 2 * 2 * 20);
  expect(result.unique).toBe(28);
});

test("both skins survive dropped frames and destroyed wind-up targets in the live browser", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const failures = await page.evaluate(async () => {
    const { Zombie } = await import("/scr/entities/Zombie.js");
    const { ENEMY_BASE } = await import("/scr/data/waveConfig.js");
    const { state } = await import("/scr/core/state.js");
    const { playerData } = await import("/scr/systems/playerData.js");
    const { getZombieAttackClip } = await import("/scr/render/zombieAttacks.js");
    const errors = [];
    const random = Math.random;
    Math.random = () => .99;
    try {
      for (const skin of ["default", "Songkran"]) {
        for (const [type, base] of Object.entries(ENEMY_BASE)) {
          for (const killDuringWindup of [false, true]) {
            state.zombieProjectiles = [];
            const z = new Zombie(base.type, 100, base.baseSpeed, 7, 1, type.startsWith("boss_"), base.attackMode, 0, null, 0, type);
            z.x = z.y = 200;
            const target = { x: 200 - (base.attackMode === "melee" ? 30 : 120), y: 200, hp: 100, maxHp: 100 };
            state.towers = [target];
            playerData.zombieSkin.equipped[type] = skin;
            z.update(.001);
            const clip = getZombieAttackClip(type, skin);
            const label = `${type}/${skin}/${killDuringWindup ? "destroyed" : "live"}`;
            if (target.hp !== 100 || state.zombieProjectiles.length || z.attackAnimation?.frame !== 0) errors.push(`${label}/early-event`);
            if (killDuringWindup) {
              target.destroying = true;
              state.towers.push({ ...target, x: 230, destroying: false });
            }
            z.update(20 / clip.fps + .001);
            if (z.attackAnimation !== null) errors.push(`${label}/unfinished`);
            if (killDuringWindup) {
              if (target.hp !== 100 || state.towers[1].hp !== 100 || state.zombieProjectiles.length) errors.push(`${label}/redirected`);
            } else {
              const expectedShots = base.attackMode === "melee" ? 0 : 1;
              if (state.zombieProjectiles.length !== expectedShots) errors.push(`${label}/event-count`);
              if (base.attackMode === "ranged" && target.hp !== 100) errors.push(`${label}/early-damage`);
              for (const projectile of state.zombieProjectiles) projectile.update(1);
              if (target.hp !== 93) errors.push(`${label}/damage`);
            }
          }
        }
      }
    } finally { Math.random = random; }
    return errors;
  });
  expect(failures).toEqual([]);
});

test("opening a modal freezes the current attack and resuming releases its event once", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const before = await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { Zombie } = await import("/scr/entities/Zombie.js");
    const { Tower } = await import("/scr/entities/Tower.js");
    const tower = new Tower(140, 300, "normal");
    tower.hp = tower.maxHp = 10000;
    tower.cooldown = 100;
    const zombie = new Zombie("ground", 100, 70, 7, 1, false, "lightning", 0, null, 0, "ground_lightning");
    zombie.x = 270;
    zombie.y = 300;
    state.towers = [tower];
    state.zombies = [zombie];
    state.zombieProjectiles = [];
    zombie.update(.001);
    zombie.update(.1);
    state.inBattle = true;
    state.planning = false;
    state.waveOutcome = "active";
    state.modalOpen = true;
    return [zombie.attackAnimation.elapsed, zombie.attackTimer, tower.hp];
  });
  await page.waitForTimeout(650);
  const snapshot = () => page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    return [state.zombies[0].attackAnimation?.elapsed ?? null, state.zombies[0].attackTimer, state.towers[0].hp];
  });
  expect(await snapshot()).toEqual(before);
  await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    state.modalOpen = false;
  });
  await expect.poll(async () => (await snapshot())[2], { timeout: 3000 }).toBeLessThan(before[2]);
  await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    state.modalOpen = true;
  });
  const after = await snapshot();
  expect(after[2]).toBeGreaterThanOrEqual(before[2] - 7 * 1.7);
  await page.waitForTimeout(100);
  expect(await snapshot()).toEqual(after);
});

test("failed attack art retains locomotion and still honors the release event", async ({ page }) => {
  await page.route("**/zombie-attacks/default/*.png", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const result = await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { Zombie } = await import("/scr/entities/Zombie.js");
    const { loadZombieSprites } = await import("/scr/render/outpostSprites.js");
    const { loadZombieAttackSprites, getZombieAttackClip } = await import("/scr/render/zombieAttacks.js");
    const { renderZombie } = await import("/scr/render/zombieSkins/index.js");
    await Promise.all([loadZombieSprites("default"), loadZombieAttackSprites("default")]);
    const z = new Zombie("ground", 100, 60, 7, 1, false, "ranged", 0, null, 0, "ground_ranged");
    z.x = z.y = 80;
    const target = { x: 200, y: 80, hp: 100, maxHp: 100 };
    state.towers = [target];
    state.zombieProjectiles = [];
    z.update(.001);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 160;
    const ctx = canvas.getContext("2d");
    const calls = [];
    const draw = ctx.drawImage.bind(ctx);
    ctx.drawImage = (image, ...args) => { calls.push(image.src); draw(image, ...args); };
    renderZombie(ctx, z);
    const before = [target.hp, state.zombieProjectiles.length];
    const clip = getZombieAttackClip("ground_ranged", "default");
    z.update(clip.event.frame / clip.fps + .001);
    return { calls, before, after: [target.hp, state.zombieProjectiles.length] };
  });
  expect(result.calls).toHaveLength(1);
  expect(result.calls[0]).toMatch(/outpost-zombie-motion\.webp$/);
  expect(result.before).toEqual([100, 0]);
  expect(result.after).toEqual([100, 1]);
});

test("each boss skin draws a distinct windup, open jaw and recovery inside its warning circle", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const poses = await page.evaluate(async () => {
    const { Zombie } = await import("/scr/entities/Zombie.js");
    const { state } = await import("/scr/core/state.js");
    const { playerData } = await import("/scr/systems/playerData.js");
    const { loadZombieSprites } = await import("/scr/render/outpostSprites.js");
    const { BOSS_ROAR, ROAR_END } = await import("/scr/data/zombieCombat.js");
    const { ROAR_TILE } = await import("/scr/render/bossRoar.js");
    await Promise.all(["default", "Songkran"].map(loadZombieSprites));
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 320;
    const ctx = canvas.getContext("2d");
    const rows = [];
    const draw = ctx.drawImage.bind(ctx);
    let frame;
    ctx.drawImage = (image, ...args) => {
      if (image.src.endsWith("/boss-roar.webp")) frame = [args[0] / ROAR_TILE, args[1] / ROAR_TILE];
      draw(image, ...args);
    };
    for (const movement of ["ground", "air"]) {
      for (const skin of ["default", "Songkran"]) {
        const type = "boss_" + movement;
        playerData.zombieSkin.equipped[type] = skin;
        const z = new Zombie(movement, 200, 60, 10, 0, true);
        z.x = z.y = 160;
        z.roarCooldown = 0;
        state.towers = [{ x: 185, y: 160, hp: 100, respawnProgress: 1 }];
        z.update(1 / 60);
        // Cosmetics selected after the inhale apply to the next cast.
        playerData.zombieSkin.equipped[type] = skin === "default" ? "Songkran" : "default";
        const sequence = [], silhouettes = new Set();
        const beats = [], water = [];
        function paint(at) {
          z.update(at - z.roar.elapsed);
          frame = null;
          ctx.clearRect(0, 0, 320, 320);
          z.draw(ctx);
        }
        function capturePose(at) {
          paint(at);
          sequence.push(frame);
          // Crop to the head and shoulders. The warning ring alone cannot satisfy this check.
          silhouettes.add(ctx.getImageData(143, 125, 34, 42).data.toString());
        }
        capturePose(.51);
        capturePose(BOSS_ROAR.windup + .02);
        for (let i = 0; i < BOSS_ROAR.pulses; i++) {
          paint(BOSS_ROAR.windup + (i + .45) * BOSS_ROAR.interval);
          beats.push(state.towers[0].hp);
          // The wave crosses this band on every hit, away from the sprite and the perimeter.
          const pixels = ctx.getImageData(40, 140, 65, 40).data;
          let foam = 0;
          for (let p = 0; p < pixels.length; p += 4) {
            if (pixels[p + 3] > 100 && pixels[p + 1] > pixels[p] + 40 && pixels[p + 2] > pixels[p] + 50) foam++;
          }
          water.push(foam);
        }
        capturePose(ROAR_END - .17);
        rows.push({ sequence, distinct: silhouettes.size, beats, water });
      }
    }
    return rows;
  });
  poses.forEach(({ sequence, distinct, beats, water }, row) => {
    expect(sequence).toEqual([[4, row], [6, row], [17, row]]);
    expect(distinct).toBe(3);
    expect(beats).toEqual([94.5, 89, 83.5, 78]);
    for (const pixels of water) {
      if (row % 2) expect(pixels).toBeGreaterThan(75);
      else expect(pixels).toBe(0);
    }
  });
});
