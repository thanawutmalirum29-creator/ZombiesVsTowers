import { test, expect } from "@playwright/test";
import { selectFirstSlot, selectSlot } from "./slotPicker.js";

// Observe real elapsed frames with normal motion enabled. This is a
// stability assertion, not a sleep used to wait for game readiness.
async function expectStillZombiePortraits(locator) {
  const sample = await locator.evaluateAll(async canvases => {
    const before = canvases.map(canvas => canvas.toDataURL());
    const blank = canvases.filter(canvas => {
      const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      return !pixels.some((value, i) => i % 4 === 3 && value > 128);
    }).length;
    const changed = new Set();
    for (let i = 0; i < 3; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      canvases.forEach((canvas, index) => {
        if (canvas.toDataURL() !== before[index]) changed.add(index);
      });
    }
    return { count: canvases.length, blank, changed: [...changed] };
  });
  expect(sample.count).toBeGreaterThan(0);
  expect(sample.blank).toBe(0);
  expect(sample.changed).toEqual([]);
}

test("both skins draw distinct art for every tower, evolution and enemy in the field and previews", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const result = await page.evaluate(async () => {
    const { TOWER_TYPES } = await import("/scr/data/towerTypes.js");
    const { ENEMY_BASE } = await import("/scr/data/waveConfig.js");
    const { generateWave } = await import("/scr/systems/waveGenerator.js");
    const { loadTowerSprites, loadZombieSprites, drawOutpostTower, drawOutpostZombie } = await import("/scr/render/outpostSprites.js");
    const { playerData } = await import("/scr/systems/playerData.js");
    const { TOWER_DRAW_REGISTRY } = await import("/scr/render/towerSkins/index.js");
    const { renderWavePreview } = await import("/scr/ui/wavePreviewUI.js");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 52;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const missing = [];
    function sample(type, draw) {
      ctx.clearRect(0, 0, 52, 52);
      ctx.save();
      const drawn = draw();
      ctx.restore();
      const pixels = ctx.getImageData(0, 0, 52, 52).data;
      if (!drawn || !pixels.some((byte, i) => i % 4 === 3 && byte > 128)) missing.push(type);
      return canvas.toDataURL();
    }
    const waves = [generateWave(100), generateWave(110)];
    const groups = new Map(waves.flatMap(wave => wave.enemies).map(group => [group.key, group]));
    const towers = [], enemies = [];
    for (const skin of ["default", "Songkran"]) {
      await Promise.all([loadTowerSprites(skin), loadZombieSprites(skin)]);
      for (const type of Object.keys(TOWER_TYPES)) {
        const tower = { type, fireAnim: 0 };
        const towerSample = draw => sample(type, () => {
          ctx.translate(23, 26);
          ctx.scale(.8, .8);
          return draw();
        });
        const expected = towerSample(() => drawOutpostTower(ctx, tower, skin));
        playerData.skins.equipped[type] = skin;
        const actual = towerSample(() => { TOWER_DRAW_REGISTRY[type](ctx, tower); return true; });
        if (actual !== expected) missing.push(`${type}/${skin}`);
        towers.push(expected);
      }
      for (const group of groups.values()) {
        playerData.zombieSkin.equipped[group.key] = skin;
        const expected = sample(group.key, () => drawOutpostZombie(ctx, {
          preview: true, subtype: group.key, moveType: group.type, attackMode: group.attackMode,
          aimAngle: Math.PI, animTime: 0,
        }, group.key, skin));
        renderWavePreview([group]);
        const actual = document.querySelector("#wavePreviewList canvas").toDataURL();
        if (actual !== expected) missing.push(`${group.key}/${skin}`);
        enemies.push(expected);
      }
    }
    return { missing, towerCount: Object.keys(TOWER_TYPES).length, uniqueTowers: new Set(towers).size,
      enemyCount: Object.keys(ENEMY_BASE).length, uniqueEnemies: new Set(enemies).size };
  });
  expect(result.missing).toEqual([]);
  expect(result.uniqueTowers).toBe(2 * result.towerCount);
  expect(result.uniqueEnemies).toBe(2 * result.enemyCount);
});

