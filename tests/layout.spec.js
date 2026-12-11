import { test, expect } from "@playwright/test";
import { selectSlot } from "./slotPicker.js";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", error => { throw error; });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await page.evaluate(() => {
    localStorage.setItem("tvz_mechanic_tip_air", "1");
    localStorage.setItem("tvz_mechanic_tip_armor", "1");
    localStorage.setItem("tvz_local_player", JSON.stringify({
      balance_version: 2, wave: 95, best_wave: 95, money: 97733, diamonds: 1461,
      tower_inventory: {},
      placed_towers: Array.from({ length: 10 }, (_, slotIndex) => ({
        slotIndex, type: slotIndex === 9 ? "rapid" : "normal",
        level: slotIndex === 9 ? 7 : 1, totalInvest: 0,
      })),
    }));
  });
  await page.reload();
  await expect(page.locator("#deployBtn")).toBeEnabled();
});

async function expectPageFits(page, size) {
  await expect.poll(() => page.evaluate(() => {
    const root = document.scrollingElement;
    return [root.scrollWidth, root.scrollHeight, scrollX, scrollY];
  })).toEqual([size.width, size.height, 0, 0]);
}

async function expectBoardFits(page) {
  const board = page.locator("#game");
  await expect(board).toBeInViewport({ ratio: 0.99 });
  const bounds = await board.boundingBox();
  expect(bounds.width).toBeGreaterThan(20);
  expect(bounds.width / bounds.height).toBeCloseTo(400 / 775, 3);
  return bounds;
}

async function enterPlanningField(page) {
  await page.locator("#deployBtn").click();
  // The click starts asset decoding. The roster is attached when field entry finishes.
  const preview = page.locator("#wavePreviewList canvas").first();
  await expect(preview).toBeVisible();
  return preview;
}

