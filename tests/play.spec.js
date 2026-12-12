import { test, expect } from "@playwright/test";
import { MODULES } from "../scr/data/modules.js";
import { selectFirstSlot, selectSlot } from "./slotPicker.js";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", error => { throw error; });
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
});

test("prepare, upgrade, pause in a dialog, confirm retreat and reload", async ({ page }) => {
  test.slow();
  await page.locator("#deployBtn").click();
  await expect(page.locator("#startWaveBtn")).toBeDisabled();
  await expect(page.locator("#slotPicker, #slotButtons, #quickBuildBtn")).toHaveCount(0);
  await expect(page.locator("#waveThreat")).toBeHidden();
  await expect(page.locator("#waveClock")).toBeHidden();
  await selectFirstSlot(page);
  await page.locator("#towerPopupCloseBtn").click();
  await expect(page.locator("#towerPopup")).toBeHidden();
  // A keyboard user can activate the corresponding map cell without a
  // second panel or a hidden clickable region blocking pointer targeting.
  await page.locator("#fieldSlotKeys button").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#towerPopup")).toBeVisible();
  await page.locator("#towerPopupCloseBtn").click();
  // Exercise the actual canvas hit test at each viewport's displayed scale.
  const board = page.locator("#game");
  const bounds = await board.boundingBox();
  await board.click({position: { x: bounds.width*60/400, y: bounds.height*640/775 }});
  await page.locator("#towerList button").first().click();
  const firstSlot = page.locator("#fieldSlotKeys button").first();
  await expect(firstSlot).toHaveAttribute("data-occupied", "");
  await selectFirstSlot(page);
  const inspectorMoney = page.locator("#inspectMoney");
  const inspectorDiamonds = page.locator("#inspectDiamonds");
  await expect(inspectorMoney).toHaveText(await page.locator("#fieldMoney").textContent());
  await expect(inspectorDiamonds).toHaveText(await page.locator("#fieldDiamonds").textContent());
  const beforeUpgrade = Number((await inspectorMoney.textContent()).replaceAll(",", ""));
  await page.locator("#popupUpgradeBtn").click();
  await expect(page.locator("#inspectTitle")).toContainText("Lv.2");
  await expect.poll(async () => Number((await inspectorMoney.textContent()).replaceAll(",", ""))).toBeLessThan(beforeUpgrade);
  await expect(page.locator("#fieldMoney")).toHaveText(await inspectorMoney.textContent());
  await page.keyboard.press("Escape");
  await expect(page.locator("#towerInspectPopup")).toBeHidden();
  await page.locator("#startWaveBtn").click();
  await expect(page.locator("#fieldStatus")).toBeHidden();
  await expect(page.locator("#slotPicker, #slotButtons, #quickBuildBtn")).toHaveCount(0);
  await expect(page.locator("#waveThreat")).toBeVisible();
  await expect(page.locator("#battleAdvisorText")).toBeHidden();
  await expect(page.locator("#startWaveBtn")).toBeHidden();
  await expect(page.locator("#waveClock")).toBeHidden();
  const snapshot = () => page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    return [state.waveElapsed, state.zombies.length, state.zombies[0]?.y];
  });
  const fieldProfile = page.locator("#battleView [data-action=profile]");
  await fieldProfile.click();
  await expect(page.getByRole("dialog", { name: "โปรไฟล์", exact: true })).toBeVisible();
  const inProfile = await snapshot();
  await page.locator("#editNameBtn").click();
  await page.keyboard.press("Escape");
  await expect(page.locator("#editNameBtn")).toBeFocused();
  expect(await snapshot()).toEqual(inProfile);
  await page.keyboard.press("Escape");
  await expect(fieldProfile).toBeFocused();
  await page.locator("#fieldReturn").click();
  await expect(page.locator("#fieldExitConfirm")).toBeVisible();
  const paused = await snapshot();
  await page.waitForTimeout(250);
  expect(await snapshot()).toEqual(paused);
  await page.locator("#cancelFieldExitBtn").click();
  await expect(page.locator("#waveThreat")).toBeVisible();
  await page.locator("#fieldReturn").click();
  await page.locator("#confirmFieldExitBtn").click();
  await expect(page.locator("#baseView")).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("tvz_local_player")).active_wave)).toBeNull();
  await page.locator("#deployBtn").click();
  await expect(page.locator("#wave")).toHaveText("01");
  await expect(page.locator("#waveThreat")).toBeHidden();
  await expect(page.locator("#startWaveBtn")).toBeVisible();
  await expect(page.locator("#wavePreviewPanel")).toBeVisible();
  await expect(page.locator("#waveRewards")).toContainText("ถอนกำลังจากเวฟ 1");
  await page.reload();
  await page.locator("#deployBtn").click();
  await selectFirstSlot(page);
  await expect(page.locator("#inspectTitle")).toContainText("Lv.2");
});

test("navigation animates into the profile and battlefield and back to base", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    window.arrivals = [];
    document.addEventListener("animationstart", event => {
      if (["enterGameView", "fieldReveal"].includes(event.animationName)) window.arrivals.push(event.target.id);
    });
  });
  for (const [i, [button, view]] of [
    [".base-footer [data-action=profile]", "profilePage"], ["#closeProfileBtn", "baseView"],
    ["#deployBtn", "battleView"], [".field-top [data-action=base]", "baseView"],
  ].entries()) {
    await page.locator(button).click();
    await expect.poll(() => page.evaluate(i => window.arrivals[i], i)).toBe(view);
    if (view === "battleView") {
      await expect(page.locator("#battleView")).toHaveCSS("animation-name", "fieldReveal");
      await expect(page.locator("#battleView")).toHaveCSS("transform", "none");
    }
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator("#deployBtn").click();
  await expect(page.locator("#battleView")).toHaveCSS("animation-name", "none");
});

test("all lobby return controls close the profile and keep the same campaign", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const navProfile = page.locator(".topnav [data-action=profile]");
  const baseNav = page.locator("#baseNav");
  const footerProfile = page.locator(".base-footer [data-action=profile]");
  const base = page.locator("#baseView"), profile = page.locator("#profilePage");
  const progress = () => page.evaluate(() => {
    const row = JSON.parse(localStorage.getItem("tvz_local_player"));
    return [row.wave, row.money, row.diamonds, row.active_wave];
  });
  const before = await progress();
  // Exercise all three return controls on the wide layout, including the
  // actual navigation button that was broken. On phones the topnav is
  // intentionally hidden: use the real footer entry and visible return controls.
  for (const wide of [true, false]) {
    await page.setViewportSize(wide ? { width: 1280, height: 740 } : { width: 390, height: 844 });
    const opener = wide ? navProfile : footerProfile;
    await expect(opener).toBeVisible();
    if (wide) await expect(baseNav).toBeVisible();
    else await expect(baseNav).toBeHidden();
    for (const control of wide ? ["#baseNav", ".wordmark", "#closeProfileBtn"] : [".wordmark", "#closeProfileBtn"]) {
      await opener.click();
      await expect(profile).toBeVisible();
      await expect(base).toBeHidden();
      await expect(navProfile).toHaveAttribute("aria-current", "page");
      await expect(page.locator(control)).toBeVisible();
      await page.locator(control).click();
      await expect(base).toBeVisible();
      await expect(profile).toBeHidden();
      await expect(baseNav).toHaveAttribute("aria-current", "page");
      await expect(navProfile).not.toHaveAttribute("aria-current", "page");
      await expect(page.locator("#fieldExitConfirm")).toHaveCount(0);
      expect(await page.evaluate(() => document.body.dataset.view)).toBe("base");
    }
    await opener.click();
    await page.keyboard.press("Escape");
    await expect(base).toBeVisible();
    expect(await progress()).toEqual(before);
  }
});