test("a new player can preview and equip skins from a placed starter tower", async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.locator("#deployBtn").click();
  await selectFirstSlot(page);
  await expect(page.locator("#towerList canvas").first()).toBeVisible();
  await page.locator("#towerList button").first().click();
  await selectFirstSlot(page);
  await expect(page.locator("#popupUpgradeBtn .i-coin")).toBeVisible();
  await expect(page.locator(".upgrade-price")).toHaveText(/ค่าอัป\s*\d+\s*เหรียญ/);
  const walletGold = await page.locator("#money").evaluate(b => getComputedStyle(b).color);
  await expect(page.locator(".upgrade-price .currency-value")).toHaveCSS("color", walletGold);
  const commands = page.locator(".tower-inspect-footer button");
  await expect(commands).toHaveCount(3);
  const row = await commands.evaluateAll(buttons => buttons.map(b => [b.offsetTop, b.offsetHeight, b.offsetWidth]));
  expect(row.every(([top, height, width]) => top === row[0][0] && height === row[0][1] && Math.abs(width - row[0][2]) <= 1)).toBe(true);
  for (const button of await commands.all()) {
    await expect(button).toBeInViewport({ ratio: .99 });
    const image = button.locator(":scope > .ico");
    await expect(image).toHaveCSS("background-image", /field-icons\.png/);
    expect((await image.boundingBox()).width).toBeGreaterThanOrEqual(24);
  }
  await page.locator("#popupSkinBtn").click();
  const preview = page.locator(".tower-skin-preview");
  await expect(preview.first()).toBeVisible();
  const images = await preview.evaluateAll(canvases => canvases.map(canvas => canvas.toDataURL()));
  expect(images.length).toBeGreaterThan(1);
  expect(images[0]).not.toBe(images[1]);
  await page.locator('.tower-skin-btn[data-skin="obsidian"]').click();
  await expect(page.locator("#inspectSprite")).toBeVisible();
  await page.locator("#popupSkinBtn").click();
  await expect(page.locator('.tower-skin-btn[data-skin="obsidian"]')).toBeDisabled();
  await expect(page.locator('.tower-skin-btn[data-skin="default"]')).toBeEnabled();
});

test("the starter tower is still visible when the art download fails", async ({ page }) => {
  await page.route("**/outpost-towers.webp", route => route.abort());
  await page.goto("/");
  await page.locator("#deployBtn").click();
  await selectFirstSlot(page);
  const fallback = page.locator("#towerList canvas").first();
  await expect(fallback).toBeVisible();
  const ink = await fallback.evaluate(canvas => {
    const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    return pixels.some((byte, i) => i % 4 === 3 && byte > 128);
  });
  expect(ink).toBe(true);
});


test("late art updates a reduced-motion card while the game remains playable", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route("**/outpost-towers.webp", async route => {
    await pending;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.locator("#deployBtn").click();
  await selectFirstSlot(page);
  const card = page.locator("#towerList canvas").first();
  const image = () => card.evaluate(canvas => canvas.toDataURL());
  const beforeDownload = await image();
  release();
  await expect.poll(image).not.toBe(beforeDownload);
});


test("wave portraits remain still and quantities sit below the artwork at every field size", async ({ page }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    if (localStorage.getItem("tvz_local_player")) return;
    localStorage.setItem("tvz_mechanic_tip_air", "1");
    localStorage.setItem("tvz_mechanic_tip_armor", "1");
    localStorage.setItem("tvz_local_player", JSON.stringify({
      balance_version: 3, gacha_rules_version: 1, wave: 18, best_wave: 18,
      placed_towers: [{ slotIndex: 0, type: "normal", level: 1 }],
    }));
  });
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await page.evaluate(async () => {
    const { loadZombieSprites } = await import("/scr/render/outpostSprites.js");
    await loadZombieSprites("default");
  });
  await page.locator("#deployBtn").click();
  const cards = page.locator("#wavePreviewList .wave-preview-item");
  await expect(cards).toHaveCount(4);
  for (const [width, height] of [[1180, 682], [820, 1024], [390, 844], [320, 568], [280, 320], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => cards.evaluateAll(items => items.flatMap(card => {
      const icon = card.querySelector(".wave-preview-icon");
      const count = card.querySelector(".wave-preview-count");
      const art = icon.getBoundingClientRect();
      const qty = count.getBoundingClientRect();
      const frame = card.getBoundingClientRect();
      const centered = Math.abs((qty.left + qty.right) - (art.left + art.right)) <= 2;
      return icon.contains(count) || !centered || qty.top < art.bottom - .5 ||
        qty.bottom > frame.bottom + 1 || qty.left < frame.left - 1 || qty.right > frame.right + 1
        ? [card.dataset.enemy] : [];
    })), `quantity below sprite at ${width}×${height}`).toEqual([]);
    await expect(page.locator("#game")).toBeInViewport({ ratio: .99 });
    expect(await page.evaluate(() => [document.scrollingElement.scrollWidth, document.scrollingElement.scrollHeight])).toEqual([width, height]);
  }
  await page.setViewportSize({ width: 1180, height: 682 });
  await expectStillZombiePortraits(cards.locator("canvas"));
  const walker = cards.filter({ has: page.locator(".wave-preview-count", { hasText: /^×4$/ }) });
  await expect(walker).toHaveCount(1);
  await walker.click();
  const details = page.locator("#waveEnemyDetails");
  await expect(details).toBeVisible();
  await expect(details.locator("[data-enemy-stat=count]")).toHaveText("4 ตัว");
  await expectStillZombiePortraits(details.locator("canvas"));
  await details.locator(".menu-close").click();
});