test("a full wave-95 board stays bounded when buttons, balances and orientation change", async ({ page }) => {
  // This journey includes setup, viewport rotations, canvas hit testing and a dialog.
  // Preserve the normal assertion timeouts; give the complete WebKit journey time to finish.
  test.slow();
  // 1180×682 is the supplied iPad screenshot's CSS viewport below browser chrome.
  await page.setViewportSize({ width: 1180, height: 682 });
  await enterPlanningField(page);
  await page.evaluate(async () => {
    const { showWaveDefeat } = await import("/scr/ui/wavePreviewUI.js");
    showWaveDefeat({ wave: 95, deaths: 13, rangedLeft: 2 });
  });
  const initial = await expectBoardFits(page);
  const practice = page.locator("#practiceWaveBtn");
  await expect(practice).toHaveText("เลือกด่านฟาร์ม");
  await expect(practice).toHaveAccessibleName("เลือกด่านที่เคยผ่านเพื่อฟาร์มพิมพ์เขียว");
  for (const selector of ["#practiceWaveBtn", ".field-actions [data-action=workshop]"]) {
    const box = await page.locator(selector).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeLessThanOrEqual(52);
  }
  await selectSlot(page, 9);
  await expect(page.locator("#inspectTitle")).toContainText("Lv.7");
  await page.locator("#popupCloseBtn").click();
  expect((await expectBoardFits(page)).height).toBeCloseTo(initial.height, 1);
  await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { updateUI } = await import("/scr/ui/hud.js");
    const { showWaveDefeat } = await import("/scr/ui/wavePreviewUI.js");
    state.money = state.diamonds = Number.MAX_SAFE_INTEGER;
    state.wave = 1234;
    updateUI();
    showWaveDefeat({ wave: state.wave, deaths: 13, rangedLeft: 2, boss: { hp: 999999999, maxHp: 1000000000 } });
  });
  await expect(page.locator("#fieldMoney")).toHaveAttribute("title", "9,007,199,254,740,991");
  expect((await expectBoardFits(page)).height).toBeCloseTo(initial.height, 1);

  for (const [width, height] of [[820, 1024], [390, 844], [320, 568], [280, 320], [844, 390], [1180, 682]]) {
    await page.setViewportSize({ width, height });
    const wave = page.locator("#wave");
    await expect(wave).toHaveText("1234");
    await expect(wave).toBeInViewport({ ratio: .99 });
    expect(await wave.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expectBoardFits(page);
    await expectPageFits(page, { width, height });
    // A short screen may scroll its controls, but every action remains reachable.
    const evolve = page.locator(".field-actions [data-action=evolve]");
    await evolve.scrollIntoViewIfNeeded();
    await expect(evolve).toBeInViewport({ ratio: 0.99 });
    await expectBoardFits(page);
    await expectPageFits(page, { width, height });
  }
  const target = await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { x, y } = state.buildSlots[9];
    return { x, y };
  });
  const bounds = await expectBoardFits(page);
  await page.locator("#game").click({ position: {
    x: bounds.width * target.x / 400, y: bounds.height * target.y / 775,
  } });
  await expect(page.locator("#inspectTitle")).toContainText("Lv.7");
  await expect(page.locator("#popupCloseBtn")).toBeInViewport({ ratio: 0.99 });
  const money = page.locator("#inspectMoney"), diamonds = page.locator("#inspectDiamonds");
  await expect(money).toHaveText("9,007,199,254,740,991");
  await expect(diamonds).toHaveText("9,007,199,254,740,991");
  await expect(page.locator(".inspect-wallet .i-coin, .inspect-wallet .i-gem")).toHaveCount(2);
  for (const [width, height] of [[1180,682], [820,1024], [390,844], [320,568], [280,320], [844,390]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator("#popupCloseBtn")).toBeInViewport({ ratio: .99 });
    await expect(page.locator(".inspect-wallet")).toBeInViewport({ ratio: .99 });
    const geometry = await page.locator(".tower-inspect-panel .tower-panel-head").evaluate(head => {
      const rect = el => el.getBoundingClientRect();
      const container = rect(head), wallet = rect(head.querySelector(".inspect-wallet"));
      const close = rect(head.querySelector("#popupCloseBtn"));
      const title = rect(head.querySelector("#inspectTitle"));
      const sprite = rect(head.querySelector("#inspectSprite"));
      const overlaps = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 &&
        a.top < b.bottom - 1 && a.bottom > b.top + 1;
      return {
        fits: [wallet, title, sprite, close].every(box => box.left >= container.left - 1 &&
          box.right <= container.right + 1 && box.top >= container.top - 1 && box.bottom <= container.bottom + 1),
        overlaps: [close, title, sprite].some(box => overlaps(wallet, box)),
        overflow: Array.from(head.querySelectorAll(".inspect-wallet b")).some(el => el.scrollWidth > el.clientWidth + 1),
      };
    });
    expect(geometry).toEqual({ fits: true, overlaps: false, overflow: false });
    await expectPageFits(page, { width, height });
  }
  // Changes from the shared live HUD must reach the already-open inspector.
  await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { updateUI } = await import("/scr/ui/hud.js");
    state.money = 123456;
    state.diamonds = 789;
    updateUI();
  });
  await expect(money).toHaveText("123,456");
  await expect(diamonds).toHaveText("789");
  await page.locator("#popupCloseBtn").click();
  await expect(page.locator("#towerInspectPopup")).toBeHidden();
});

test("blueprint artwork and details stay readable across rotations", async ({page}) => {
  test.slow();
  await page.locator("#workshopBtn").click();
  const recipes = await page.evaluate(async () => Object.keys((await import("/scr/data/blueprints.js")).BLUEPRINTS));
  const cards = page.locator(".forge-inspect");
  await expect(cards).toHaveCount(recipes.length);
  expect((await cards.evaluateAll(nodes => nodes.map(node => node.dataset.inspect))).sort()).toEqual(recipes.sort());
  for (const [width,height] of [[1180,682],[820,1024],[390,844],[320,568],[568,320],[280,320]]) {
    await page.setViewportSize({width,height});
    const toolbar = page.locator(".forge-toolbar");
    await toolbar.scrollIntoViewIfNeeded();
    await expect.poll(() => toolbar.evaluate(el => {
      const filters = [...el.querySelectorAll(".forge-filters button")];
      const wallet = el.querySelector(".forge-wallet").getBoundingClientRect();
      const group = el.querySelector(".forge-filters").getBoundingClientRect();
      const failures = filters.filter(button => {
        const range = document.createRange();
        range.selectNodeContents(button);
        const text = range.getBoundingClientRect(), box = button.getBoundingClientRect();
        return range.getClientRects().length !== 1 || text.left < box.left - 1 ||
          text.right > box.right + 1 || text.top < box.top - 1 || text.bottom > box.bottom + 1 ||
          button.scrollWidth > button.clientWidth + 1 || Math.abs(box.height - filters[0].getBoundingClientRect().height) > 1;
      }).map(button => button.dataset.filter);
      if (group.right > wallet.left + 1 && group.left < wallet.right - 1 &&
          group.bottom > wallet.top + 1 && group.top < wallet.bottom - 1) failures.push("wallet overlaps filters");
      return failures;
    }), `single-line filters at ${width}×${height}`).toEqual([]);
    const last=page.locator(".forge-inspect").last();
    await last.scrollIntoViewIfNeeded();
    await expect(page.locator("#closeWorkshop")).toBeInViewport({ratio:.98});
    await last.click();
    await expect(page.locator(".print-plate")).toBeVisible();
    const expectedSize = await last.evaluate(async button => {
      const { isSpecialTower } = await import("/scr/data/specialTowers.js");
      return isSpecialTower(button.dataset.inspect) ? 160 : 512;
    });
    await expect.poll(() => page.locator(".print-plate").evaluate(img => [img.naturalWidth, img.naturalHeight]))
      .toEqual([expectedSize, expectedSize]);
    await page.locator("#closeBlueprintDetail").click();
    await expectPageFits(page,{width,height});
  }
  await page.locator("#closeWorkshop").click();
});

