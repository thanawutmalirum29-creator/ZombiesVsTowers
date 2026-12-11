import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", error => { throw error; });
  await page.emulateMedia({ reducedMotion: "reduce" });
});

async function prepareWave(page, wave = 9) {
  await page.addInitScript(wave => {
    // Keep reloads meaningful: seed only this browser context's first visit.
    if (localStorage.getItem("tvz_autoplay_fixture")) return;
    localStorage.setItem("tvz_autoplay_fixture", "1");
    localStorage.setItem("tvz_mechanic_tip_air", "1");
    localStorage.setItem("tvz_mechanic_tip_armor", "1");
    localStorage.setItem("tvz_local_player", JSON.stringify({
      balance_version: 2, gacha_rules_version: 1, wave, best_wave: wave,
      placed_towers: [{ slotIndex: 0, type: "normal", level: 1, totalInvest: 0 }],
    }));
  }, wave);
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await page.evaluate(async () => {
    const { api } = await import("/scr/systems/api.js");
    const { state } = await import("/scr/core/state.js");
    window.autoTest = { state, starts: [], settlements: [] };
    const start = api.startWave;
    api.startWave = async (...args) => {
      const result = await start(...args);
      window.autoTest.starts.push({ wave: result.wave, at: performance.now(),
        enemies: result.enemies.map(e => [e.key, e.count]) });
      // A test-only harmless enemy roster keeps the focus on the briefing
      // lifecycle. Real combat, defeat and rewards have their own tests.
      return { ...result, enemies: result.enemies.map(e => ({ ...e, damage: 0 })) };
    };
    const complete = api.completeWave;
    api.completeWave = async (...args) => {
      const result = await complete(...args);
      window.autoTest.settlements.push({ wave: result.completedWave, at: performance.now() });
      return result;
    };
  });
  await page.locator("#deployBtn").click();
}

async function clearWave(page) {
  // Use the production settlement path and its actual local save/rewards.
  await page.evaluate(async () => {
    const { completeWaveOnServer } = await import("/scr/systems/waveController.js");
    // Inject a settled outcome in the fixture, not a production cheat helper.
    window.autoTest.state.waveOutcome = "clear";
    await completeWaveOnServer();
  });
}

async function awaitBattle(page, wave) {
  await expect.poll(() => page.evaluate(() => [
    window.autoTest.state.wave, window.autoTest.state.waveOutcome,
  ]), { timeout: 10000 }).toEqual([wave, "active"]);
}

test("Start continues through two real three-second briefings until Cancel", async ({ page }) => {
  test.slow();
  await prepareWave(page);
  await expect(page.locator("#startWaveBtn")).toHaveText("เริ่มเวฟ");
  await page.locator("#startWaveBtn").click();
  await awaitBattle(page, 9);
  const cancel = page.locator("#autoPlayBtn");
  await expect(cancel).toHaveText("ยกเลิกอัตโนมัติ");
  await expect(cancel).toBeInViewport({ ratio: .99 });

  for (const next of [10, 11]) {
    await clearWave(page);
    await expect(page.locator("#wavePreviewPanel")).toBeVisible();
    await expect(page.locator("#autoPlayCountdown")).toBeVisible();
    await expect(page.locator("#startWaveBtn")).toBeHidden();
    await expect(page.locator("#waveRewards")).toHaveAttribute("data-reward-wave", String(next - 1));
    const preview = await page.evaluate(() => window.autoTest.state.nextWavePreview.map(e => [e.key, e.count]));
    await expect(page.locator("#wavePreviewList .wave-preview-item")).toHaveCount(preview.length);
    if (next === 10) await expect(page.locator("#wavePreviewList .wave-preview-item--boss")).toHaveCount(1);
    await awaitBattle(page, next);
    const timeline = await page.evaluate(() => ({
      start: window.autoTest.starts.at(-1), completed: window.autoTest.settlements.at(-1),
    }));
    expect(timeline.start.enemies).toEqual(preview);
    expect(timeline.start.at - timeline.completed.at).toBeGreaterThanOrEqual(2950);
    await expect(page.locator("#wavePreviewPanel")).toBeHidden();
  }

  await cancel.click();
  await expect(cancel).toHaveText("เปิดอัตโนมัติ");
  expect(await page.evaluate(() => window.autoTest.state.waveOutcome)).toBe("active");
  await clearWave(page);
  await expect(page.locator("#startWaveBtn")).toBeVisible();
  await expect(cancel).toBeHidden();
  expect(await page.evaluate(() => window.autoTest.starts.length)).toBe(3);
  expect(await page.evaluate(() => window.autoTest.state.autoPlay)).toBe(false);
});