test("the wardrobe lists every field portrait and equips a single zombie variant", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await page.locator(".base-footer [data-action=profile]").click();
  await page.locator("#openZombieSkinBtn").click();
  await expect(page.locator("#zombieSkinPage .zombie-subtitle")).toHaveCount(0);
  await expect(page.locator("#zombieSkinPage")).not.toContainText("ซอมบี้ในสนาม 14 ชนิด");
  const roster = await page.evaluate(async () => {
    const { ENEMY_BASE } = await import("/scr/data/waveConfig.js");
    const { loadZombieSprites } = await import("/scr/render/outpostSprites.js");
    await Promise.all([loadZombieSprites("default"), loadZombieSprites("Songkran")]);
    const tabs = [...document.querySelectorAll("#zombieTabs button")];
    return { types: tabs.map(tab => tab.dataset.type), roster: Object.keys(ENEMY_BASE),
      pictures: new Set(tabs.map(tab => tab.querySelector("canvas").toDataURL())).size };
  });
  expect(roster.types).toEqual(roster.roster);
  expect(roster.pictures).toBe(roster.roster.length);
  await expectStillZombiePortraits(page.locator("#zombieTabs canvas, #zombieGrid canvas"));
  await expect(page.locator("#zombieTabs .enemy-traits > i")).toHaveCount(2 * roster.roster.length);
  const styles = await page.locator("#zombieTabs .enemy-traits").evaluateAll(pairs => pairs.map(pair => {
    const [movement, attack] = pair.children;
    return [getComputedStyle(movement).backgroundPositionX, getComputedStyle(attack).backgroundColor];
  }));
  expect(new Set(styles.map(([movement]) => movement)).size).toBe(6);
  expect(new Set(styles.map(([, attack]) => attack)).size).toBe(3);
  await expect(page.locator("#zombieTabs [data-type=armored_ground]")).toHaveAccessibleName(/เดินช้า · ประชิด ดาเมจแรง/);
  await expect(page.locator("#zombieTabs [data-type=air_gunship]")).toHaveAccessibleName(/บินช้า · ระยะไกล ดาเมจปานกลาง/);
  await page.locator(".trait-guide summary").click();
  await expect(page.locator(".trait-guide")).toContainText("ระยะไกล");
  await page.locator(".trait-guide summary").click();
  await page.locator("#zombieTabs [data-type=air_swarm]").click();
  const portrait = page.locator("#zombieTabs [data-type=air_swarm] canvas");
  const initial = await portrait.evaluate(canvas => canvas.toDataURL());
  await expect(page.locator("#zombieTypeName .i-air")).toBeVisible();
  await expect(page.locator("#zombieTypeName .enemy-traits")).toHaveAccessibleName("บินเร็ว · ประชิด ดาเมจเบา");
  await expect(page.locator("#zombieTypeName .i-damage")).toBeVisible();
  await page.locator('.zombie-equip-btn[data-name="Songkran"]').click();
  await expect(page.locator('.zombie-card.equipped')).toHaveAttribute("data-name", "Songkran");
  await expect.poll(() => portrait.evaluate(canvas => canvas.toDataURL())).not.toBe(initial);
  await page.locator("#zombieTabs [data-type=air_melee]").click();
  await expect(page.locator('.zombie-card.equipped')).toHaveAttribute("data-name", "default");
  await page.locator("#zombieTabs [data-type=siege_ground]").click();
  await expect(page.locator("#zombieTypeName .i-ground")).toBeVisible();
  await expect(page.locator("#zombieTypeName .i-ranged")).toBeVisible();
});