test("the lobby profile is a page and its child dialogs return to it after rotation", async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const opener = page.locator(".base-footer [data-action=profile]");
  await opener.click();
  const profile = page.locator("#profilePage");
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(profile).toHaveRole("main");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#baseView")).toBeHidden();
  await expect(profile.locator("#openRankInsigniaBtn")).toHaveAccessibleName("ดูยศทั้งหมด · พลทหาร 1 ดาวทอง");
  await expect(profile.getByRole("progressbar")).toHaveCount(0);
  const sizes = isMobile
    ? [[280, 653], [320, 480], [320, 568], [360, 640], [390, 844], [480, 320], [568, 320], [844, 390]]
    : [[520, 540], [740, 360], [768, 600], [768, 1024], [1024, 768], [1280, 720], [1920, 1080]];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const fit = await profile.evaluate(el => {
      el.scrollTop = 100;
      const bounds = el.getBoundingClientRect();
      return [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight, el.scrollTop, scrollY,
        ...[...el.querySelectorAll("button, dt, dd, progress")].filter(control => {
          const box = control.getBoundingClientRect();
          return !box.width || box.left < bounds.left - 1 || box.right > bounds.right + 1 ||
            box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1;
        }).map(control => control.id || control.tagName)];
    });
    expect(fit, `${width}×${height}`).toEqual([0, 0, 0, 0]);
  }
  for (const [width, height] of sizes.slice(-2)) {
    await page.setViewportSize({ width, height });
    await page.locator("#openMapThemeBtn").click();
    await expect(page.locator("#mapThemePage")).toHaveCount(1);
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#openMapThemeBtn")).toBeFocused();
  }
  await page.locator("#closeProfileBtn").click();
  await expect(page.locator("#baseView")).toBeVisible();
  await expect(opener).toBeFocused();
});

test("inspect tower blueprints, collect the daily reward and open auxiliary screens", async ({ page }) => {
  // Allow the complete multi-dialog journey on slower WebKit runners.
  test.slow();
  await page.emulateMedia({ reducedMotion: "reduce" });
  const money = page.locator("#money");
  await page.locator("#workshopBtn").click();
  await page.locator("[data-inspect=normal]").click();
  await expect(page.locator("#blueprintDetail")).toContainText("38%");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-craft=normal]")).toBeDisabled();
  await page.locator("#closeWorkshop").click();
  await expect(money).toHaveText("100");
  await page.locator("#dailyGift").click();
  await page.locator("#dailyRewardClaimBtn").click();
  await expect(page.locator("#dailyRewardClaimBtn")).toBeDisabled();
  await page.locator("#dailyRewardCloseBtn").click();
  await expect(money).not.toHaveText("100");
  await page.locator("[data-action=quests]").click();
  await expect(page.locator("#dailyQuestList")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("#evolveBtn").click();
  const cards = page.locator(".evolve-card");
  await expect(cards.first()).toBeVisible();
  await cards.last().scrollIntoViewIfNeeded();
  await expect(page.locator("#evolveCloseBtn")).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press("Escape");
  await page.locator(".base-footer [data-action=profile]").click();
  await page.locator("#openMapThemeBtn").click();
  await expect(page.locator("#mapThemeList")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("#editNameBtn").click();
  await page.locator("#playerNameInput").fill("Night Watch");
  await page.locator("#saveProfileBtn").click();
  await expect(page.locator("#profileNameDisplay")).toHaveText("Night Watch");
  await page.reload();
  await page.locator(".base-footer [data-action=profile]").click();
  await expect(page.locator("#profileNameDisplay")).toHaveText("Night Watch");
});

test("boot completes with late modules and damaged legacy preferences", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("tvz_player", "{"));
  let releaseModule;
  const gate = new Promise(resolve => { releaseModule = resolve; });
  await page.route("**/scr/main.js", async route => { await gate; await route.continue(); });
  await page.reload({ waitUntil: "domcontentloaded" });
  releaseModule();
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await page.locator("#setBtn").click();
  await page.locator("#settingSound").uncheck();
  await page.keyboard.press("Escape");
  await page.reload();
  await page.locator("#setBtn").click();
  await expect(page.locator("#settingSound")).not.toBeChecked();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  expect(overflow).toBe(false);
});

test("base and battlefield fit after rotation and only the dialog scrolls", async ({ page, isMobile, browserName }) => {
  const sizes = isMobile ? [[320, 568], [568, 320]] : [[1366, 768], [768, 1024]];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const view of ["base", "battle"]) {
      const main = page.locator(view === "base" ? "#baseView" : "#battleView");
      const controls = main.locator("button:visible, #game:visible");
      for (const control of await controls.all()) {
        await expect(control).toBeInViewport({ ratio: 0.99 });
      }
      const canvas = page.locator("#game");
      if (view === "battle") {
        const bounds = await canvas.boundingBox();
        expect(bounds.width / bounds.height).toBeCloseTo(400 / 775, 2);
      }
      await expect.poll(() => page.evaluate(() => {
        const root = document.scrollingElement;
        return [root.scrollWidth, root.scrollHeight];
      })).toEqual([width, height]);
      await main.locator(view === "base" ? "#deployBtn" : "[data-action=base]").click();
    }
  }

  await page.setViewportSize({ width: 568, height: 320 });
  await page.locator("#setBtn").click();
  const panel = page.locator("#settingsPage .panel");
  await expect(panel).toHaveCSS("overflow-y", /auto|scroll/);
  if (browserName === "webkit" && isMobile) {
    // Mobile WebKit has no wheel command in Playwright's automation transport.
    // Exercise its actual scroll container and retain the body-lock assertion.
    await panel.evaluate(el => el.scrollBy(0, 450));
  } else {
    await panel.hover();
    await page.mouse.wheel(0, 450);
  }
  await expect.poll(() => panel.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("#setBtn")).toBeFocused();
});