test("briefings pause for a dialog and returning to base cancels automatic play", async ({ page }) => {
  await prepareWave(page);
  await page.locator("#startWaveBtn").click();
  await awaitBattle(page, 9);
  await clearWave(page);
  await page.locator(".field-top [data-action=guide]").click();
  await expect(page.locator("#helpOverlay")).toBeVisible();
  const inDialog = await page.evaluate(() => window.autoTest.state.autoPlayRemaining);
  // The controller separately verifies full multi-second pauses with exact ticks.
  // Here let several real browser frames run to check dialog wiring.
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.autoTest.state.autoPlayRemaining)).toBe(inDialog);
  await page.locator("#helpCloseBtn").click();
  await page.locator("#fieldReturn").click();
  await expect(page.locator("#baseView")).toBeVisible();
  expect(await page.evaluate(() => window.autoTest.state.autoPlayRemaining)).toBe(0);
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.autoTest.state.autoPlay)).toBe(false);
  expect(await page.evaluate(() => window.autoTest.starts.length)).toBe(1);

  await page.locator("#deployBtn").click();
  await expect(page.locator("#wavePreviewPanel")).toBeVisible();
  await expect(page.locator("#autoPlayBtn")).toBeHidden();
  await expect(page.locator("#startWaveBtn")).toBeVisible();
  expect(await page.evaluate(() => window.autoTest.state.autoPlay)).toBe(false);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("tvz_local_player")).active_wave)).toBeNull();
  await page.reload();
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await page.locator("#deployBtn").click();
  await expect(page.locator("#startWaveBtn")).toBeVisible();
  await expect(page.locator("#autoPlayBtn")).toBeHidden();
  expect(await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    return [state.wave, state.autoPlay, state.planning];
  })).toEqual([10, false, true]);
});

test("a failed automatic battle previews and retries the same wave", async ({ page }) => {
  test.slow();
  await prepareWave(page);
  await page.locator("#startWaveBtn").click();
  await awaitBattle(page, 9);
  const roster = await page.evaluate(() => window.autoTest.starts[0].enemies);
  await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    state.towers.forEach(tower => { tower.hp = 0; });
  });
  await expect(page.locator("#waveRewards")).toContainText("ป้อมแตกครบ · แพ้เวฟ 9");
  await expect(page.locator("#wavePreviewPanel")).toBeVisible();
  await expect(page.locator("#autoPlayCountdown")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.autoTest.starts.length), { timeout: 10000 }).toBe(2);
  await awaitBattle(page, 9);
  expect(await page.evaluate(() => window.autoTest.starts[1].enemies)).toEqual(roster);
  await page.locator("#retreatWaveBtn").click();
  await page.locator("#confirmFieldExitBtn").click();
  await expect(page.locator("#startWaveBtn")).toBeVisible();
  await expect(page.locator("#autoPlayBtn")).toBeHidden();
  expect(await page.evaluate(() => window.autoTest.state.autoPlay)).toBe(false);
});

test("an unseen air tutorial waits until Cancel instead of blocking the next automatic wave", async ({ page }) => {
  test.slow();
  await prepareWave(page, 11);
  await page.locator("#startWaveBtn").click();
  await awaitBattle(page, 11);
  await page.evaluate(() => localStorage.removeItem("tvz_mechanic_tip_air"));
  await clearWave(page);
  await expect(page.locator("#wavePreviewPanel")).toBeVisible();
  await expect(page.locator("#wavePreviewLabel")).toContainText("12");
  await expect(page.locator("#mechanicTipOverlay")).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("tvz_mechanic_tip_air"))).toBeNull();
  await awaitBattle(page, 12);
  await expect(page.locator("#mechanicTipOverlay")).toBeHidden();
  expect(await page.evaluate(() => window.autoTest.state.modalOpen)).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem("tvz_mechanic_tip_air"))).toBeNull();

  await page.locator("#autoPlayBtn").click();
  await expect(page.locator("#mechanicTipTitle")).toHaveText("ศัตรูอากาศมาแล้ว!");
  await expect(page.locator("#mechanicTipOverlay")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("tvz_mechanic_tip_air"))).toBe("1");
  expect(await page.evaluate(() => window.autoTest.state.autoPlay)).toBe(false);
  await page.locator("#mechanicTipCloseBtn").click();
  await expect(page.locator("#mechanicTipOverlay")).toBeHidden();
});