test("kill rewards use the coin wallet art, and target choices have distinct symbols", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("tvz_local_player", JSON.stringify({
    diamonds: 100, placed_towers: [{ slotIndex: 0, type: "diamond_cannon", level: 1 }],
  })));
  await page.reload();
  const colors = await page.locator(".topbar .wallet b").evaluateAll(values => values.map(el => getComputedStyle(el).color));
  expect(new Set(colors).size).toBe(2);
  await page.locator("#deployBtn").click();
  await selectFirstSlot(page);
  await expect(page.locator("#popupUpgradeBtn .i-coin")).toBeVisible();
  await expect(page.locator(".upgrade-price .currency-value")).toHaveCSS("color", colors[0]);
  await expect(page.locator(".tower-readings dt .ico")).toHaveCount(4);
  const choices = page.locator(".tower-modes button");
  const symbols = await choices.evaluateAll(buttons => buttons.map(b => b.querySelector("i")?.className));
  expect(new Set(symbols).size).toBe(7);
  const art = await page.locator(".tower-modes .ico, .tower-readings dt .ico").evaluateAll(icons =>
    icons.map(icon => [getComputedStyle(icon).backgroundImage, getComputedStyle(icon).backgroundPositionX, icon.offsetWidth]));
  expect(art.every(([image, , width]) => image.includes("field-icons.png") && width >= 24), JSON.stringify(art)).toBe(true);
  expect(new Set(art.map(([, frame]) => frame)).size).toBe(11);
  await page.locator('[data-priority="ground"]').click();
  await page.locator('[data-mode="maxHpHigh"]').click();
  await expect(page.locator('[data-priority="ground"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-mode="maxHpHigh"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator("#popupCloseBtn").click();
  // Freeze only the automatic simulation, before starting the real wave.
  // A click starts an async API request; do not manually tick before it commits.
  await page.evaluate(() => Object.defineProperty(document, "hidden", { configurable: true, get: () => true }));
  await page.locator("#startWaveBtn").click();
  await expect.poll(() => page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    return !state.waveStarting && state.waveOutcome === "active" && state.spawnQueue.length > 0;
  }), { message: "The server has accepted the wave and supplied its spawn schedule" }).toBe(true);
  // Read the credited kill and its pickup before a second kill changes the wallet.
  const drop = await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { advanceSpawns } = await import("/scr/systems/waveController.js");
    const { resolveZombieDeaths } = await import("/scr/systems/zombieRuntime.js");
    advanceSpawns(2);
    const enemy = state.zombies[0];
    enemy.hp = 0;
    const before = [state.money, state.diamonds];
    const random = Math.random;
    try { Math.random = () => .96; resolveZombieDeaths(); }
    finally { Math.random = random; }
    await (await import("/scr/systems/api.js")).api.getState();
    const popup = document.querySelector(".field-pickup-values");
    const appearance = i => [getComputedStyle(i).backgroundImage, getComputedStyle(i).backgroundPositionX];
    return {
      credited: [state.money - before[0], state.diamonds - before[1]],
      amounts: [...popup.querySelectorAll(".currency-value")].map(v => Number(v.textContent.replaceAll(",", ""))),
      colors: [...popup.querySelectorAll(".currency-value")].map(v => getComputedStyle(v).color),
      sprites: [...popup.querySelectorAll(".ico")].map(appearance),
      sizes: [...popup.querySelectorAll(".ico")].map(i => i.getBoundingClientRect().width),
      background: getComputedStyle(popup).backgroundColor,
      wallet: [...document.querySelectorAll(".topbar .wallet .ico")].map(appearance),
      aligned: ["left", "top", "width", "height"].every(key => Math.abs(
        document.querySelector("#fieldLoot").getBoundingClientRect()[key] - document.querySelector("#game").getBoundingClientRect()[key]) < 1),
    };
  });
  expect(drop.credited[0]).toBeGreaterThan(0);
  expect(drop.credited[1]).toBe(0);
  expect(drop.amounts).toEqual([drop.credited[0]]);
  expect(drop.colors).toEqual([colors[0]]);
  expect(drop.sprites).toEqual([drop.wallet[0]]);
  expect(drop.sizes).toEqual([12]);
  expect(drop.background).toBe("rgba(0, 0, 0, 0)");
  expect(drop.aligned).toBe(true);
});