test("enemy intel fits one screen with every blueprint drop and eight real stats", async ({ page }) => {
  test.slow();
  await enterPlanningField(page);
  await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { refreshPlanningPreview } = await import("/scr/systems/waveController.js");
    state.wave = 1000;
    refreshPlanningPreview();
    await document.fonts.ready;
  });
  const card = page.locator('#wavePreviewList button[data-enemy="siege_ground"]');
  await card.scrollIntoViewIfNeeded();
  await card.click();
  const dialog = page.locator("#waveEnemyDetails");
  await expect(dialog.locator(".wave-enemy-level")).toHaveText("ด่าน 1,000");
  await expect(dialog.locator("[data-enemy-stat]")).toHaveCount(8);
  const expected = await page.evaluate(async () => {
    const { blueprintDrops } = await import("/scr/data/blueprints.js");
    return blueprintDrops("siege_ground", 1000).map(d => [d.type, d.percent + "%"]);
  });
  expect(expected.map(([type]) => type)).toContain("inferno_wall");
  await expect(dialog.locator("[data-blueprint-drop]")).toHaveCount(expected.length);
  for (const [type, chance] of expected) {
    await expect(dialog.locator(`[data-blueprint-drop="${type}"] b`)).toHaveText(chance);
  }
  for (const [width,height] of [[1180,682],[820,1024],[390,844],[320,568],[568,320],[844,390],[280,320]]) {
    await page.setViewportSize({width,height});
    await expect.poll(() => dialog.evaluate(el => {
      const panel = el.querySelector(".wave-enemy-details"), body = el.querySelector(".choice-body");
      const bounds = panel.getBoundingClientRect();
      const failures = [];
      for (const area of [panel, body]) {
        if (area.scrollHeight > area.clientHeight + 1 || area.scrollWidth > area.clientWidth + 1) failures.push(area.className + " overflow");
      }
      for (const node of panel.querySelectorAll(".menu-close, .wave-enemy-identity, .wave-enemy-stats > div, .wave-enemy-reward-head, .wave-enemy-drops li, .wave-enemy-drop-note, .wave-enemy-note")) {
        const box = node.getBoundingClientRect();
        if (!box.width || !box.height || box.left < bounds.left - 1 || box.right > bounds.right + 1 ||
            box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1 ||
            box.left < -1 || box.right > innerWidth + 1 || box.top < -1 || box.bottom > innerHeight + 1) failures.push(node.className || node.textContent);
      }
      return failures;
    }), `all intel visible without scrolling at ${width}×${height}`).toEqual([]);
    await expectPageFits(page,{width,height});
  }
  await dialog.locator(".menu-close").click();
  await expect(dialog).toHaveCount(0);
});