test("a returning full board can deploy air support and evolve a chosen field tower", async ({ page }) => {
  // Allow the complete multi-dialog journey on slower WebKit runners.
  test.slow();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => {
    localStorage.setItem("tvz_mechanic_tip_armor", "1");
    localStorage.setItem("tvz_local_player", JSON.stringify({
      wave: 12, best_wave: 12, money: 100, tower_inventory: { normal: 1 },
      placed_towers: Array.from({ length: 10 }, (_, slotIndex) => ({ slotIndex, type: "normal", level: 3, totalInvest: 20 })),
    }));
  });
  await page.reload();
  await page.locator("#deployBtn").click();
  await expect(page.locator("#battleAdvisorText")).toContainText("สลับเสบียง");
  await expect(page.locator("#mechanicTipTitle")).toHaveText("ศัตรูอากาศมาแล้ว!");
  await page.locator("#mechanicTipCloseBtn").click();
  await selectSlot(page, 4);
  await page.locator("#deployAirSupply").click();
  await expect(page.locator("#fieldMoney")).toHaveText("120");
  await expect(page.locator("#fieldSlotKeys button").nth(4)).toHaveAccessibleName(/ป้อมยิงเร็ว/);
  await expect(page.locator("#battleAdvisorText")).toBeHidden();
  await page.locator(".field-top [data-action=base]").click();
  await page.locator("#evolveBtn").click();
  const recipe = page.locator(".evolve-card").first();
  await recipe.locator("summary").click();
  await recipe.getByRole("radio", { name: "ช่อง 4 · Lv.3" }).check();
  await expect(recipe.locator(".evolve-progress-text")).toContainText("เลเวล 3");
  await recipe.getByRole("button", { name: "อีโวป้อมหลัก" }).click();
  // A click starts an asynchronous, origin-wide save transaction. Reload
  // only after the chosen tower is actually evolved and the UI is refreshed.
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("tvz_local_player"))
    .placed_towers.find(t => t.slotIndex === 3))).toMatchObject({
      type: "normal_evo1", level: 3, totalInvest: 20,
    });
  await expect(recipe.locator(".evolve-btn-main")).not.toHaveText("กำลังอีโว...");
  await page.keyboard.press("Escape");
  await expect(page.locator("#evolvePage")).toBeHidden();
  await page.reload();
  await page.locator("#deployBtn").click();
  await selectSlot(page, 3);
  await expect(page.locator("#inspectTitle")).toContainText("Evo 1");
  await expect(page.locator("#inspectTitle")).toContainText("Lv.3");
  await page.locator("#popupSellBtn").click();
  await expect(page.locator("#sellConfirmPopup")).toContainText("เลเวล 1");
  await expect(page.locator("#sellConfirmPopup")).toContainText("ได้รับค่าอัปคืนเต็มจำนวน 20 เหรียญ");
});

test("diamond relays can be crafted, deployed and inspected after reload", async ({ page }) => {
  // This journey spans the depot, two placements, a reload, an upgrade and wave start.
  test.slow();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => localStorage.setItem("tvz_local_player", JSON.stringify({
    best_wave: 61, diamonds: 15, money: 8000, blueprints: {pulse_relay:4,barrier_relay:4},
  })));
  await page.reload();
  await page.locator("#workshopBtn").click();
  for (const type of ["pulse_relay","barrier_relay"]) await page.locator(`[data-craft=${type}]`).click();
  await expect(page.locator(".forge-wallet .currency-value")).toHaveText("0");
  await page.locator("#closeWorkshop").click();
  await page.locator("#deployBtn").click();
  const relays = [[0, "Pulse Relay", "pulse_relay"], [1, "Barrier Relay", "barrier_relay"]];
  const savedPlacement = (slot, type) => page.evaluate(({ slot, type }) => {
    const row = JSON.parse(localStorage.getItem("tvz_local_player"));
    return row.placed_towers.some(t => t.slotIndex === slot && t.type === type && t.level === 1);
  }, { slot, type });
  for (const [slot, name, type] of relays) {
    await selectSlot(page, slot);
    await expect(page.locator("#towerPopup")).toBeVisible();
    await page.locator("#towerList button").filter({ hasText: name }).click();
    // The click only starts the queued save. Wait for the actual committed
    // placement and reconciled UI before selecting another cell or reloading.
    await expect.poll(() => savedPlacement(slot, type)).toBe(true);
    await expect(page.locator("#towerPopup")).toBeHidden();
    await expect(page.locator("#fieldSlotKeys button").nth(slot)).toHaveAccessibleName(new RegExp(name));
  }
  await page.reload();
  await page.locator("#deployBtn").click();
  await expect(page.locator("#game")).toBeVisible();
  for (const [slot, name, type] of relays) {
    await expect.poll(() => savedPlacement(slot, type)).toBe(true);
    await expect(page.locator("#fieldSlotKeys button").nth(slot)).toHaveAccessibleName(new RegExp(name));
  }
  await selectSlot(page, 0);
  await expect(page.locator("#towerInspectPopup")).toBeVisible();
  await expect(page.locator("#inspectTitle")).toContainText("Pulse Relay");
  await expect(page.locator("#inspectTitle")).toContainText("Lv.1");
  await expect(page.locator("#inspectStats")).toContainText("ชะลอการเดิน 30%");
  // Deterministically reproduce a save that is still pending when the player
  // closes Pulse Relay's inspector and opens Barrier Relay. The real upgrade
  // API runs after the gate; no currency or game rules are mocked.
  await page.evaluate(async () => {
    const { api } = await import("/scr/systems/api.js");
    const upgrade = api.upgradeTower;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    window.relayUpgradeGate = { release, started: false };
    api.upgradeTower = async (...args) => {
      window.relayUpgradeGate.started = true;
      await gate;
      return upgrade(...args);
    };
  });
  await page.locator("#popupUpgradeBtn").click();
  await expect.poll(() => page.evaluate(() => window.relayUpgradeGate.started)).toBe(true);
  await page.locator("#popupCloseBtn").click();
  await expect(page.locator("#towerInspectPopup")).toBeHidden();
  await selectSlot(page, 1);
  await expect(page.locator("#towerInspectPopup")).toBeVisible();
  await expect(page.locator("#inspectTitle")).toContainText("Barrier Relay");
  await page.evaluate(() => window.relayUpgradeGate.release());
  // Wait for the actual committed upgrade to be reconciled into the game,
  // rather than accidentally matching an upgrade preview.
  await expect.poll(() => page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    return state.towers.find(t => t.slot.index === 0)?.level;
  })).toBe(2);
  await expect(page.locator("#towerInspectPopup")).toBeVisible();
  await expect(page.locator("#inspectTitle")).toContainText("Barrier Relay");
  await expect(page.locator("#inspectStats")).toContainText("สูงสุด 40 ต่อป้อม");
  await expect(page.locator("#inspectStats [data-mode]")).toHaveCount(0);
  await page.locator("#popupCloseBtn").click();
  await expect(page.locator("#towerInspectPopup")).toBeHidden();
  await selectSlot(page, 0);
  await expect(page.locator("#inspectTitle")).toContainText("Lv.2");
  await expect(page.locator("#inspectStats")).toContainText("ชะลอการเดิน 35%");
  await page.locator("#popupCloseBtn").click();
  await page.locator("#startWaveBtn").click();
  await expect(page.locator("#waveThreat")).toBeVisible();
});