test("unaffordable upgrades and rewards retain the currency colours shown in the wallet", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("tvz_local_player", JSON.stringify({
    money: 0, diamonds: 0, placed_towers: [
      { slotIndex: 0, type: "normal", level: 1 }, { slotIndex: 1, type: "diamond_cannon", level: 1 },
      { slotIndex: 2, type: "normal", level: 50 },
    ],
  })));
  await page.reload();
  const colours = await page.locator(".topbar .wallet b").evaluateAll(values => values.map(el => getComputedStyle(el).color));
  async function verifyAmounts(root, type, expected) {
    const values = root.locator(`.currency-amount.${type} .currency-value`);
    await expect(values.first()).toBeVisible();
    expect(await values.evaluateAll(nodes => [...new Set(nodes.map(n => getComputedStyle(n).color))])).toEqual([expected]);
  }
  await page.locator("#deployBtn").click();
  for (const slot of [0, 1]) {
    await selectSlot(page, slot);
    await expect(page.locator("#popupUpgradeBtn")).toBeDisabled();
    for (const section of [".upgrade-price", "#popupUpgradeBtn", "#popupShortfall"]) {
      await verifyAmounts(page.locator(section), "credit", colours[0]);
    }
    await page.locator("#popupCloseBtn").click();
  }
  await selectSlot(page, 2);
  await expect(page.locator("#popupUpgradeBtn")).toHaveText("เลเวลสูงสุด");
  await expect(page.locator("#popupUpgradeBtn .currency-amount")).toHaveCount(0);
  await page.locator("#popupCloseBtn").click();
  await page.locator("#battleView [data-action=base]").click();
  await page.locator("#workshopBtn").click();
  await verifyAmounts(page.locator(".forge-wallet"), "crystals", colours[1]);
  await page.locator("#closeWorkshop").click();
  await page.locator("#baseView [data-action=daily]").click();
  for (const [index, type] of ["credit", "crystals"].entries()) {
    await verifyAmounts(page.locator("#dailyRewardGrid"), type, colours[index]);
  }
});

test("each zombie and skin covers a complete cycle of distinct sprite cels", async ({ page }) => {
  await page.goto("/");
  const failures = await page.evaluate(async () => {
    const { ENEMY_BASE } = await import("/scr/data/waveConfig.js");
    const { loadZombieSprites, drawOutpostZombie } = await import("/scr/render/outpostSprites.js");
    const { POSES } = await import("/scr/render/zombieMotion.js");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const ctx = canvas.getContext("2d");
    const drawImage = ctx.drawImage.bind(ctx);
    const problems = [];
    let crops;
    ctx.drawImage = (image, sx, sy, ...args) => {
      crops.add([sx, sy].join(","));
      drawImage(image, sx, sy, ...args);
    };
    for (const skin of ["default", "Songkran"]) {
      await loadZombieSprites(skin);
      for (const [subtype, enemy] of Object.entries(ENEMY_BASE)) {
        crops = new Set();
        const pictures = new Set();
        const z = { preview: true, subtype, moveType: enemy.type, attackMode: enemy.attackMode };
        for (let frame = 0; frame < POSES; frame++) {
          z.animTime = (frame + .5) / POSES * Math.PI * 2;
          ctx.clearRect(0, 0, 96, 96);
          drawOutpostZombie(ctx, z, subtype, skin);
          pictures.add(canvas.toDataURL());
        }
        if (POSES < 15 || crops.size !== POSES || pictures.size !== POSES) problems.push(skin + "/" + subtype);
      }
    }
    return problems;
  });
  expect(failures).toEqual([]);
});