test("phone board and loot layer never move when tapping map towers or cycling planning, combat and reward briefings", async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 390, height: 740 });
  await enterPlanningField(page);
  // Freeze only the live RAF in this fixture so we can inspect each genuine
  // controller transition without racing the automatic three-second timer.
  await page.evaluate(() => Object.defineProperty(document, "hidden", {
    configurable: true, get: () => true,
  }));
  const snapshot = async () => {
    const result = {};
    for (const id of ["#gameStage", "#game", "#fieldLoot", "#fieldSlotKeys", "#fieldHud"]) {
      result[id] = await page.locator(id).boundingBox();
      expect(result[id]).not.toBeNull();
    }
    return result;
  };
  for (const [width, height] of [[390, 740], [320, 568], [280, 320], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator("#wavePreviewPanel")).toBeVisible();
    await expectBoardFits(page);
    const baseline = await snapshot();
    const fixed = async () => {
      await expectBoardFits(page);
      const current = await snapshot();
      for (const id of Object.keys(baseline)) {
        for (const key of ["x", "y", "width", "height"]) {
          expect(current[id][key], id + " " + key + " at " + width + "x" + height).toBeCloseTo(baseline[id][key], 1);
        }
      }
      await expectPageFits(page, { width, height });
    };

    await expect(page.locator("#slotPicker, #slotButtons, #quickBuildBtn")).toHaveCount(0);
    await expect(page.locator("#fieldSlotKeys button")).toHaveCount(10);
    for (const slot of await page.locator("#fieldSlotKeys button").all()) {
      await expect(slot).toBeInViewport({ ratio: .99 });
    }
    await selectSlot(page, 9);
    await expect(page.locator("#inspectTitle")).toContainText("Lv.7");
    await fixed();
    await page.locator("#popupCloseBtn").click();
    await fixed();

    await page.locator("#startWaveBtn").click();
    await expect(page.locator("#waveThreat")).toBeVisible();
    await expect(page.locator("#fieldStatus")).toBeHidden();
    await expect(page.locator("#towerSurvival")).toHaveCount(0);
    const enemy = await page.locator("#waveThreat").boundingBox();
    const board = await page.locator("#game").boundingBox();
    expect(enemy.x + enemy.width).toBeCloseTo(board.x + board.width - 7, 0);
    expect(enemy.y).toBeCloseTo(board.y + 7, 0);
    await expect(page.locator("#wavePreviewPanel")).toBeHidden();
    await fixed();
    await selectSlot(page, 9);
    await expect(page.locator("#towerInspectPopup")).toBeVisible();
    await fixed();
    await page.locator("#popupCloseBtn").click();
    await fixed();

    await page.evaluate(async () => {
      const { state } = await import("/scr/core/state.js");
      const { completeWaveOnServer } = await import("/scr/systems/waveController.js");
      // Exercise the real settlement and issued next-wave roster.
      state.waveOutcome = "clear";
      await completeWaveOnServer();
    });
    await expect(page.locator("#autoPlayCountdown")).toBeVisible();
    await expect(page.locator("#waveRewards")).toBeInViewport({ ratio: .99 });
    await expect(page.locator("#autoPlayBtn")).toBeInViewport({ ratio: .99 });
    await fixed();
    await page.locator("#autoPlayBtn").click();
    await expect(page.locator("#startWaveBtn")).toBeVisible();
    await expect(page.locator("#wavePreviewPanel")).toBeVisible();
    await fixed();

    // Exercise actual defeat summary, including a long boss-health/advice
    // string, without allocating even one extra pixel of canvas space.
    await page.locator("#startWaveBtn").click();
    await expect(page.locator("#waveThreat")).toBeVisible();
    await page.locator("#autoPlayBtn").click();
    await page.evaluate(async () => {
      const { failWave } = await import("/scr/systems/waveController.js");
      await failWave(undefined, { reason: "retreated" });
      const { state } = await import("/scr/core/state.js");
      const { showWaveDefeat } = await import("/scr/ui/wavePreviewUI.js");
      showWaveDefeat({ wave: state.wave, deaths: 13, rangedLeft: 2,
        boss: { hp: 999999999, maxHp: 1000000000 } });
    });
    await expect(page.locator("#waveRewards")).toContainText("บอสเหลือ");
    await expect(page.locator("#wavePreviewPanel")).toBeVisible();
    await fixed();
  }
});