test("two tabs compete for one recipe and a live encounter keeps its own kill ledger", async ({ page, context }) => {
  await page.evaluate(() => localStorage.setItem("tvz_local_player",JSON.stringify({
    balance_version:3,gacha_rules_version:1,wave:1,best_wave:1,money:100,diamonds:1,blueprints:{normal:12},tower_inventory:{normal:3},
  })));
  await page.reload();
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const other=await context.newPage();
  await other.goto("/");
  await expect(other.locator("#deployBtn")).toBeEnabled();
  const craft = p => p.evaluate(async()=> {
    const {api}=await import("/scr/systems/api.js");
    try {await api.craftTower("normal");return true;} catch {return false;}
  });
  // Capture a real pre-spend snapshot to simulate a tab whose localStorage
  // view has not received the first tab's commit yet (notably on WebKit).
  const beforeCraft = await page.evaluate(() => localStorage.getItem("tvz_local_player"));
  expect((await Promise.all([craft(page),craft(other)])).filter(Boolean)).toHaveLength(1);
  await other.evaluate(raw => localStorage.setItem("tvz_local_player", raw), beforeCraft);
  expect(await craft(other)).toBe(false);
  const committedWallet = await other.evaluate(() => {
    const row = JSON.parse(localStorage.getItem("tvz_local_player"));
    return [row.diamonds, row.blueprints.normal, row.tower_inventory.normal];
  });
  expect(committedWallet).toEqual([0, 0, 4]);
  const id = await page.evaluate(async()=>{
    const {api}=await import("/scr/systems/api.js");
    await api.placeTower("normal",0);
    return (await api.startWave()).encounterId;
  });
  await other.reload();
  await expect(other.locator("#deployBtn")).toBeEnabled();
  const kill = p=>p.evaluate(async id=>(await (await import("/scr/systems/api.js")).api.killZombie(0,0,id)).rewardMoney, id);
  const rewards=await Promise.all([kill(page),kill(other)]);
  expect(rewards.filter(n=>n>0)).toHaveLength(1);
  const row=await page.evaluate(()=>JSON.parse(localStorage.getItem("tvz_local_player")));
  expect([row.diamonds,row.total_zombies_killed,row.blueprints.normal||0,row.tower_inventory.normal]).toEqual([0,1,row.active_wave.earned.blueprints.normal||0,3]);
  await other.close();
});

test("farm picker previews the selected old stage and drops before issuing it", async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem("tvz_local_player", JSON.stringify({
      wave: 103, best_wave: 103, money: 100, diamonds: 8,
      placed_towers: [{type: "normal", slotIndex: 0, level: 1}],
    }));
    localStorage.setItem("tvz_mechanic_tip_armor", "1");
    localStorage.setItem("tvz_mechanic_tip_air", "1");
  });
  await page.reload();
  await page.locator("#deployBtn").click();
  await page.locator("#practiceWaveBtn").click();
  // Late stages have many groups. Portraits must wrap, not shrink into
  // single-character columns, and their quantities remain below the image.
  await page.locator("#practiceStage").fill("100");
  const cards = page.locator("#practicePicker .practice-enemy");
  const expected = await page.evaluate(async () => {
    const { waveRoster } = await import("/scr/systems/waveGenerator.js");
    return waveRoster(100).map(group => [group.key, "×" + group.count]);
  });
  expect(expected.length).toBeGreaterThan(10);
  await expect(cards).toHaveCount(expected.length);
  await expect(cards.locator("canvas")).toHaveCount(expected.length);
  for (const [key, count] of expected) {
    await expect(page.locator(`#practicePicker .practice-enemy[data-enemy="${key}"]`)).toHaveText(count);
  }
  for (const size of [{width:320,height:568},{width:1180,height:820}]) {
    await page.setViewportSize(size);
    const metrics = await cards.evaluateAll(items => ({
      rows:new Set(items.map(el=>Math.round(el.getBoundingClientRect().top))).size,
      valid:items.every(el=>{
        const b=el.getBoundingClientRect(), art=el.querySelector("canvas").getBoundingClientRect(), count=el.querySelector(".practice-enemy-count").getBoundingClientRect();
        return b.width>=44 && art.width>=34 && count.top>=art.bottom-1 && count.right<=b.right+1;
      }),
      fits:items[0].parentElement.scrollWidth<=items[0].parentElement.clientWidth+1,
    }));
    expect(metrics.rows).toBeGreaterThan(1);
    expect(metrics.valid).toBe(true);
    expect(metrics.fits).toBe(true);
  }
  await expect.poll(()=>cards.locator("canvas").evaluateAll(canvases=>canvases.every(canvas=>canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data.some((v,i)=>i%4===3&&v>128)))).toBe(true);
  // Confirm the exact selected farm stage still supplies the detail data.
  await page.locator("#practiceStage").fill("8");
  const armor = page.locator('#practicePicker .practice-enemy[data-enemy="armored_ground"]');
  await expect(armor).toHaveAccessibleName("ซอมบี้หุ้มเกราะ ×1");
  await expect(armor).toHaveText("×1");
  await armor.click();
  await expect(page.locator("#waveEnemyDetails")).toContainText("33%");
  await expect(page.locator('[data-enemy-stat="hp"]')).toHaveText("68");
  await page.locator("#closeWaveEnemyDetails").click();
  await page.locator("#startPractice").click();
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem("tvz_local_player")).active_wave?.wave)).toBe(8);
});