test("shots use the active painted barrel at any heading and keep the equipped colours", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const result = await page.evaluate(async () => {
    const { Tower } = await import("/scr/entities/Tower.js");
    const { state } = await import("/scr/core/state.js");
    const { playerData } = await import("/scr/systems/playerData.js");
    const { loadTowerSprites } = await import("/scr/render/outpostSprites.js");
    const { towerShotPaint } = await import("/scr/data/towerWeapons.js");
    await Promise.all([loadTowerSprites("default"), loadTowerSprites("Songkran")]);
    // Local world coordinates measured at full recoil from the actual heads.
    const samples = [
      ["rapid", "default", 25, [-4.5, 5]], ["rapid", "Songkran", 24, [-4, 5]],
      ["flak", "default", 22.5, [-7, -2, 3, 8.5]],
      ["sharpshooter2_evo1", "Songkran", 25, [0]],
      ["lightning_evo1", "default", 25, [-9, -2, 5.5]],
      ["normal", "obsidian", 12, [0]],
    ];
    const problems = [];
    for (const [type, skin, x, heights] of samples) {
      playerData.skins.equipped[type] = skin;
      const tower = new Tower(84, 110, type);
      const paint = towerShotPaint(type, skin);
      for (const [index, y] of heights.entries()) {
        const angle = (index + 1) * 1.65;
        const target = { type: "air", moveType: tower.targetType === "ground" ? "ground" : "air",
          x: tower.x + Math.cos(angle) * 95, y: tower.y + Math.sin(angle) * 95, hp: 5000, maxHp: 5000 };
        state.zombies = [target];
        state.bullets = [];
        tower.cooldown = 0;
        tower.update(1 / 60);
        const shot = state.bullets[0];
        const strike = shot.strikes?.[0];
        const dx = (strike?.x1 ?? shot.x) - tower.x, dy = (strike?.y1 ?? shot.y) - tower.y;
        const c = Math.cos(tower.angle), s = Math.sin(tower.angle);
        if (Math.abs(c * dx + s * dy - x) > .001 || Math.abs(-s * dx + c * dy - y) > .001 ||
            Math.abs((target.y - tower.y - dy) * c - (target.x - tower.x - dx) * s) > .001 ||
            shot.color !== paint.color || (strike && target.electricColor !== paint.color)) {
          problems.push([type, skin, index]);
        }
      }
    }
    return problems;
  });
  expect(result).toEqual([]);
});

test("tower damage, collapse, wreck and repair follow the actual field state and equipped head", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const problems = await page.evaluate(async () => {
    const { Tower, destroyTower } = await import("/scr/entities/Tower.js");
    const { state } = await import("/scr/core/state.js");
    const { playerData } = await import("/scr/systems/playerData.js");
    const { loadTowerSprites } = await import("/scr/render/outpostSprites.js");
    const { CONDITION_TILE, CONDITION_COLUMNS, towerConditionFrame, towerConditionSheet } = await import("/scr/render/towerCondition.js");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 104;
    const ctx = canvas.getContext("2d");
    const draw = ctx.drawImage.bind(ctx);
    const problems = [];
    for (const [type, skin] of [["pulse_relay","default"], ["barrier_relay","Songkran"],
      ["sharpshooter2_evo1","Songkran"], ["normal","obsidian"]]) {
      playerData.skins.equipped[type] = skin;
      const sheet = towerConditionSheet(type, skin);
      await Promise.all([loadTowerSprites(skin), sheet.ready]);
      if (!sheet.image) { problems.push(type + "/missing"); continue; }
      const tower = new Tower(52, 48, type);
      tower.angle = .83;
      let cell = -1, previous, seen = new Set();
      ctx.drawImage = (image, ...args) => {
        if (image === sheet.image) cell = args[1] / CONDITION_TILE * CONDITION_COLUMNS + args[0] / CONDITION_TILE;
        draw(image, ...args);
      };
      function check() {
        const frame = towerConditionFrame(tower, state.waveElapsed);
        if (frame === previous) return;
        previous = frame;
        ctx.clearRect(0, 0, 104, 104); cell = -1;
        tower.draw(ctx);
        if (cell !== frame) problems.push([type,skin,frame,cell]);
        if (cell >= 0) seen.add(cell);
      }
      check();
      tower.hp = tower.maxHp * .3;
      for (let i = 0; i < 60; i++) { state.waveElapsed = i / 60; check(); }
      destroyTower(tower);
      for (let i = 0; i < 680; i++) {
        check(); tower.update(1 / 60); state.waveElapsed += 1 / 60;
      }
      check();
      if (seen.size !== 40 || tower.dead || tower.hp !== tower.maxHp || cell !== -1) {
        problems.push([type,skin,seen.size,tower.hp]);
      }
    }
    return problems;
  });
  expect(problems).toEqual([]);
});