test("the late-wave roster and Cancel stay visible without stretching the canvas", async ({ page }) => {
  test.slow();
  await prepareWave(page, 139);
  await page.locator("#startWaveBtn").click();
  await awaitBattle(page, 139);
  // Mimic a suspended tab in this test only: keep the preview frozen across
  // the viewport assertions without adding any runtime pause switch.
  await page.evaluate(() => Object.defineProperty(document, "hidden", {
    configurable: true, get: () => true,
  }));
  await clearWave(page);
  const cards = page.locator("#wavePreviewList .wave-preview-item");
  expect(await cards.count()).toBeGreaterThan(8);
  for (const [width, height] of [[1180, 682], [820, 1024], [390, 844], [320, 568], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator("#game")).toBeInViewport({ ratio: .99 });
    await expect(page.locator("#autoPlayBtn")).toBeInViewport({ ratio: .99 });
    await expect(page.locator("#autoPlayCountdown")).toBeInViewport({ ratio: .99 });
    for (const card of await cards.all()) await expect(card).toBeInViewport({ ratio: .99 });
    await expect.poll(() => cards.evaluateAll(items => items.flatMap(card => {
      const icon = card.querySelector(".wave-preview-icon");
      const count = card.querySelector(".wave-preview-count");
      const art = icon.getBoundingClientRect(), qty = count.getBoundingClientRect(), frame = card.getBoundingClientRect();
      return icon.contains(count) || qty.top < art.bottom - .5 || qty.bottom > frame.bottom + 1 ||
        qty.left < frame.left - 1 || qty.right > frame.right + 1 ||
        Math.abs((qty.left + qty.right) - (art.left + art.right)) > 2 ? [card.dataset.enemy] : [];
    })), `autoplay counts below artwork at ${width}×${height}`).toEqual([]);
    const board = await page.locator("#game").boundingBox();
    expect(board.width / board.height).toBeCloseTo(400 / 775, 3);
    expect(await page.evaluate(() => {
      const root = document.scrollingElement;
      return [root.scrollWidth, root.scrollHeight, scrollX, scrollY];
    })).toEqual([width, height, 0, 0]);
    expect(await page.locator("#wavePreviewList").evaluate(list => list.scrollWidth - list.clientWidth)).toBeLessThanOrEqual(1);
    const panel = page.locator("#wavePreviewPanel");
    expect(await panel.evaluate(el => el.scrollHeight - el.clientHeight), `briefing fits vertically at ${width}×${height}`).toBeLessThanOrEqual(1);
  }
  await page.locator("#autoPlayBtn").click();
  await expect(page.locator("#startWaveBtn")).toBeVisible();
});


test("opening wave enemy intelligence pauses the automatic briefing until closed", async ({ page }) => {
  test.slow();
  await prepareWave(page, 9);
  await page.locator("#startWaveBtn").click();
  await awaitBattle(page, 9);
  await clearWave(page);
  const boss = page.locator("#wavePreviewList button.wave-preview-item--boss");
  await boss.click();
  const dialog = page.locator("#waveEnemyDetails");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-enemy-stat="hp"]')).toHaveText("900");
  await expect(dialog.locator('[data-enemy-stat="damage"]')).toHaveText("20");
  const remaining = await page.evaluate(() => window.autoTest.state.autoPlayRemaining);
  await page.waitForTimeout(3500);
  expect(await page.evaluate(() => window.autoTest.state.autoPlayRemaining)).toBe(remaining);
  expect(await page.evaluate(() => window.autoTest.state.planning)).toBe(true);
  await dialog.locator(".menu-close").click();
  await awaitBattle(page, 10);
});