test("wave rewards and the anti-air preparation fit the responsive battlefield", async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  await page.evaluate(() => {
    localStorage.setItem("tvz_local_player", JSON.stringify({
      wave: 10, best_wave: 10,
      placed_towers: [{ slotIndex: 0, type: "normal", level: 3, totalInvest: 20 }],
    }));
    // A returning wave-10 player has already acknowledged the wave-8 armor tip.
    localStorage.setItem("tvz_mechanic_tip_armor", "1");
  });
  await page.reload();
  await page.locator("#deployBtn").click();
  await expect(page.locator("#wavePreviewPanel")).toBeVisible();
  await expect(page.locator("#wavePreviewLabel")).toContainText("10");

  // Hold the second start open across several animation frames. The old queue has
  // drained, but these frames must neither finish the new wave nor grant its loot.
  await page.evaluate(async () => {
    const { api } = await import("/scr/systems/api.js");
    const { state } = await import("/scr/core/state.js");
    const start = api.startWave;
    api.startWave = async () => {
      const result = await start();
      if (result.wave === 11) await new Promise(resolve => { window.resumeWaveStart = resolve; });
      return result;
    };
    const panel = document.getElementById("wavePreviewPanel");
    // The first preparation briefing is already visible at field entry.
    // Observe visibility transitions, not unrelated/repeated style writes.
    let visible = panel.style.display === "flex";
    window.briefings = visible ? [[state.wave, state.waveTimeLeft]] : [];
    window.previewDurations = [];
    let openedAt = visible ? performance.now() : undefined;
    new MutationObserver(() => {
      const next = panel.style.display === "flex";
      if (next === visible) return;
      visible = next;
      if (visible) {
        window.briefings.push([state.wave, state.waveTimeLeft]);
        openedAt = performance.now();
      } else if (openedAt !== undefined) {
        window.previewDurations.push(performance.now() - openedAt);
        openedAt = undefined;
      }
    }).observe(panel, { attributes: true, attributeFilter: ["style"] });
  });
  await page.locator("#startWaveBtn").click();
  // This scenario intentionally inspects the manual preparation path.
  await page.locator("#autoPlayBtn").click();
  async function eliminateWave(keepLast = false) {
    await page.evaluate(async keepLast => {
      const { advanceSpawns } = await import("/scr/systems/waveController.js");
      const { state } = await import("/scr/core/state.js");
      advanceSpawns(60);
      state.towers.forEach(tower => { tower.cooldown = 60; });
      state.zombies.forEach((z, i) => { if (!keepLast || i < state.zombies.length - 1) z.hp = 0; });
    }, keepLast);
  }
  await eliminateWave();
  const panel = page.locator("#wavePreviewPanel");
  const recap = page.locator("#waveRewards");
  await expect(panel).toBeVisible();
  await expect(recap).toHaveAttribute("data-reward-wave", "10");
  const fieldChest = page.locator("#fieldBossChest");
  await expect(fieldChest).toHaveAccessibleName(/คงเหลือ 1 กล่อง/);
  await fieldChest.click();
  const rewardPicker = page.getByRole("dialog", { name: "กล่องโมดูลบอส" });
  await expect(rewardPicker.locator("[data-claim]")).toHaveCount(3);
  await rewardPicker.getByRole("button", { name: "ปิด", exact: true }).click();
  await expect(fieldChest).toHaveText("1");
  await expect(recap).not.toContainText(/ฆ่าศัตรูได้|รางวัลผ่านครั้งแรก/);
  const earned = await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { loot, firstClearGold, bonus } = state.lastWaveRewards;
    return [loot.money + firstClearGold, loot.exp, loot.diamonds + bonus];
  });
  const [money, exp, diamonds] = earned.map(amount => amount.toLocaleString("en-US"));
  await expect(recap.locator(".credit .currency-value, .wave-exp, .crystals .currency-value"))
    .toHaveText([money, `+${exp} EXP`, diamonds]);
  if (test.info().project.name === "mobile") {
    const size = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 568 });
    for (const gain of await recap.locator(":scope > *").all()) {
      await expect(gain).toBeInViewport({ ratio: .99 });
    }
    await page.setViewportSize(size);
  }
  const expectedTotal = await panel.locator(".wave-preview-count").evaluateAll(counts =>
    counts.reduce((sum, el) => sum + Number(el.textContent.slice(1)), 0));
  await expect(recap).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator("#game")).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator("#startWaveBtn")).toBeVisible();
  await expect(page.locator("#waveClock")).toBeHidden();
  await page.locator("#startWaveBtn").click();
  // This scenario intentionally inspects the manual preparation path.
  await page.locator("#autoPlayBtn").click();
  await page.waitForFunction(() => window.resumeWaveStart !== undefined);
  await expect(panel).toBeHidden();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.locator("#wave")).toHaveText("11");
  expect(await page.evaluate(() => window.briefings)).toEqual([[10, null], [11, null]]);
  await page.evaluate(() => window.resumeWaveStart());
  await expect(page.locator("#zombieLeft")).toHaveText(String(expectedTotal));
  await eliminateWave(true);
  await expect(page.locator("#zombieLeft")).toHaveText("1");
  await expect(panel).toBeHidden();
  await eliminateWave();
  await expect(page.locator("#wave")).toHaveText("12");
  await expect(recap).toHaveAttribute("data-reward-wave", "11");
  await expect(recap).not.toContainText("ฆ่าศัตรูได้");
  expect(await page.evaluate(() => window.briefings)).toEqual([[10, null], [11, null], [12, null]]);

  await expect(page.locator("#mechanicTipTitle")).toHaveText("ศัตรูอากาศมาแล้ว!");
  await page.locator("#mechanicTipCloseBtn").click();
  await expect(page.locator("#mechanicTipOverlay")).toBeHidden();
  await expect(panel).toBeVisible();
  await expect(page.locator("#battleAdvisorText")).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator("#startWaveBtn")).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator("#waveRewards")).toBeInViewport({ ratio: 0.99 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(isMobile ? 320 : 1366);

  await page.locator("#startWaveBtn").click();
  // This scenario intentionally inspects the manual preparation path.
  await page.locator("#autoPlayBtn").click();
  await expect(page.locator("#waveThreat")).toBeVisible();
  await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    state.towers.forEach(tower => { tower.hp = 0; });
  });
  await expect(page.locator("#wave")).toHaveText("12");
  await expect(page.locator("#startWaveBtn")).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(page.locator("#wavePreviewLabel")).toContainText("ลองเวฟ 12 อีกครั้ง");
  const roster = await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { waveRoster, previewRoster } = await import("/scr/systems/waveGenerator.js");
    return previewRoster(waveRoster(state.wave, state.challengeSession)).map(e => [e.key, "×" + e.count]);
  });
  expect(await panel.locator(".wave-preview-item").evaluateAll(items =>
    items.map(el => [el.dataset.enemy, el.querySelector(".wave-preview-count").textContent]))).toEqual(roster);
  await expect(recap).toContainText("ป้อมแตกครบ · แพ้เวฟ 12");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("tvz_local_player")).active_wave)).toBeNull();
  expect(await page.evaluate(() => window.briefings)).toEqual([[10, null], [11, null], [12, null], [12, null]]);
});

async function seedBossModulePlayer(page, { stock = {}, offers = [
  { wave: 10, choices: ["payload", "repair", "optics"] },
  { wave: 20, choices: ["loader", "plating", "hunter"] },
] } = {}) {
  await page.evaluate(({ stock, offers }) => {
    localStorage.setItem("tvz_mechanic_tip_armor", "1");
    localStorage.setItem("tvz_mechanic_tip_air", "1");
    localStorage.setItem("tvz_local_player", JSON.stringify({
      balance_version: 1, wave: 21, best_wave: 21,
      placed_towers: [{ type: "normal", slotIndex: 0, level: 1 }, { type: "healer", slotIndex: 2, level: 1 }],
      modules: { stock, parts: 10, offers },
    }));
  }, { stock, offers });
  await page.reload();
}