test("the last tower visibly collapses while the defeated wave stays frozen", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await page.locator("#deployBtn").click();
  await page.evaluate(async () => {
    const { api } = await import("/scr/systems/api.js");
    const { applyFullGameData } = await import("/scr/systems/saveSystem.js");
    const { state } = await import("/scr/core/state.js");
    const { spawnWave } = await import("/scr/systems/waveController.js");
    const { towerConditionSheet, CONDITION_TILE, CONDITION_COLUMNS } = await import("/scr/render/towerCondition.js");
    const { loadTowerSprites } = await import("/scr/render/outpostSprites.js");
    applyFullGameData((await api.placeTower("normal", 0)).state);
    const sheet = towerConditionSheet("normal", "default");
    await Promise.all([sheet.ready, loadTowerSprites("default")]);
    await spawnWave();
    const tower = state.towers[0], ctx = document.querySelector("#game").getContext("2d");
    const draw = ctx.drawImage.bind(ctx);
    const report = window.finalTowerArt = { frames: [], ages: [], hits: [] };
    ctx.drawImage = (image, ...args) => {
      if (image === sheet.image && state.isGameOver) {
        report.frames.push(args[1] / CONDITION_TILE * CONDITION_COLUMNS + args[0] / CONDITION_TILE);
        report.ages.push(state.waveElapsed); report.hits.push(tower.hp);
      }
      draw(image, ...args);
    };
    tower.hp = 0;
  });
  await expect.poll(() => page.evaluate(async () => (await import("/scr/core/state.js")).state.lastWaveDefeat?.reason)).toBe("all_down");
  const report = await page.evaluate(() => window.finalTowerArt);
  expect(report.frames.some(frame => frame >= 9 && frame <= 15)).toBe(true);
  expect(new Set(report.ages).size).toBe(1);
  expect(report.hits.every(hp => hp === 0)).toBe(true);
});

test("the elemental towers use painted heads, blueprint cards and all forty condition cels in both skins", async ({ page }) => {
  await page.goto("/");
  const issues = await page.evaluate(async () => {
    const { SPECIAL_TYPES } = await import("/scr/data/specialTowers.js");
    const { blueprintArt } = await import("/scr/data/blueprints.js");
    const { loadAtlas, loadTowerSprites } = await import("/scr/render/outpostSprites.js");
    const { towerConditionSheet } = await import("/scr/render/towerCondition.js");
    const { drawTowerUnit } = await import("/scr/render/towerSkins/index.js");
    const { SURVIVAL_RULES } = await import("/scr/systems/survival.js");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 144;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const issues = [];
    let used = [];
    const draw = ctx.drawImage.bind(ctx);
    ctx.drawImage = (image, ...args) => { used.push(image.src); draw(image, ...args); };
    for (const type of SPECIAL_TYPES) {
      const blueprint = new Image();
      blueprint.src = blueprintArt(type); await blueprint.decode();
      if (blueprint.width !== 160 || blueprint.height !== 160) issues.push(type + " blueprint");
      for (const skin of ["default", "Songkran"]) {
        const id = skin + "/" + type;
        const [head] = await Promise.all([loadAtlas("special-towers/" + id + ".webp"), loadTowerSprites(skin)]);
        const sheet = towerConditionSheet(type, skin); await sheet.ready;
        if (head?.width !== 128 || head.height !== 128 || sheet.image?.width !== 8 * 144 || sheet.image.height !== 5 * 144) {
          issues.push(id + " dimensions"); continue;
        }
        ctx.clearRect(0, 0, 144, 144); ctx.drawImage(head, 8, 8);
        if (ctx.getImageData(8, 8, 1, 1).data[3] || ctx.getImageData(72, 72, 1, 1).data[3] < 180) issues.push(id + " pivot");
        let distinct = new Set();
        for (let n = 0; n < 40; n++) {
          if ([8, 16, 24].includes(n)) { if (distinct.size !== 8) issues.push(id + " repeated frames"); distinct = new Set(); }
          ctx.clearRect(0, 0, 144, 144);
          ctx.drawImage(sheet.image, n % 8 * 144, Math.floor(n / 8) * 144, 144, 144, 0, 0, 144, 144);
          const pixels = ctx.getImageData(0, 0, 144, 144).data;
          if (!pixels.some((v, i) => i % 4 === 3 && v > 180)) issues.push(id + " blank " + n);
          distinct.add(canvas.toDataURL());
        }
        if (distinct.size !== 16) issues.push(id + " rebuild");
        const base = { type, hp: 8, maxHp: 10, respawnProgress: 1 };
        for (const phase of [{hp: 2}, {destroying: true, destroyAnim: SURVIVAL_RULES.destructionSeconds * .5}, {dead:true,respawnProgress:.04}, {dead:true,respawnProgress:.6}]) {
          used = [];
          ctx.save(); ctx.translate(72,72); drawTowerUnit(ctx, {...base,...phase}, 0, skin, .4); ctx.restore();
          if (!used.some(url => url.endsWith("/tower-condition/" + id + ".webp"))) issues.push(id + " skipped condition");
        }
      }
    }
    return issues;
  });
  expect(issues).toEqual([]);
});