test("the real field keeps its geometry through menus, long HUD values and touch or pointer navigation", async ({ page, isMobile }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 390, height: 740 });
  const preview = await enterPlanningField(page);
  await expect(page.locator("#battleView")).toHaveCSS("transform", "none");
  const bounds = () => page.locator("#game").boundingBox();
  const stable = async baseline => {
    const current = await bounds();
    for (const key of ["x","y","width","height"]) {
      expect(current[key], "field " + key).toBeCloseTo(baseline[key], 1);
    }
    await expectBoardFits(page);
    const loot = await page.locator("#fieldLoot").boundingBox();
    const keys = await page.locator("#fieldSlotKeys").boundingBox();
    for (const layer of [loot, keys]) {
      for (const key of ["x","y","width","height"]) expect(layer[key]).toBeCloseTo(current[key], 1);
    }
  };
  for (const [width, height] of [[390,740], [820,1024], [844,390], [1366,850]]) {
    await page.setViewportSize({ width, height });
    const initial = await expectBoardFits(page);
    for (const action of ["guide","settings","profile"]) {
      await page.locator('.field-tools [data-action="' + action + '"]').click();
      await expect(page.getByRole("dialog").last()).toBeVisible();
      await stable(initial);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await stable(initial);
    }
    const reusedCanvas = await preview.evaluate(async canvas => {
      const { state } = await import("/scr/core/state.js");
      const { updateUI } = await import("/scr/ui/hud.js");
      const { showWaveDefeat, showWavePreview } = await import("/scr/ui/wavePreviewUI.js");
      state.money = state.diamonds = Number.MAX_SAFE_INTEGER;
      updateUI();
      showWaveDefeat({ wave: state.wave, deaths: 9999, rangedLeft: 7,
        boss: { hp: 999999999, maxHp: 1000000000 } });
      showWavePreview();
      return canvas === document.querySelector("#wavePreviewList canvas");
    });
    expect(reusedCanvas, "Unchanged roster should retain its canvas").toBe(true);
    await stable(initial);
    await expectPageFits(page, { width, height });
    await selectSlot(page, 9);
    await expect(page.locator("#inspectTitle")).toContainText("Lv.7");
    await stable(initial);
    await page.locator("#popupCloseBtn").click();
    await stable(initial);
  }
  await page.setViewportSize({ width: 390, height: 740 });
  const board = await expectBoardFits(page);
  const x = board.x + board.width * 340 / 400, y = board.y + board.height * 720 / 775;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 36, y - 30, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator("#towerInspectPopup")).toBeHidden();
  if (isMobile) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await expect(page.locator("#inspectTitle")).toContainText("Lv.7");
  await page.locator("#popupCloseBtn").click();
  await stable(board);
});

test("zombie portraits stay still and obscured tower previews pause and resume", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 390, height: 844 });
  const preview = await enterPlanningField(page);
  await preview.evaluate(async canvas => {
    const { loadZombieSprites } = await import("/scr/render/outpostSprites.js");
    await loadZombieSprites("default");
    const context = canvas.getContext("2d");
    const clear = context.clearRect.bind(context);
    canvas.rosterDraws = 0;
    context.clearRect = (...args) => { canvas.rosterDraws++; clear(...args); };
  });
  const drawCount = () => preview.evaluate(canvas => canvas.rosterDraws);
  const observeFrames = () => page.evaluate(async () => {
    const end = performance.now() + 160;
    while (performance.now() < end) await new Promise(requestAnimationFrame);
  });
  const portrait = await preview.evaluate(canvas => canvas.toDataURL());
  await observeFrames();
  expect(await drawCount()).toBe(0);
  await page.locator('.field-tools [data-action="settings"]').click();
  await expect(page.locator("#appShell")).toHaveJSProperty("inert", true);
  await observeFrames();
  expect(await drawCount()).toBe(0);
  await page.locator("#closeSettingsBtn").click();
  await expect(page.locator("#appShell")).toHaveJSProperty("inert", false);
  await observeFrames();
  expect(await drawCount()).toBe(0);
  expect(await preview.evaluate(canvas => canvas.toDataURL())).toBe(portrait);

  // Tower previews still animate. Keep the original pause/resume contract
  // for that renderer by opening a real nested skin dialog over its inspector.
  await selectSlot(page, 9);
  const sprite = page.locator("#inspectSprite");
  await expect(sprite).toBeVisible();
  await sprite.evaluate(async canvas => {
    const { loadTowerSprites } = await import("/scr/render/outpostSprites.js");
    await loadTowerSprites("default");
    const context = canvas.getContext("2d");
    const clear = context.clearRect.bind(context);
    canvas.previewDraws = 0;
    context.clearRect = (...args) => { canvas.previewDraws++; clear(...args); };
  });
  const towerDraws = () => sprite.evaluate(canvas => canvas.previewDraws);
  await expect.poll(towerDraws).toBeGreaterThan(1);
  await page.locator("#popupSkinBtn").click();
  await expect(page.locator("#towerSkinSelector")).toBeVisible();
  await expect(page.locator("#towerInspectPopup")).toHaveJSProperty("inert", true);
  const stopped = await towerDraws();
  await observeFrames();
  expect(await towerDraws()).toBe(stopped);
  await page.locator("#towerSkinSelector .tower-dismiss").click();
  await expect(page.locator("#towerInspectPopup")).toHaveJSProperty("inert", false);
  await expect.poll(towerDraws).toBeGreaterThan(stopped);
  await page.locator("#popupCloseBtn").click();
});