test("module workshop artwork, responsive grids and canceled rewards remain usable", async ({ page }) => {
  await seedBossModulePlayer(page);
  await page.locator('[data-action="modules"]').click();
  const workshop = page.getByRole("dialog", { name: "คลังโมดูล" });
  const portraits = workshop.locator(".module-card > .module-art");
  await expect(workshop.locator(".module-summary p")).toHaveCount(0);
  await expect(workshop.getByText("ชิ้นส่วนที่มี", { exact: true })).toBeVisible();
  await expect(workshop.locator(".module-balance strong")).toHaveText("10");
  await expect(workshop.locator(".module-balance img")).toHaveAttribute("src", /\/parts\.webp$/);
  await expect(workshop.locator('[data-craft="payload"]')).toHaveText("10");
  await expect(workshop.locator('[data-craft="payload"] img')).toHaveAttribute("src", /\/parts\.webp$/);
  async function checkPhoneGrid(grids) {
    if (test.info().project.name !== "mobile") return;
    const portrait = page.viewportSize();
    for (const size of [portrait, { width: portrait.height, height: portrait.width }]) {
      await page.setViewportSize(size);
      // All siblings are measured together in layout space, even while their dialog is animating.
      const rows = await grids.evaluateAll(grids =>
        grids.map(grid => [...grid.children].map(card => ({ x: card.offsetLeft, y: card.offsetTop }))));
      for (const [first, second, third] of rows) {
        expect(second.y).toBe(first.y);
        expect(second.x).toBeGreaterThan(first.x);
        if (third) {
          expect(third.x).toBe(first.x);
          expect(third.y).toBeGreaterThan(first.y);
        }
      }
    }
    await page.setViewportSize(portrait);
  }
  await checkPhoneGrid(workshop.locator(".module-grid"));
  await expect(portraits).toHaveCount(Object.keys(MODULES).length);
  const artwork = await portraits.evaluateAll(images => Promise.all(images.map(async image => {
    await image.decode();
    return new URL(image.currentSrc).pathname.split("/").pop();
  })));
  expect(artwork.sort()).toEqual(Object.keys(MODULES).map(id => id + ".webp").sort());
  await workshop.locator("[data-craft]").last().scrollIntoViewIfNeeded();
  await expect(workshop.getByRole("button", { name: "ปิด", exact: true })).toBeInViewport({ ratio: .99 });
  expect(await workshop.locator(".module-stock").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const chest = workshop.locator("[data-boss-chest]");
  const chooser = page.getByRole("dialog", { name: "กล่องโมดูลบอส" });
  await expect(workshop.locator("[data-claim]")).toHaveCount(0);
  await expect(chest).toHaveText("2");
  await expect(chest.locator("img")).toHaveAttribute("src", /supply-crate\.webp$/);
  await chest.click();
  await checkPhoneGrid(chooser.locator(".module-choices"));
  await expect(chooser.locator(".choice-confirm")).toBeDisabled();
  await expect(chooser.locator('[data-claim="payload"] img')).toHaveAttribute("src", /payload\.webp$/);
  await chooser.locator('[data-claim="payload"]').click();
  await page.keyboard.press("Escape");
  await expect(chest).toHaveText("2");
});

test("a boss reward can be claimed, equipped, crafted and repurposed on a reloaded board", async ({ page }) => {
  // Keep the earned reward's complete persistence journey together. Workshop
  // presentation and combat locks have separate tests with their own fixtures.
  test.slow();
  await seedBossModulePlayer(page);
  await page.locator('[data-action="modules"]').click();
  const workshop = page.getByRole("dialog", { name: "คลังโมดูล" });
  const chest = workshop.locator("[data-boss-chest]");
  const chooser = page.getByRole("dialog", { name: "กล่องโมดูลบอส" });
  await expect(chest).toHaveText("2");
  await chest.click();
  await chooser.locator('[data-claim="payload"]').click();
  await chooser.locator(".choice-confirm").click();
  await expect(chest).toHaveText("1");
  await workshop.locator('[data-craft="payload"]').click();
  await workshop.locator('[data-salvage="payload"]').click();
  await expect(workshop.locator(".module-balance strong")).toHaveText("2");
  await workshop.getByRole("button", { name: "ปิด", exact: true }).click();
  await page.locator("#deployBtn").click();
  const fieldChest = page.locator("#fieldBossChest");
  await expect(fieldChest).toHaveText("1");
  await fieldChest.click();
  await expect(chooser).toContainText("บอสเวฟ 20");
  await chooser.locator('[data-claim="plating"]').click();
  await chooser.locator(".choice-confirm").click();
  await expect(fieldChest).toBeHidden();
  await selectSlot(page, 0);
  const equip = page.locator("[data-loadout]");
  const loadout = page.locator("#towerLoadout");
  await equip.click();
  await expect(page.locator("select")).toHaveCount(0);
  const payload = loadout.locator('[data-equip="payload"]');
  await payload.click();
  await expect(payload).toHaveAttribute("aria-pressed", "true");
  await loadout.locator('[data-equip="plating"]').click();
  await loadout.getByRole("button", { name: "ปิด", exact: true }).click();
  await expect(equip).toContainText("2/2");
  await page.locator('[data-mode="bossFirst"]').click();
  const formation = page.locator("#towerFormation");
  const move = page.locator('[data-formation="move"]');
  const currentSlot = formation.locator('[aria-current="location"]');
  async function assertCurrentSlot(index) {
    await expect(currentSlot).toHaveCount(1);
    await expect(currentSlot).toHaveAttribute("data-destination", String(index));
    await expect(currentSlot).toBeDisabled();
    await expect(currentSlot).toHaveAttribute("aria-pressed", "false");
    await expect(currentSlot.locator(".formation-source-label")).toHaveText("ป้อมนี้");
    await expect(currentSlot.locator(".formation-source-label")).toBeVisible();
    await expect(currentSlot).toHaveCSS("opacity", "1");
    await expect(currentSlot).toHaveCSS("border-top-color", "rgb(255, 206, 104)");
    await expect(currentSlot).toHaveCSS("background-color", "rgb(69, 53, 30)");
  }
  await move.click();
  await assertCurrentSlot(0);
  await expect(formation.locator('[data-destination="2"]')).toBeDisabled();
  await expect(formation.locator(".choice-confirm")).toBeDisabled();
  await formation.locator('[data-destination="1"]').click();
  await expect(formation.locator('[data-destination="1"]')).toHaveAttribute("aria-pressed", "true");
  await assertCurrentSlot(0);
  await formation.locator(".choice-confirm").click();
  await expect(page.getByRole("group", { name: "จัดป้อมช่อง 2" })).toBeVisible();
  await page.locator('[data-formation="swap"]').click();
  await assertCurrentSlot(1);
  await expect(formation.locator('[data-destination="0"]')).toBeDisabled();
  await formation.locator('[data-destination="2"]').click();
  await expect(formation.locator('[data-destination="2"]')).toHaveAttribute("aria-pressed", "true");
  await assertCurrentSlot(1);
  await expect(formation.locator(".choice-confirm")).toContainText("ผู้เยียวยา");
  await formation.locator(".choice-confirm").click();
  await expect(page.getByRole("group", { name: "จัดป้อมช่อง 3" })).toBeVisible();
  await page.locator('[data-formation="swap"]').click();
  await assertCurrentSlot(2);
  await formation.getByRole("button", { name: "ปิด", exact: true }).click();
  await page.reload();
  await page.locator("#deployBtn").click();
  await expect(fieldChest).toBeHidden();
  await selectSlot(page, 1);
  await expect(page.locator("#inspectTitle")).toContainText("ผู้เยียวยา");
  await page.locator("#popupCloseBtn").click();
  await selectSlot(page, 2);
  await expect(page.locator('[data-mode="bossFirst"]')).toHaveAttribute("aria-pressed", "true");
  await equip.click();
  await expect(payload).toHaveAttribute("aria-pressed", "true");
  await expect(loadout.locator('[data-equip="plating"]')).toHaveAttribute("aria-pressed", "true");
});

test("equipped modules can be repurposed in preparation and stay locked during combat", async ({ page }) => {
  test.slow();
  await seedBossModulePlayer(page, { stock: { payload: 2, plating: 1 }, offers: [] });
  await page.locator("#deployBtn").click();
  await selectSlot(page, 0);
  const equip = page.locator("[data-loadout]");
  const loadout = page.locator("#towerLoadout");
  const payload = loadout.locator('[data-equip="payload"]');
  await equip.click();
  await expect(page.locator("select")).toHaveCount(0);
  await payload.click();
  await expect(payload).toHaveAttribute("aria-pressed", "true");
  await loadout.locator('[data-remove="attack"]').click();
  await expect(payload).toHaveAttribute("aria-pressed", "false");
  await payload.click();
  await loadout.locator('[data-equip="plating"]').click();
  await loadout.locator("[data-module-workshop]").click();
  const workshop = page.getByRole("dialog", { name: "คลังโมดูล" });
  await expect(workshop.locator("[data-boss-chest]")).toBeHidden();
  await workshop.getByRole("button", { name: "ปิด", exact: true }).click();
  await loadout.getByRole("button", { name: "ปิด", exact: true }).click();
  await expect(equip).toContainText("2/2");
  await page.locator("#popupCloseBtn").click();
  await page.locator("#startWaveBtn").click();
  await selectSlot(page, 0);
  await expect(page.locator("#popupSellBtn")).toBeDisabled();
  await expect(page.locator('[data-formation="move"]')).toHaveCount(0);
  await equip.click();
  await expect(payload).toBeDisabled();
  await expect(loadout.locator("[data-remove]")).toHaveCount(0);
});

test("campaign survival has no deadline and an all-down defeat retries the same wave", async ({ page }) => {
  await page.locator("#deployBtn").click();
  await page.locator("#starterSquadBtn").click();
  await expect(page.locator("#fieldSlotKeys")).toHaveAttribute("aria-label", "ช่องป้อมบนสนาม · 3 / 10");
  await page.locator("#startWaveBtn").click();
  // Keep this survival check on the manual preparation path after defeat.
  await page.locator("#autoPlayBtn").click();
  const result = await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { advanceBattleSimulation } = await import("/scr/core/gameLoop.js");
    const { advanceSpawns } = await import("/scr/systems/waveController.js");
    // Suspend live RAF updates only in this test; manual ticks remain deterministic.
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    advanceSpawns(60);
    state.zombies.forEach(z => { z.update = () => {}; });
    state.towers.forEach(t => { t.update = () => {}; });
    for (let n = 0; n < 700; n++) advanceBattleSimulation(.1);
    return { elapsed: state.waveElapsed, outcome: state.waveOutcome, deadline: state.waveTimeLeft };
  });
  expect(result.elapsed).toBeGreaterThan(69);
  expect(result.outcome).toBe("active");
  expect(result.deadline).toBeNull();
  await expect(page.locator("#waveClock")).toBeHidden();
  await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { advanceBattleSimulation } = await import("/scr/core/gameLoop.js");
    state.towers.forEach(t => { t.hp = 0; });
    advanceBattleSimulation(.1);
  });
  await expect(page.locator("#waveRewards")).toContainText("ป้อมแตกครบ · แพ้เวฟ 1 · ป้อมพัง 3 ครั้ง");
  await expect(page.locator("#startWaveBtn")).toBeVisible();
  await expect(page.locator("#wave")).toHaveText("01");
  expect(await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    return state.towers.every(t => t.hp === t.maxHp && !t.dead && t.respawnProgress === 1 && t.rebuildAssistUsed === 0);
  })).toBe(true);
});