test("elemental casts use the caster's art while all fourteen targets keep the same status badges", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const issues = await page.evaluate(async () => {
    const { Zombie } = await import("/scr/entities/Zombie.js");
    const { playerData } = await import("/scr/systems/playerData.js");
    const { castSpecialTower, advanceFireWalls, fireWallPositions } = await import("/scr/systems/specialTowers.js");
    const { advanceStatus } = await import("/scr/systems/statusEffects.js");
    const { state } = await import("/scr/core/state.js");
    const { canvasRef } = await import("/scr/core/canvasRef.js");
    const { loadZombieSprites } = await import("/scr/render/outpostSprites.js");
    const { loadElementalSprites } = await import("/scr/render/elementalSprites.js");
    const { drawFireWalls } = await import("/scr/render/elementalEffects.js");
    const { drawVFX } = await import("/scr/systems/vfxSystem.js");
    const { ENEMY_BASE } = await import("/scr/data/waveConfig.js");
    const { ELEMENTAL_ROWS } = await import("/scr/data/elementalArt.js");
    const canvas = document.createElement("canvas");
    canvas.width = 400; canvas.height = canvasRef.canvas.height;
    const ctx = canvas.getContext("2d"), draw = ctx.drawImage.bind(ctx);
    const marks = document.createElement("canvas"); marks.width=64; marks.height=16;
    const badgeCtx = marks.getContext("2d");
    const issues = [], glyphs = new Set();
    await Promise.all(["default","Songkran"].flatMap(skin => [loadZombieSprites(skin),loadElementalSprites(skin)]));
    let events, badges;
    ctx.drawImage = (image, ...args) => {
      if (image.src.includes("/elemental-effects/")) events.push({skin:image.src.split("/").pop().split(".")[0],
        kind:ELEMENTAL_ROWS[args[1]/128], x:args[4]+args[6]/2, y:args[5]+args[7]/2});
      if (image.src.includes("/status-marks/")) {
        badgeCtx.drawImage(image, badges.length * 15, 0, 12, 12);
        badges.push(image.src.split("/").pop());
      }
      draw(image, ...args);
    };
    const y = canvas.height / 2;
    for (const skin of ["default","Songkran"]) {
      const seen = new Set();
      const toggled = skin === "default" ? "Songkran" : "default";
      const equip = choice => {
        for (const type of ["glacial_core","chrono_rift","inferno_wall"]) playerData.skins.equipped[type]=choice;
      };
      for (const [type, base] of Object.entries(ENEMY_BASE)) for (const targetSkin of ["default","Songkran"]) {
        playerData.zombieSkin.equipped[type]=targetSkin; equip(skin);
        const z = new Zombie(base.type, 1000, 80, 12, 0, !!base.isBoss, base.attackMode, 0, null, 0, type);
        Object.assign(z,{x:190,y,spawnX:120,spawnY:-40});
        z.applyPulseSlow(.65,1.2,.4,skin);
        const field={zombies:[z],fireWalls:[]};
        const tower={x:190,y:y+10,range:140,level:1,damage:20,color:"#abcdff"};
        state.effects.rings=[];
        for(const type of ["inferno_wall","glacial_core","chrono_rift"]) {
          castSpecialTower({...tower,type},field);
          if(type==="inferno_wall") advanceFireWalls(.02,fireWallPositions(field),field,()=>{});
        }
        equip(toggled); events=[]; badges=[];
        badgeCtx.clearRect(0,0,64,16); ctx.clearRect(0,0,canvas.width,canvas.height);
        advanceStatus(z,.2);
        drawFireWalls(ctx,field.fireWalls,.2); drawVFX(ctx); z.draw(ctx);
        if(badges.join()!=="slow.svg,frozen.svg,burn.svg,rewind.svg") issues.push(type + " " + badges.join());
        glyphs.add(marks.toDataURL());
        if(!events.some(e=>e.kind==="timePortal" && e.y>0 && e.x===120)) issues.push(type+" off-field portal");
        advanceStatus(z,z.status.frozen + .03); z.draw(ctx);
        advanceStatus(z,z.status.burn.remaining + .02); z.draw(ctx);
        for(const e of events) { if(e.skin!==skin) issues.push(e.kind+" changed skin"); seen.add(e.kind); }
      }
      if(seen.size!==ELEMENTAL_ROWS.length) issues.push("missing "+ELEMENTAL_ROWS.filter(k=>!seen.has(k)).join());
    }
    if(glyphs.size!==1) issues.push("badges changed across skins or targets");
    return [...new Set(issues)];
  });
  expect(issues).toEqual([]);
});