test("a healer shares its pulse between critical HP and reconstruction; rebuilding HP cannot prevent defeat", async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem("tvz_mechanic_tip_air", "1");
    localStorage.setItem("tvz_mechanic_tip_armor", "1");
    localStorage.setItem("tvz_local_player", JSON.stringify({
      balance_version: 2, wave: 16, best_wave: 16,
      placed_towers: [
        { type: "normal", slotIndex: 1, level: 3 },
        { type: "normal", slotIndex: 2, level: 3 },
        { type: "healer", slotIndex: 7, level: 5 },
      ],
    }));
  });
  await page.reload();
  await page.locator("#deployBtn").click();
  // Freeze only the automatic simulation, before starting the real wave.
  // A click starts an async API request; do not manually tick before it commits.
  await page.evaluate(() => Object.defineProperty(document, "hidden", { configurable: true, get: () => true }));
  await page.locator("#startWaveBtn").click();
  await expect.poll(() => page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    return !state.waveStarting && state.waveOutcome === "active" && state.spawnQueue.length > 0;
  }), { message: "The server has accepted the wave and supplied its spawn schedule" }).toBe(true);
  const pulse = await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { advanceCombatStep } = await import("/scr/systems/combatStep.js");
    const { countOperationalTowers } = await import("/scr/systems/survival.js");
    const { updateUI } = await import("/scr/ui/hud.js");
    state.zombies.forEach(z => { z.update = () => {}; });
    const [fallen, injured, healer] = state.towers;
    Object.assign(fallen, { hp: fallen.maxHp * .4, dead: true, destroying: false, waitingRespawn: false, respawnProgress: .4, rebuildAssistUsed: 0 });
    injured.hp = injured.maxHp * .2;
    injured.cooldown = 100;
    healer.cooldown = 0;
    advanceCombatStep(1 / 60);
    updateUI();
    return { hp: injured.hp / injured.maxHp, progress: fallen.respawnProgress, assisted: fallen.rebuildAssistUsed,
      healerHp: healer.maxHp, operational: countOperationalTowers(state.towers), total: state.towers.length };
  });
  expect(pulse.hp).toBeCloseTo(.295);
  expect(pulse.progress).toBeCloseTo(.4 + .1 / 60 + .12);
  expect(pulse.assisted).toBeCloseTo(.12);
  expect(pulse.healerHp).toBe(700);
  expect(pulse.operational).toBe(2);
  expect(pulse.total - pulse.operational).toBe(1);
  await expect(page.locator("#retreatWaveBtn")).toBeInViewport({ ratio: .99 });
  await selectSlot(page, 7);
  await expect(page.locator("#inspectStats")).toContainText("เติมหลอดฟื้น +12%");
  await expect(page.locator("#popupUpgradeBtn")).toBeDisabled();
  await page.locator("#popupCloseBtn").click();
  await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { advanceBattleSimulation } = await import("/scr/core/gameLoop.js");
    state.towers[1].hp = 0;
    state.towers[2].hp = 0;
    advanceBattleSimulation(.1);
  });
  await expect(page.locator("#waveRewards")).toContainText("ป้อมแตกครบ · แพ้เวฟ 16");
  await expect(page.locator("#wave")).toHaveText("16");
});

test("a support-only stalemate can retreat into repaired preparation without awarding a clear", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("tvz_local_player", JSON.stringify({
    balance_version: 2, wave: 1, best_wave: 1,
    placed_towers: [{ type: "healer", slotIndex: 2, level: 1 }],
  })));
  await page.reload();
  await page.locator("#deployBtn").click();
  await page.locator("#startWaveBtn").click();
  await expect(page.locator("#battleAdvisorText")).toContainText("ไม่มีป้อมโจมตี");
  await expect(page.locator("#waveClock")).toBeHidden();
  const counter = page.locator("#waveThreat");
  await expect(counter).toBeVisible();
  expect(await counter.evaluate(el => {
    const badge = el.getBoundingClientRect();
    const advice = document.getElementById("battleAdvisorText").getBoundingClientRect();
    return badge.left < advice.right && badge.right > advice.left && badge.top < advice.bottom && badge.bottom > advice.top;
  }), "The combat advice should leave the enemy count readable").toBe(false);
  await page.locator("#retreatWaveBtn").click();
  await page.locator("#confirmFieldExitBtn").click();
  await expect(page.locator("#waveRewards")).toContainText("ถอนกำลังจากเวฟ 1");
  await expect(page.locator("#startWaveBtn")).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("tvz_local_player")));
  expect(saved.wave).toBe(1);
  expect(saved.best_wave).toBe(1);
  expect(saved.active_wave).toBeNull();
  expect(saved.claimed_first_clears).toEqual({});
});

test("a failed result mirror exposes a retry button without paying the clear twice", async ({ page }) => {
  await page.locator("#deployBtn").click();
  await page.locator("#starterSquadBtn").click();
  await page.locator("#startWaveBtn").click();
  // Inspect the settled wallet without a subsequent automatic battle spending time.
  await page.locator("#autoPlayBtn").click();
  const committed = await page.evaluate(async () => {
    const { api } = await import("/scr/systems/api.js");
    const { completeWaveOnServer } = await import("/scr/systems/waveController.js");
    const { state } = await import("/scr/core/state.js");
    const write = Storage.prototype.setItem;
    let failMirror = true;
    Storage.prototype.setItem = function (key, value) {
      if (key === "tvz_fullsave" && failMirror) {
        failMirror = false;
        throw new Error("Simulated mirror write failure");
      }
      return write.call(this, key, value);
    };
    const complete = api.completeWave;
    window.settlementCalls = 0;
    api.completeWave = async () => { window.settlementCalls++; return complete(); };
    state.waveOutcome = "clear";
    await completeWaveOnServer();
    const row = JSON.parse(localStorage.getItem("tvz_local_player"));
    return { money: row.money, wave: row.wave };
  });
  await expect(page.locator("#fieldStatus")).toHaveText("รอบันทึกผล");
  await expect(page.locator("#fieldStatus")).toBeVisible();
  await expect(page.locator("#retryResultBtn")).toBeVisible();
  await expect(page.locator("#startWaveBtn")).toBeHidden();
  await page.locator("#retryResultBtn").click();
  await expect(page.locator("#retryResultBtn")).toBeHidden();
  await expect(page.locator("#startWaveBtn")).toBeVisible();
  await expect(page.locator("#waveRewards")).toHaveAttribute("data-reward-wave", "1");
  const final = await page.evaluate(() => {
    const row = JSON.parse(localStorage.getItem("tvz_local_player"));
    return { money: row.money, wave: row.wave, calls: window.settlementCalls };
  });
  expect(final).toEqual({ ...committed, calls: 1 });
});


test("wave enemy cards show the actual wave stats and update on the next wave", async ({ page, isMobile }) => {
  test.slow();
  await page.evaluate(() => {
    localStorage.setItem("tvz_mechanic_tip_air", "1");
    localStorage.setItem("tvz_mechanic_tip_armor", "1");
    localStorage.setItem("tvz_local_player", JSON.stringify({
      balance_version: 2, gacha_rules_version: 1, wave: 74, best_wave: 74,
      placed_towers: [{ slotIndex: 0, type: "normal", level: 1, totalInvest: 0 }],
    }));
  });
  await page.reload();
  await page.locator("#deployBtn").click();
  const board = page.locator("#game");
  await expect(board).toBeVisible();
  await expect(page.locator("#wavePreviewPanel")).toBeVisible();
  const initial = await board.boundingBox();
  expect(initial).not.toBeNull();
  const card = key => page.locator(`#wavePreviewList button[data-enemy="${key}"]`);
  const dialog = page.locator("#waveEnemyDetails");
  async function checkStats(key, wave) {
    const expected = await page.evaluate(async key => {
      const { state } = await import("/scr/core/state.js");
      const { waveRoster } = await import("/scr/systems/waveGenerator.js");
      const { zombieAttackProfile } = await import("/scr/data/zombieCombat.js");
      const group = waveRoster(state.wave, state.challengeSession).find(e => e.key === key);
      const profile = zombieAttackProfile(group.attackMode);
      const fmt = n => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
      return {
        hp: fmt(group.hp), damage: fmt(group.damage), speed: fmt(group.speed) + " หน่วย/วิ",
        armor: fmt(group.armor || 0), regen: fmt((group.regenPercent || 0) * 100) + "%",
        range: fmt(profile.range) + " หน่วย", cooldown: fmt(profile.cooldown) + " วิ",
        count: fmt(group.count) + " ตัว",
      };
    }, key);
    await card(key).scrollIntoViewIfNeeded();
    if (isMobile) await card(key).tap();
    else await card(key).click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect(dialog.locator(".wave-enemy-level")).toHaveText("ด่าน " + wave);
    for (const [stat, value] of Object.entries(expected)) {
      await expect(dialog.locator(`[data-enemy-stat="${stat}"]`)).toHaveText(value);
    }
    expect(await board.boundingBox()).toEqual(initial);
    await expect(dialog.locator(".menu-close")).toBeInViewport({ ratio: .99 });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(card(key)).toBeFocused();
    return expected;
  }
  const walker = await checkStats("ground_melee", 74);
  await checkStats("armored_ground", 74);
  await checkStats("brute_ground", 74);
  // Move to the next real roster via the existing deterministic preview path.
  await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { refreshPlanningPreview } = await import("/scr/systems/waveController.js");
    state.wave = 75;
    refreshPlanningPreview();
  });
  const next = await checkStats("ground_melee", 75);
  expect(next.hp).not.toBe(walker.hp);
  expect(next.speed).not.toBe(walker.speed);
  // Both damage values are individually checked against the actual roster
  // above. Adjacent waves can legitimately display the same rounded damage.
});


test("wave reward chips inspect exact quantities and resolve only unambiguous near taps", async ({ page, hasTouch }) => {
  await page.locator("#deployBtn").click();
  await expect(page.locator("#wavePreviewPanel")).toBeVisible();
  const recap = page.locator("#waveRewards");
  await page.evaluate(async () => {
    const { showWaveRewards } = await import("/scr/ui/wavePreviewUI.js");
    showWaveRewards({ wave: 85, loot: { money: 1823, exp: 619, diamonds: 2,
      blueprints: { normal: 4, rapid: 3 } }, moduleParts: 2, supplies: ["healer", "healer"] });
  });
  const chips = recap.locator("button[data-reward-index]");
  await expect(chips).toHaveCount(7);
  const detail = page.locator("#waveRewardDetails");
  const expected = [
    ["เหรียญ", "1,823 เหรียญ"], ["ค่าประสบการณ์", "619 EXP"], ["เพชร", "2 เพชร"],
    ["พิมพ์เขียว", "4 แผ่น"], ["พิมพ์เขียว", "3 แผ่น"], ["ผู้เยียวยา", "2 ป้อม"], ["ชิ้นส่วนโมดูล", "2 ชิ้น"],
  ];
  for (let i = 0; i < expected.length; i++) {
    const chip = chips.nth(i);
    await chip.scrollIntoViewIfNeeded();
    if (hasTouch) await chip.tap(); else await chip.click();
    await expect(detail).toBeVisible();
    await expect(detail.locator("h2")).toContainText(expected[i][0]);
    await expect(detail.locator("[data-reward-count]")).toHaveText(expected[i][1]);
    await detail.getByRole("button", { name: "ปิด", exact: true }).click();
    await expect(detail).toHaveCount(0);
  }
  // A small miss inside a gap resolves to the nearest visible button. Use
  // known spacing for this behavioral check independently of device wrapping.
  await recap.evaluate(el => {
    el.style.columnGap = "12px";
    el.scrollTop = 0;
    const button = el.querySelector("button"), box = button.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1,
      clientX: box.right + 2, clientY: (box.top + box.bottom) / 2 }));
  });
  await expect(detail.locator("[data-reward-count]")).toHaveText("1,823 เหรียญ");
  await detail.getByRole("button", { name: "ปิด", exact: true }).click();
  await recap.evaluate(el => {
    const button = el.querySelector("button"), box = button.getBoundingClientRect();
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1,
      clientX: box.left, clientY: box.top }));
    button.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1,
      clientX: box.left, clientY: box.top + 30 }));
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  });
  await expect(detail).toHaveCount(0);
  await page.evaluate(async () => {
    const { showWaveDefeat } = await import("/scr/ui/wavePreviewUI.js");
    showWaveDefeat({ wave: 85, deaths: 10, loot: { money: 20, blueprints: { normal: 1 } } });
  });
  await expect(recap).toContainText("แพ้เวฟ 85");
  await recap.locator(".banked-loot button").last().click();
  await expect(detail.locator("[data-reward-count]")).toHaveText("1 แผ่น");
  await detail.getByRole("button", { name: "ปิด", exact: true }).click();
});
