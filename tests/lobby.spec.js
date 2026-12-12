import { test, expect } from "@playwright/test";
import { selectFirstSlot } from "./slotPicker.js";
import { CANONICAL_ORIGIN } from "../assets/content-loader/trust.js";
import { STARTUP_ASSETS, STARTUP_ASSET_VERSION } from "../assets/content-loader/startupCatalog.js";
import { STARTUP_PREVIEWS } from "../server/startupPreviews.generated.js";

test("the game link has a public preview card before JavaScript starts", async ({ page, request }) => {
  const response = await request.get("/");
  const meta = await page.evaluate(html => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return Object.fromEntries([...doc.head.querySelectorAll("meta[property], meta[name]")]
      .map(element => [element.getAttribute("property") || element.name, element.content]));
  }, await response.text());
  expect(meta["og:url"]).toBe(CANONICAL_ORIGIN + "/");
  expect(meta["og:title"]).toContain("Zombies vs Towers");
  expect(meta["twitter:card"]).toBe("summary_large_image");
  expect(meta["twitter:image"]).toBe(meta["og:image"]);
  const image = new URL(meta["og:image"]);
  expect(image.origin).toBe(CANONICAL_ORIGIN);
  const cover = await page.goto(image.pathname);
  expect(cover.status()).toBe(200);
  expect(cover.headers()["content-type"]).toBe(meta["og:image:type"]);
  await expect(page.locator("img")).toHaveJSProperty("naturalWidth", Number(meta["og:image:width"]));
  await expect(page.locator("img")).toHaveJSProperty("naturalHeight", Number(meta["og:image:height"]));
});

test("festival links show the selected inline preview and matching versioned artwork before startup", async ({ page }) => {
  await page.route("**/assets/content-loader/bootstrap.js", route => route.fulfill({ contentType: "text/javascript", body: "" }));
  const requested = new Set();
  page.on("request", req => {
    const url = new URL(req.url());
    if (url.pathname.startsWith("/assets/content-loader/") && req.resourceType() === "image") requested.add(url.pathname + url.search);
  });
  for (const theme of ["christmas", "songkran", "loy-krathong", "lunar-new-year", "halloween"]) {
    requested.clear();
    const artwork = "/assets/content-loader/festivals/" + theme;
    const coverUrl = artwork + ".webp?v=" + STARTUP_ASSETS[artwork + ".webp"].sha256;
    await page.goto("/?theme=" + theme);
    await expect(page.locator("#contentGate")).toHaveAttribute("data-festival", theme);
    await expect(page.locator("#contentGate")).toHaveAttribute("data-startup-view", "preview");
    const preview = page.locator("#startupPreview");
    await expect(preview).toBeInViewport();
    await expect(preview).toHaveAttribute("src", STARTUP_PREVIEWS[theme]);
    await expect(preview).toHaveJSProperty("naturalWidth", 200);
    await expect(preview).toHaveJSProperty("naturalHeight", 105);
    await expect(page.locator(".content-loader-panel")).toBeHidden();
    const cover = page.locator(".content-loader-cover img");
    await expect(cover).toBeHidden();
    await expect(cover).toHaveAttribute("src", coverUrl);
    await expect(page.locator("#seasonalCoverPreload")).toHaveAttribute("href", coverUrl);
    await expect(cover).toHaveJSProperty("naturalWidth", 720);
    await expect(cover).toHaveJSProperty("naturalHeight", 378);
    expect([...requested].filter(path => new URL(path, CANONICAL_ORIGIN).pathname.endsWith(".webp"))).toEqual([coverUrl]);
    // Browsers may also request the favicon/touch/install icons. Every such
    // optional image must still belong to this theme and use its exact hash.
    for (const path of requested) {
      const url = new URL(path, CANONICAL_ORIGIN), asset = STARTUP_ASSETS[url.pathname];
      expect(asset?.theme).toBe(theme);
      expect(url.search).toBe("?v=" + asset.sha256);
    }
    const card = await page.locator('meta[property="og:image"]').getAttribute("content");
    expect(card).toBe(CANONICAL_ORIGIN + artwork + ".jpg?v=" + STARTUP_ASSET_VERSION);
    await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute("content", card);
    const size = await page.evaluate(async url => {
      const img = new Image();
      const address = new URL(url);
      img.src = address.pathname + address.search;
      await img.decode();
      return [img.naturalWidth, img.naturalHeight];
    }, card);
    expect(size).toEqual([1200, 630]);
  }
});

test("the base profile fits the tablet browser while its toolbars resize and the device rotates", async ({ page, browserName, isMobile }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 740 });
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("tvz_local_player", JSON.stringify({
    name: "Player", level: 6, exp: 41, money: 3858, diamonds: 180,
    best_wave: 31, total_zombies_killed: 298, total_play_time: 758, total_money_earned: 5070,
  })));
  await page.reload();
  await page.locator(".topnav [data-action=profile]").click();
  const profile = page.locator("#profilePage");
  await expect(profile.locator("#profileKill")).toHaveText("298");
  const badge = profile.locator("#openRankInsigniaBtn");
  await expect(badge).toHaveAccessibleName("ดูยศทั้งหมด · สิบตรี 2 ดาวทอง");
  await expect(badge.getByRole("img", { name: "สิบตรี", exact: true })).toHaveCount(1);
  await expect(badge.locator("img").first()).toHaveJSProperty("naturalWidth", 48);
  await expect(profile.locator(".profile-identity")).not.toContainText(/สิบตรี|ขั้นถัดไป|เลเวล|EXP/);
  await expect(profile.getByRole("button", { name: "โหมดท้าทาย" })).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);

  for (const [width, height] of [[1280, 740], [1280, 610], [1194, 689], [1024, 590], [834, 1050], [390, 640], [568, 320], [280, 320]]) {
    await page.setViewportSize({ width, height });
    if (browserName === "chromium" && isMobile) {
      const input = await page.context().newCDPSession(page);
      const x = Math.floor(width / 2);
      await input.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: height - 36 }] });
      await input.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: 82 }] });
      await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await input.detach();
    } else if (!isMobile) {
      await page.mouse.move(width / 2, height / 2);
      await page.mouse.wheel(0, 700);
    }
    const result = await profile.evaluate(async el => {
      el.scrollTop = 1000;
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const bounds = el.getBoundingClientRect();
      const cut = [...el.querySelectorAll("button, dt, dd, .profile-rank-button img, .profile-rank-button .rank-stars")].filter(control => {
        const box = control.getBoundingClientRect();
        return !box.width || box.left < bounds.left - 1 || box.right > bounds.right + 1 ||
          box.top < bounds.top - 1 || box.bottom > Math.min(bounds.bottom, visualViewport.height) + 1;
      }).map(control => control.id || control.tagName);
      return { cut, scroll: [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight, el.scrollTop, scrollY] };
    });
    expect(result, `${width}×${height}`).toEqual({ cut: [], scroll: [0, 0, 0, 0] });
  }
});

test("the cover shows just the earned insignia and its stars, and opens the rank catalog", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("tvz_local_player", JSON.stringify({ level: 31, exp: 3099 })));
  await page.reload();
  await page.getByRole("button", { name: "โปรไฟล์ผู้เล่น", exact: true }).click();
  const profile = page.locator("#profilePage");
  const catalog = page.getByRole("dialog", { name: "ยศทั้งหมด" });
  const badge = profile.locator("#openRankInsigniaBtn");
  await expect(badge).toHaveAccessibleName("ดูยศทั้งหมด · ร้อยโท 2 ดาวทอง");
  await expect(badge.locator(".rank-badge")).toHaveCount(1);
  await expect(badge.locator(".rank-stars")).toHaveAccessibleName("2 ดาวทอง");
  await expect(badge.locator(".rank-stars--gold")).toHaveCSS("image-rendering", "pixelated");
  await expect(badge.locator(".i-arrow")).toHaveCount(0);
  for (const [width, height] of [[834, 1050], [390, 640], [280, 320], [568, 320]]) {
    await page.setViewportSize({ width, height });
    await badge.click();
    await expect(catalog).toBeVisible();
    await expect(catalog.locator(".rank-catalog-card")).toHaveCount(71);
    await expect(catalog.locator('[data-rank-status="current"]')).toContainText("ร้อยโท");
    await expect(catalog.locator('[data-rank-status="unlocked"]')).toHaveCount(19);
    await expect(catalog.locator('[data-rank-status="locked"]')).toHaveCount(51);
    await expect(catalog.locator(".rank-catalog-next")).toHaveText("ขั้นถัดไป ร้อยโท 3 ดาวทอง · ต้องการอีก 3,386 EXP");
    await catalog.locator(".rank-catalog-card").last().scrollIntoViewIfNeeded();
    await expect(catalog.locator(".rank-catalog-card").last()).toContainText("จอมพล");
    await expect.poll(() => catalog.locator(".rank-catalog-card img").evaluateAll(images => images.every(img => img.naturalWidth > 0))).toBe(true);
    await expect(catalog.locator("#closePlayerRankBtn")).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(catalog).toHaveCount(0);
    await expect(badge).toBeFocused();
  }
  await profile.locator("#openRankInsigniaBtn").click();
  await expect(catalog).toBeVisible();
  await catalog.locator("#closePlayerRankBtn").click();
  await expect(profile.locator("#openRankInsigniaBtn")).toBeFocused();
  await expect(profile).toBeVisible();

  await page.evaluate(() => localStorage.setItem("tvz_local_player", JSON.stringify({ level: 210, exp: 457 })));
  await page.reload();
  await page.getByRole("button", { name: "โปรไฟล์ผู้เล่น", exact: true }).click();
  await expect(badge).toHaveAccessibleName("ดูยศทั้งหมด · จอมพล 3 ดาวรุ้งติดปีก");
  await expect(badge.locator(".rank-badge")).toHaveCount(1);
  await expect(badge.locator(".i-arrow")).toHaveCount(0);
  await expect(badge.locator(".rank-stars--rainbow")).toHaveAccessibleName("3 ดาวรุ้งติดปีก");
  await expect(badge.locator(".rank-stars--gold")).toHaveCount(0);
  await expect(profile.getByRole("progressbar")).toHaveCount(0);
  await profile.locator("#openRankInsigniaBtn").click();
  await expect(catalog.locator(".rank-catalog-summary")).toContainText("2,194,892 EXP สะสม");
  await expect(catalog.locator(".rank-catalog-card").last()).toHaveAttribute("aria-current", "true");
  await expect(catalog.locator(".rank-catalog-next")).toHaveText("คุณได้รับยศสูงสุดแล้ว");
});

test("a challenge borrows towers only after campaign retreat and confirms early exit", async ({ page }) => {
  // This full challenge lifecycle verifies restoration of the settled campaign.
  // Keep assertion timeouts unchanged; allow slower WebKit CI to finish the journey.
  test.slow();
  page.on("pageerror", error => { throw error; });
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("tvz_mechanic_tip_air", "1");
    localStorage.setItem("tvz_mechanic_tip_armor", "1");
    localStorage.setItem("tvz_local_player", JSON.stringify({
      wave: 34, best_wave: 51, money: 5000, diamonds: 85, tower_inventory: { coil: 3 },
      challenge_progress: { no_upgrade: 24 },
      placed_towers: [{ slotIndex: 0, type: "rapid", level: 4 }, { slotIndex: 1, type: "normal", level: 2 }],
    }));
  });
  await page.reload();
  await page.locator("#deployBtn").click();
  await page.locator("#startWaveBtn").click();
  await expect(page.locator("#waveThreat")).toBeVisible();
  await page.locator("#fieldReturn").click();
  await expect(page.locator("#fieldExitConfirm")).toContainText("ถอนกำลัง");
  await page.locator("#confirmFieldExitBtn").click();
  await expect(page.locator("#baseView")).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("tvz_local_player")).active_wave)).toBeNull();
  const paused = () => page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    return [localStorage.getItem("tvz_local_player"), state.waveTimeLeft, state.spawnElapsed,
      state.zombiesPendingSpawn, state.zombies.map(z => [z.x, z.y, z.hp])];
  });
  const before = await paused();
  const start = page.locator("#openChallengeBtn");
  const chooser = page.getByRole("dialog", { name: "โหมดท้าทาย" });
  await start.click();
  await chooser.getByRole("button", { name: "ปิด" }).click();
  await start.click();
  await expect(chooser.locator("#challengeList")).not.toContainText(/×8|ผ่านแล้ว|ผ่านเลเวลนี้เพื่อไปเลเวล/);
  await chooser.getByRole("button", { name: "เล่น No Upgrade เลเวล 25" }).click();
  await expect(chooser).toBeHidden();
  await expect(page.locator("#mode")).toHaveText("#0");
  await expect(page.locator("#wave")).toHaveText("25");
  await expect(page.locator("#fieldSlotKeys")).toHaveAttribute("aria-label", "ช่องป้อมบนสนาม · 0 / 10");
  await expect(page.locator("#startWaveBtn")).toBeDisabled();
  await selectFirstSlot(page);
  await page.locator("#towerList button").first().click();
  await selectFirstSlot(page);
  await expect(page.locator("#popupUpgradeBtn")).toBeDisabled();
  // The lifecycle assertion is about the No Upgrade rule, not the opening
  // transform. Under CI load, popupIn can finish between pointer-down and
  // pointer-up and move the close target away from an otherwise valid click.
  await expect.poll(() => page.locator("#towerInspectPopup .tower-inspect-panel").evaluate(panel =>
    panel.getAnimations().some(animation => animation.pending || animation.playState === "running"))).toBe(false);
  await expect(page.locator("#appShell")).toHaveJSProperty("inert", true);
  await page.locator("#popupCloseBtn").click();
  await expect(page.locator("#towerInspectPopup")).toBeHidden();
  await expect(page.locator("#appShell")).toHaveJSProperty("inert", false);
  await page.locator("#startWaveBtn").click();
  await page.getByRole("button", { name: "ออกจากชาเลนจ์" }).click();
  await expect(page.locator("#fieldExitConfirm")).toContainText("จบการท้าทาย");
  await page.locator("#confirmFieldExitBtn").click();
  await expect(page.locator("#baseView")).toBeVisible();
  await expect(chooser.locator(".mission-result")).toContainText("ยังไม่ได้รับรางวัลในรอบนี้");
  await expect(chooser.locator(".mission-result")).toContainText("จบการท้าทายด้วยตนเอง");
  await chooser.getByRole("button", { name: "ปิด" }).click();
  expect(await paused()).toEqual(before);
  await page.locator("#deployBtn").click();
  await expect(page.locator("#wave")).toHaveText("34");
  await expect(page.locator("#mode")).toBeEmpty();
  await expect(page.locator("#waveThreat")).toBeHidden();
  await expect(page.locator("#wavePreviewPanel")).toBeVisible();
  await expect(page.locator("#startWaveBtn")).toBeVisible();
});

test("One Tower allows one owned tower, including a spare Evo, and reload starts a fresh attempt", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("tvz_local_player", JSON.stringify({
    diamonds: 200, tower_inventory: { normal: 2, diamond_cannon_evo1: 1 },
    placed_towers: [{ slotIndex: 3, type: "diamond_cannon_evo1", level: 5, totalInvest: 160 }],
  })));
  await page.reload();
  const start = page.locator("#openChallengeBtn");
  const chooser = page.getByRole("dialog", { name: "โหมดท้าทาย" });
  await start.click();
  await chooser.getByRole("button", { name: /เล่น One Tower/ }).click();
  await selectFirstSlot(page);
  await page.locator("#towerList").getByRole("button", { name: /ปืนใหญ่เพชร Evo 1/ }).click();
  await expect(page.locator("#fieldSlotKeys")).toHaveAttribute("aria-label", "ช่องป้อมบนสนาม · 1 / 1");
  await expect(page.locator("#quickBuildBtn, #slotPicker")).toHaveCount(0);
  await page.locator("#game").click({ position: await page.locator("#game").evaluate(canvas => ({x: canvas.clientWidth * 130 / 400, y: canvas.clientHeight * 640 / 775})) });
  await expect(page.locator("#towerPopup")).toBeHidden();
  await expect(page.locator("#fieldSlotKeys button:disabled")).toHaveCount(9);
  await selectFirstSlot(page);
  await expect(page.locator("#inspectTitle")).toContainText("Evo 1");
  await expect(page.locator("#inspectTitle")).toContainText("Lv.1 /");
  await expect(page.locator("#popupUpgradeBtn")).toBeDisabled();
  await expect(page.locator(".field-wallet .i-challenge-gem")).toBeVisible();
  await expect(page.locator(".inspect-wallet .i-challenge-coin")).toBeVisible();
  await expect(page.locator(".inspect-wallet .i-challenge-gem")).toBeVisible();
  await expect(page.locator("#inspectMoney")).toHaveText(await page.locator("#fieldMoney").textContent());
  await expect(page.locator("#inspectDiamonds")).toHaveText(await page.locator("#fieldDiamonds").textContent());
  await expect(page.locator(".upgrade-price, #popupUpgradeBtn, #popupShortfall").locator(".i-challenge-coin")).toHaveCount(3);
  await expect(page.locator("#popupShortfall")).toContainText("1,525 เหรียญท้าทาย");
  await page.reload();
  await start.click();
  await chooser.getByRole("button", { name: /เล่น One Tower/ }).click();
  await expect(page.locator("#fieldSlotKeys")).toHaveAttribute("aria-label", "ช่องป้อมบนสนาม · 0 / 1");
  await expect(page.locator("#wave")).toHaveText("01");
});

test("challenge levels continue past ten, bank rewards and resume the checkpoint", async ({ page }) => {
  await page.goto("/");
  await page.locator("#openChallengeBtn").click();
  const chooser = page.getByRole("dialog", { name: "โหมดท้าทาย" });
  await chooser.getByRole("button", { name: /เล่น Speedrun/ }).click();
  await selectFirstSlot(page);
  await page.locator("#towerList button").first().click();
  await selectFirstSlot(page);
  await expect(page.locator(".upgrade-price .i-challenge-coin")).toBeVisible();
  await expect(page.locator("#popupUpgradeBtn")).toContainText("10 เหรียญท้าทาย");
  await page.locator("#popupUpgradeBtn").click();
  await expect(page.locator("#inspectMoney")).toHaveText("90");
  await page.locator("#popupCloseBtn").click();
  await expect(page.locator("#fieldMoney")).toHaveText("90");
  await page.locator("#startWaveBtn").click();
  await expect(page.locator("#waveThreat")).toBeVisible();
  await page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    const { completeWaveOnServer, spawnWave, cancelAutoPlay } = await import("/scr/systems/waveController.js");
    // Isolate a completed combat outcome in the test, then exercise the real
    // settlement, reward bank, next-wave and checkpoint logic. No debug mode.
    cancelAutoPlay();
    for (let n = 0; n < 12; n++) {
      if (state.waveOutcome !== "active") throw new Error("Expected an active challenge wave");
      state.waveOutcome = "clear";
      await completeWaveOnServer();
      if (state.wave !== n + 2 || !state.planning || state.settlementError) {
        throw new Error("Challenge settlement did not advance to level " + (n + 2));
      }
      if (n < 11) await spawnWave();
    }
  });
  await expect(chooser).toBeHidden();
  await expect(page.locator("#wave")).toHaveText("13");
  await expect(page.locator("#mode")).toHaveText("#12");
  await page.getByRole("button", { name: "ออกจากชาเลนจ์" }).click();
  await expect(page.locator("#fieldExitConfirm")).toContainText("จบการท้าทาย");
  await page.locator("#confirmFieldExitBtn").click();
  const bank = await page.evaluate(async () => {
    const { getChallengeDefinition } = await import("/scr/data/challenges.js");
    const row = JSON.parse(localStorage.getItem("tvz_local_player"));
    let money = 100, diamonds = 3;
    for (let n = 1; n <= 12; n++) {
      const definition = getChallengeDefinition("speedrun", n);
      money += definition.rewardMoney;
      diamonds += definition.rewardDiamonds;
    }
    return { actual: [row.money, row.diamonds, row.challenge_progress.speedrun], expected: [money, diamonds, 12] };
  });
  expect(bank.actual).toEqual(bank.expected);
  const summary = chooser.locator(".mission-result");
  await expect(summary).toContainText("ผ่านรอบนี้ 12 เลเวล");
  await expect(summary.locator(".credit .currency-value")).toHaveText((bank.expected[0] - 100).toLocaleString("en-US"));
  await expect(summary.locator(".crystals .currency-value")).toHaveText(String(bank.expected[1] - 3));
  await page.reload();
  await page.locator("#openChallengeBtn").click();
  await expect(chooser.locator(".mission-record").last()).toContainText("เลเวล 12");
  await expect(chooser.getByRole("button", { name: "เล่น One Tower เลเวล 1" })).toBeVisible();
  await chooser.getByRole("button", { name: "เล่น Speedrun เลเวล 13" }).click();
  await expect(page.locator("#wave")).toHaveText("13");
  await expect(page.locator("#fieldSlotKeys")).toHaveAttribute("aria-label", "ช่องป้อมบนสนาม · 0 / 10");
});

test("the arena timer ends Speedrun mid-wave without retreating the campaign", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("tvz_local_player", JSON.stringify({
    wave: 7, best_wave: 9, challenge_progress: { speedrun: 24 },
  })));
  await page.reload();
  await page.locator("#openChallengeBtn").click();
  const chooser = page.getByRole("dialog", { name: "โหมดท้าทาย" });
  await chooser.getByRole("button", { name: "เล่น Speedrun เลเวล 25" }).click();
  await expect(page.locator("#waveClock")).toBeVisible();
  await expect(page.locator("#time")).toHaveText("45");
  await selectFirstSlot(page);
  await page.locator("#towerList button").first().click();
  await page.locator("#startWaveBtn").click();
  // Page-lock registration precedes the start transaction. Inject elapsed
  // time only after the acknowledged wave has established its deadline.
  await expect.poll(() => page.evaluate(async () => {
    const { state } = await import("/scr/core/state.js");
    return !state.waveStarting && state.waveOutcome === "active" &&
      state.challengeSession?.id === "speedrun" &&
      Number.isFinite(state.challengeSession.waveDeadline);
  })).toBe(true);
  await page.evaluate(async () => {
    const { recordPlayTime } = await import("/scr/core/playTime.js");
    for (let n = 0; n < 3; n++) recordPlayTime(15);
  });
  await expect(chooser.locator(".mission-result")).toContainText("หมดเวลาภารกิจ");
  await chooser.getByRole("button", { name: "ปิด" }).click();
  await page.locator("#deployBtn").click();
  await expect(page.locator("#wave")).toHaveText("07");
});

test("the first visible lobby contains decoded artwork and a broken cover can be retried", async ({ page }) => {
  let releaseCover;
  const slowCover = new Promise(resolve => { releaseCover = resolve; });
  let attempt = 0;
  await page.route("**/assets/art/outpost.webp", async route => {
    if (++attempt === 1) {
      await slowCover;
      return route.fulfill({ contentType: "image/webp", body: "broken cover" });
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    function firstLobbyFrame() {
      const shell = document.getElementById("appShell");
      if (!shell || shell.hasAttribute("data-content-await")) return requestAnimationFrame(firstLobbyFrame);
      const cards = [...document.querySelectorAll("[data-operation-art]")];
      window.firstLobbyImages = cards.length === 3 && cards.every(img => img.complete && img.naturalWidth > 0);
    }
    requestAnimationFrame(firstLobbyFrame);
  });
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const gate = page.locator("#contentGate");
    await expect(gate).toHaveAttribute("data-phase", "scene");
    await expect(page.locator("#appShell")).toBeHidden();
    await expect(page.locator("#deployBtn")).toBeHidden();
    releaseCover();
    await expect(gate).toHaveAttribute("data-phase", "error");
    await expect(page.locator("#appShell")).toBeHidden();
    await page.locator("#contentRetry").click();
    await expect(page.locator("#baseHero")).toBeVisible();
    await expect(gate).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.firstLobbyImages)).toBe(true);
  } finally { releaseCover(); }
});

test("deploy waits for the decoded battlefield and reveals a painted first frame", async ({ page }) => {
  let releaseArtwork;
  const artworkGate = new Promise(resolve => { releaseArtwork = resolve; });
  let artworkRequested;
  const requested = new Promise(resolve => { artworkRequested = resolve; });
  await page.route("**/assets/art/battlefield.webp", async route => {
    artworkRequested();
    await artworkGate;
    await route.continue();
  });

  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const deploy = page.locator("#deployBtn");
    await expect(deploy).toBeEnabled();
    // The request must start from the lobby, before the player clicks.
    await requested;
    await page.evaluate(() => {
      const battle = document.getElementById("battleView");
      const canvas = document.getElementById("game");
      const observer = new MutationObserver(() => {
        if (battle.hidden) return;
        observer.disconnect();
        window.firstBattlePixels = Array.from(canvas.getContext("2d").getImageData(0, 0, 400, 320).data);
      });
      observer.observe(battle, { attributes: true, attributeFilter: ["hidden"] });
    });
    await deploy.click();
    await expect(deploy).toHaveAttribute("aria-busy", "true");
    await expect(deploy).toContainText("กำลังโหลดสนามรบ");
    await expect(page.locator("#baseView")).toBeVisible();
    await expect(page.locator("#battleView")).toBeHidden();
    const preview = page.locator("#wavePreviewList canvas").first();
    await expect(preview).toBeHidden();
    releaseArtwork();
    await expect(page.locator("#battleView")).toBeVisible();
    await expect(preview).toBeVisible();
    const matches = await page.evaluate(async () => {
      const image = new Image();
      image.src = new URL("assets/art/battlefield.webp", document.baseURI).href;
      await image.decode();
      const reference = document.createElement("canvas");
      reference.width = 400;
      reference.height = 775;
      const ctx = reference.getContext("2d");
      ctx.drawImage(image, 0, 0, 400, 775);
      const expected = ctx.getImageData(0, 0, 400, 320).data;
      return expected.every((value, i) => value === window.firstBattlePixels?.[i]);
    });
    expect(matches).toBe(true);
    await expect(page.locator("#game")).toBeVisible();
    await expect(page.locator("#startWaveBtn")).toBeDisabled();
  } finally {
    releaseArtwork();
  }
});

test("the selected map matches the picker, lobby artwork and playable field after switching and reloading", async ({ page }) => {
  test.slow();
  await checkMapArtwork(page, [
    ["lava", "-lava", "ฐานปล่องลาวา"], ["forest", "-forest", "ฐานป่าดิบชื้น"],
    ["Songkran", "-songkran", "ท่าน้ำสงกรานต์"], ["default", "", "ฐานป่าสน"],
  ]);
});

test("festival map previews match the equipped lobby and battlefield after switching and reloading", async ({ page }) => {
  test.slow();
  await checkMapArtwork(page, [
    ["loy-krathong", "-loy-krathong", "ท่าน้ำลอยกระทง"], ["lunar-new-year", "-lunar-new-year", "ย่านโคมตรุษจีน"],
    ["halloween", "-halloween", "คืนฮาโลวีน"], ["christmas", "-christmas", "หมู่บ้านคริสต์มาส"],
  ]);
});

async function checkMapArtwork(page, themes) {
  await page.goto("/");
  const hero = page.locator("#baseHero");
  const location = page.locator("#mapLocation");
  await expect(location).toHaveText("ฐานป่าสน");
  for (const [id, suffix, name] of themes) {
    await page.locator(".base-footer [data-action=profile]").click();
    await page.locator("#openMapThemeBtn").click();
    const card = page.locator(`#mapThemeList [data-theme="${id}"]`);
    await expect(card.locator(".map-theme-name")).toHaveText(name);
    const cover = await card.locator("img").evaluate(async img => { await img.decode(); return img.src; });
    expect(cover.endsWith(`/outpost${suffix}.webp`)).toBe(true);
    const previous = await location.textContent();
    await page.locator('.map-preview [data-preview="field"]').click();
    const preview = await card.locator("img").evaluate(async img => {
      await img.decode();
      return [new URL(img.src).pathname, img.naturalWidth, img.naturalHeight];
    });
    expect(preview).toEqual([`/assets/art/battlefield${suffix}.webp`, 400, 775]);
    await expect(location).toHaveText(previous);
    await card.click();
    await expect(card).toHaveAttribute("aria-pressed", "true");
    await expect(card.locator("img")).toHaveAttribute("src", new RegExp(`battlefield${suffix}\\.webp$`));
    await page.locator('.map-preview [data-preview="cover"]').click();
    await page.locator("#closeMapThemeBtn").click();
    await page.locator("#closeProfileBtn").click();
    if (id === "Songkran" || id === "christmas") await page.reload();
    await expect(location).toBeVisible();
    await expect(location).toHaveText(name);
    await expect(hero).toHaveCSS("background-image", `url("${cover}")`);
    const operationArt = await page.locator(".op-art img").evaluateAll(async images =>
      Promise.all(images.map(async img => { await img.decode(); return img.src.split("/").pop(); })));
    const gearSuffix = id === "Songkran" ? "-songkran" : "";
    expect(operationArt).toEqual(["supply-crate", "field-radio", "power-core"].map(item => item + gearSuffix + ".webp"));
    await page.locator("#deployBtn").click();
    await expect(page.locator("#battleView")).toBeVisible();
    const matches = await page.locator("#game").evaluate(async (field, suffix) => {
      const reference = document.createElement("canvas");
      reference.width = field.width;
      reference.height = field.height;
      const img = new Image();
      img.src = `/assets/art/battlefield${suffix}.webp`;
      await img.decode();
      const ctx = reference.getContext("2d");
      ctx.drawImage(img, 0, 0, field.width, field.height);
      const expected = ctx.getImageData(0, 0, field.width, 32).data;
      const actual = field.getContext("2d").getImageData(0, 0, field.width, 32).data;
      return expected.every((byte, i) => byte === actual[i]);
    }, suffix);
    expect(matches, name).toBe(true);
    await page.locator("#fieldReturn").click();
  }
}

test("failed battlefield artwork still allows a playable fallback map", async ({ page }) => {
  await page.route("**/assets/art/battlefield.webp", route => route.abort());
  await page.goto("/");
  await page.locator("#deployBtn").click();
  await expect(page.locator("#battleView")).toBeVisible();
  const hasLane = await page.locator("#game").evaluate(canvas => {
    const ctx = canvas.getContext("2d");
    const edge = ctx.getImageData(10, 100, 1, 1).data;
    const lane = ctx.getImageData(150, 100, 1, 1).data;
    return edge[3] === 255 && lane[3] === 255 && edge[0] !== lane[0];
  });
  expect(hasLane).toBe(true);
  await expect(page.locator("#fieldSlotKeys button").first()).toBeEnabled();
});

test("Prestige unlocks the compact 1x/2x field control in campaign and challenges, persisted across reload", async ({ page }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    if (localStorage.getItem("tvz_prestige_fixture")) return;
    localStorage.setItem("tvz_prestige_fixture", "1");
    localStorage.setItem("tvz_mechanic_tip_air", "1");
    localStorage.setItem("tvz_mechanic_tip_armor", "1");
    localStorage.setItem("tvz_local_player", JSON.stringify({
      balance_version: 2, gacha_rules_version: 1, wave: 100, best_wave: 100, run_best_wave: 100,
      prestige_level: 0, tower_inventory: { normal: 3 },
    }));
  });
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await page.locator("#deployBtn").click();
  const speed = page.locator("#battleSpeedBtn");
  await expect(speed).toBeHidden();
  await page.locator("#fieldReturn").click();
  await expect(page.locator("#baseView")).toBeVisible();
  // The compact layout exposes the profile in the footer instead of the
  // desktop top navigation. Use whichever real control is visible.
  await page.locator('.topnav [data-action=profile]:visible, .base-footer [data-action=profile]:visible').first().click();
  await page.locator("#openPrestigeBtn").click();
  await expect(page.locator("#confirmPrestigeBtn")).toBeEnabled();
  await expect(page.locator("#prestigeConfirmPage")).toContainText("×2");
  await page.locator("#confirmPrestigeBtn").click();
  await expect(page.locator("#baseView")).toBeVisible();
  await page.locator("#deployBtn").click();
  await expect(page.locator("#wave")).toHaveText("01");
  await expect(speed).toHaveText("×1");
  await speed.click();
  await expect(speed).toHaveText("×2");
  await expect(speed).toHaveAttribute("aria-pressed", "true");
  for (const [width, height] of [[1180, 682], [820, 1024], [390, 844], [320, 568], [844, 390], [280, 320]]) {
    await page.setViewportSize({ width, height });
    await expect(speed).toBeInViewport({ ratio: .99 });
    await expect(page.locator("#game")).toBeInViewport({ ratio: .99 });
    const board = await page.locator("#game").boundingBox();
    expect(board.width / board.height, `canvas aspect at ${width}×${height}`).toBeCloseTo(400 / 775, 3);
    const loot = await page.locator("#fieldLoot").boundingBox();
    expect(loot.width).toBeCloseTo(board.width, 2);
    expect(loot.height).toBeCloseTo(board.height, 2);
    expect(loot.x).toBeCloseTo(board.x, 0);
    expect(loot.y).toBeCloseTo(board.y, 0);
    expect(await page.locator("#game").evaluate(el => [el.width, el.height])).toEqual([400, 775]);
    expect(await page.evaluate(() => {
      const root = document.scrollingElement;
      return [root.scrollWidth, root.scrollHeight, scrollX, scrollY];
    })).toEqual([width, height, 0, 0]);
  }
  await page.setViewportSize({ width: 820, height: 1024 });
  await page.locator("#fieldReturn").click();
  await page.locator("#openChallengeBtn").click();
  await page.locator('[data-play="speedrun"]').click();
  await expect(page.locator("body")).toHaveAttribute("data-mode", "challenge");
  await expect(speed).toHaveText("×2");
  await speed.click();
  await expect(speed).toHaveText("×1");
  await speed.click();
  await expect(speed).toHaveText("×2");
  await page.locator("#fieldReturn").click();
  await page.locator("#cancelFieldExitBtn").click();
  await expect(page.locator("#battleView")).toBeVisible();
  await page.locator("#fieldReturn").click();
  await page.locator("#confirmFieldExitBtn").click();
  await expect(page.locator("#baseView")).toBeVisible();
  await page.reload();
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await page.locator("#deployBtn").click();
  await expect(speed).toHaveText("×2");
});

test("production has no developer controls or diagnostic console even on the old debug URL", async ({ page, request }) => {
  await page.goto("/?debug");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await expect(page.locator("#debugConsoleToggle, #debugConsolePanel, #dev-wrapper")).toHaveCount(0);
  for (const name of ["devState.js", "devTools.js", "debugConsole.js"]) {
    expect((await request.get("/scr/systems/" + name)).status()).toBe(404);
  }
  await page.locator("#deployBtn").click();
  await expect(page.locator("#battleView")).toBeVisible();
  await expect(page.locator("#battleSpeedBtn")).toBeHidden();
  await expect(page.locator("#fieldSlotKeys button").first()).toBeEnabled();
});


test("first entry and reload show the exact upcoming roster, including challenge preparation", async ({ page }) => {
  test.slow();
  await page.goto("/");
  const verify = async () => {
    await expect(page.locator("#wavePreviewPanel")).toBeVisible();
    const expected = await page.evaluate(async () => {
      const { state } = await import("/scr/core/state.js");
      const { waveRoster, previewRoster } = await import("/scr/systems/waveGenerator.js");
      return previewRoster(waveRoster(state.wave, state.challengeSession)).map(e => [e.key, "×" + e.count]);
    });
    expect(await page.locator("#wavePreviewList .wave-preview-item").evaluateAll(items =>
      items.map(el => [el.dataset.enemy, el.querySelector(".wave-preview-count").textContent]))).toEqual(expected);
    await expect(page.locator("#waveThreat")).toBeHidden();
    await expect(page.locator("#game")).toBeInViewport({ ratio: .99 });
  };
  await page.locator("#deployBtn").click();
  await verify();
  await page.locator("#fieldReturn").click();
  await page.evaluate(() => {
    localStorage.setItem("tvz_mechanic_tip_air", "1");
    localStorage.setItem("tvz_mechanic_tip_armor", "1");
    localStorage.setItem("tvz_local_player", JSON.stringify({ wave: 64, best_wave: 64, run_best_wave: 64 }));
  });
  await page.reload();
  await page.locator("#deployBtn").click();
  await expect(page.locator("#wavePreviewLabel")).toContainText("64");
  await verify();
  await page.locator("#fieldReturn").click();
  await page.locator("#openChallengeBtn").click();
  await page.locator('[data-play="speedrun"]').click();
  await expect(page.locator("#wavePreviewLabel")).toContainText("เลเวล 1");
  await verify();
  await page.locator("#fieldReturn").click();
  await page.locator("#confirmFieldExitBtn").click();
  await expect(page.locator("#baseView")).toBeVisible();
});


test("settings hide every legacy backup action without deleting the original backups or campaign", async ({ page }) => {
  test.slow();
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const keys = ["tvz_before_econ_b", "tvz_before_survival_s2", "tvz_before_blueprints_v3"];
  const originals = await page.evaluate(keys => {
    const row = JSON.parse(localStorage.getItem("tvz_local_player"));
    keys.forEach((key, index) => localStorage.setItem(key, JSON.stringify({ ...row, money: 777 + index })));
    return keys.map(key => localStorage.getItem(key));
  }, keys);
  await page.reload();
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const progress = () => page.evaluate(() => {
    const row = JSON.parse(localStorage.getItem("tvz_local_player"));
    return [row.money, row.diamonds, row.wave, row.placed_towers, row.tower_inventory];
  });
  const original = await progress();
  const settings = page.locator("#settingsPage");
  const inspect = async () => {
    await expect(settings).toBeVisible();
    await expect(settings.locator("#exportBlueprintBackup, #exportBalanceBackup, #restoreBalanceBackup, #exportSurvivalBackup, #restoreSurvivalBackup")).toHaveCount(0);
    await expect(settings).not.toContainText(/ดาวน์โหลดสำเนา|กู้คืนสำเนา|เซฟก่อน/);
    await expect(settings.locator("#settingSound")).toBeVisible();
    await expect(settings.locator("#testSoundBtn, #testSoundStatus")).toHaveCount(0);
    await expect(settings.locator("#replayTutorialBtn")).toBeVisible();
    await page.locator("#closeSettingsBtn").click();
    await expect(settings).toBeHidden();
  };
  await page.locator("#setBtn").click();
  await inspect();
  await page.locator("#deployBtn").click();
  await page.locator('.field-tools [data-action="settings"]').click();
  await inspect();
  await page.locator("#fieldReturn").click();
  await expect(page.locator("#baseView")).toBeVisible();
  expect(await progress()).toEqual(original);
  expect(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), keys)).toEqual(originals);
});

test("real audio unlocks on player input, produces a signal and recovers after suspension", async ({ page, hasTouch }) => {
  test.slow();
  await page.addInitScript(() => {
    const Native = window.AudioContext || window.webkitAudioContext;
    window.audioProbe = { contexts: [], starts: [], gains: [], loops: [] };
    if (!Native) return;
    const createGain = Native.prototype.createGain;
    Native.prototype.createGain = function(...args) {
      const gain = createGain.apply(this, args);
      if (!window.audioProbe.contexts.includes(this)) window.audioProbe.contexts.push(this);
      window.audioProbe.gains.push(gain);
      return gain;
    };
    const createBufferSource = Native.prototype.createBufferSource;
    Native.prototype.createBufferSource = function(...args) {
      const source = createBufferSource.apply(this, args);
      const start = source.start.bind(source);
      source.start = (...times) => {
        if (source.loop && source.buffer?.duration > 4) {
          window.audioProbe.loops.push({ source, offset: times[1] || 0 });
        }
        return start(...times);
      };
      return source;
    };
    const createOscillator = Native.prototype.createOscillator;
    Native.prototype.createOscillator = function(...args) {
      const osc = createOscillator.apply(this, args);
      const start = osc.start.bind(osc);
      const frequency = osc.frequency.setValueAtTime.bind(osc.frequency);
      let hz;
      osc.frequency.setValueAtTime = (value, when) => { hz = value; return frequency(value, when); };
      osc.start = (...args) => {
        const result = start(...args);
        window.audioProbe.starts.push({ hz, type: osc.type, state: this.state });
        return result;
      };
      return osc;
    };
  });
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  expect(await page.evaluate(() => window.audioProbe.contexts.length)).toBe(0);
  const tap = async locator => hasTouch ? locator.tap() : locator.click();
  await tap(page.locator("#setBtn"));
  const contextState = () => page.evaluate(() => window.audioProbe.contexts[0]?.state);
  await expect.poll(contextState, { timeout: 10000 }).toBe("running");
  await expect.poll(() => page.evaluate(() => window.audioProbe.loops.length)).toBe(1);
  // Check both sides of the actual decoded splice. A faded-out tail, silent
  // encoder padding or a discontinuity would all be audible at the loop point.
  const seam = await page.evaluate(() => {
    const buffer = window.audioProbe.loops[0].source.buffer;
    const windowSize = Math.round(buffer.sampleRate * .025);
    const rms = data => Math.sqrt(data.reduce((sum, sample) => sum + sample * sample, 0) / data.length);
    return Array.from({ length: buffer.numberOfChannels }, (_, channel) => {
      const samples = buffer.getChannelData(channel);
      return [rms(samples.subarray(0, windowSize)), rms(samples.subarray(-windowSize)),
        Math.abs(samples[0] - samples[samples.length - 1])];
    });
  });
  expect(seam).toHaveLength(2);
  for (const [head, tail, jump] of seam) {
    expect(Math.min(head, tail)).toBeGreaterThan(.025);
    expect(jump).toBeLessThan(.04);
  }
  // Attach a real analyser to the mixed output without replacing the audio graph.
  await page.evaluate(() => {
    const probe = window.audioProbe;
    const analyser = probe.contexts[0].createAnalyser();
    probe.gains[0].connect(analyser);
    probe.analyser = analyser;
  });
  // Music alone must be audible through the master bus at the saved defaults.
  await expect.poll(() => page.evaluate(() => {
    const a = window.audioProbe.analyser, data = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(data);
    return Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
  })).toBeGreaterThan(.009);
  // The ordinary settings button must emit the real gameplay button sound.
  await expect.poll(() => page.evaluate(() => window.audioProbe.starts.some(s => s.hz === 720 && s.state === "running"))).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const a = window.audioProbe.analyser, data = new Uint8Array(a.fftSize);
    a.getByteTimeDomainData(data);
    return data.some(value => Math.abs(value - 128) > 1);
  })).toBe(true);
  await page.evaluate(() => window.audioProbe.contexts[0].suspend());
  await expect.poll(contextState).toBe("suspended");
  // An interrupted/suspended context must recover on another trusted gesture,
  // not get stuck because a one-time handler was already consumed.
  await tap(page.locator("#closeSettingsBtn"));
  await expect.poll(contextState).toBe("running");
  expect(await page.evaluate(() => window.audioProbe.contexts.length)).toBe(1);
  await tap(page.locator("#deployBtn"));
  await expect(page.locator("#battleView")).toBeVisible();
  await tap(page.locator("#starterSquadBtn"));
  await tap(page.locator("#startWaveBtn"));
  await expect(page.locator("#waveThreat")).toBeVisible();
  await tap(page.locator("#retreatWaveBtn"));
  await tap(page.locator("#confirmFieldExitBtn"));
  await expect(page.locator("#wavePreviewPanel")).toBeVisible();
  await tap(page.locator("#startWaveBtn"));
  await expect(page.locator("#waveThreat")).toBeVisible();
  expect(await page.evaluate(() => window.audioProbe.loops.length)).toBe(1);

  await page.reload();
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await tap(page.locator("#setBtn"));
  await expect.poll(() => page.evaluate(() => window.audioProbe.loops[0]?.offset ?? 0)).toBeGreaterThan(.1);
  await page.locator("#settingMusic").uncheck();
  await page.locator("#settingSound").uncheck();
  await expect.poll(() => page.evaluate(() => window.audioProbe.gains.slice(1, 3).map(gain => gain.gain.value))).toEqual([0, 0]);
  const before = await page.evaluate(() => window.audioProbe.starts.length);
  await tap(page.locator("#closeSettingsBtn"));
  await expect(page.locator("#settingsPage")).toBeHidden();
  expect(await page.evaluate(() => window.audioProbe.starts.length)).toBe(before);
  await page.reload();
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await tap(page.locator("#setBtn"));
  await expect(page.locator("#settingSound")).not.toBeChecked();
  await expect(page.locator("#settingMusic")).not.toBeChecked();
  expect(await page.evaluate(() => window.audioProbe.contexts.length)).toBe(0);
});


test("game blocks zoom, native long-press menus and copying without blocking regular input", async ({ page, browserName, hasTouch }) => {
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const viewport = page.locator('meta[name="viewport"]');
  await expect(viewport).toHaveAttribute("content", /minimum-scale=1, maximum-scale=1, user-scalable=no/);
  const tap = locator => hasTouch ? locator.tap() : locator.click();
  await tap(page.locator("#setBtn"));
  await expect(page.locator("#settingsPage")).toBeVisible();
  await expect(page.locator("#testSoundBtn, #testSoundStatus")).toHaveCount(0);
  const inspect = async selector => page.locator(selector).evaluate(target => {
    const cancelled = event => !target.dispatchEvent(event);
    const options = { bubbles: true, cancelable: true };
    const event = (type, touches) => {
      const e = new Event(type, options);
      Object.defineProperty(e, "touches", { value: Array(touches).fill({}) });
      return e;
    };
    const style = getComputedStyle(target);
    return {
      select: style.userSelect || style.webkitUserSelect,
      touchAction: style.touchAction,
      blocked: [
        ...["contextmenu", "selectstart", "copy", "cut", "dragstart", "dblclick",
          "gesturestart", "gesturechange", "gestureend"].map(type => cancelled(new Event(type, options))),
        cancelled(event("touchstart", 2)),
        cancelled(event("touchmove", 2)),
        cancelled(new WheelEvent("wheel", { ...options, ctrlKey: true })),
        ...["+", "=", "-", "0", "c", "x", "a"].map(key =>
          cancelled(new KeyboardEvent("keydown", { ...options, key, ctrlKey: true }))),
        cancelled(new KeyboardEvent("keydown", { ...options, key: "+", metaKey: true })),
      ],
      normal: [
        cancelled(event("touchstart", 1)),
        cancelled(event("touchmove", 1)),
        cancelled(new WheelEvent("wheel", { ...options, deltaY: 100 })),
        cancelled(new KeyboardEvent("keydown", { ...options, key: "a" })),
      ],
    };
  });
  const assertPolicy = async selector => {
    const result = await inspect(selector);
    expect(result.select).toBe("none");
    expect(result.touchAction).not.toMatch(/pinch-zoom|manipulation|^auto$/);
    expect(result.blocked.every(Boolean)).toBe(true);
    expect(result.normal.every(value => !value)).toBe(true);
  };
  await assertPolicy("#closeSettingsBtn");
  await page.locator("#settingMasterVolume").fill("0.5");
  await expect(page.locator("#settingMasterVolume")).toHaveValue("0.5");
  await tap(page.locator("#closeSettingsBtn"));
  await assertPolicy("#deployBtn");
  if (browserName === "chromium" && hasTouch) {
    const input = await page.context().newCDPSession(page);
    const { width, height } = page.viewportSize();
    const x = Math.floor(width / 2), y = Math.floor(height / 2);
    const points = d => [{ x: x - d, y }, { x: x + d, y }];
    await input.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(35) });
    await input.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(105) });
    await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await input.detach();
    expect(await page.evaluate(() => visualViewport.scale)).toBeCloseTo(1, 3);
  }
  await tap(page.locator("#deployBtn"));
  await expect(page.locator("#battleView")).toBeVisible();
  await assertPolicy("#game");
});


test("zoom lock is active before boot assets load and recovers to one scale", async ({ page, browserName, hasTouch }) => {
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route("**/assets/content-loader/bootstrap.js", async route => { await hold; await route.continue(); });
  try {
    await page.goto("/", { waitUntil: "commit" });
    await expect(page.locator("html")).toHaveAttribute("data-interaction-lock", "ready");
    await expect(page.locator("#appShell")).toHaveJSProperty("inert", true);
    const blocked = await page.evaluate(() => {
      const opts = { bubbles: true, cancelable: true };
      const root = document.documentElement;
      const multi = new Event("touchstart", opts);
      Object.defineProperty(multi, "touches", { value: [{}, {}] });
      return [multi, new Event("gesturestart", opts), new Event("dblclick", opts),
        new Event("contextmenu", opts), new WheelEvent("wheel", { ...opts, ctrlKey: true })]
        .every(event => !root.dispatchEvent(event));
    });
    expect(blocked).toBe(true);
    if (browserName === "chromium" && hasTouch) {
      const input = await page.context().newCDPSession(page);
      const { width, height } = page.viewportSize();
      const x = width / 2, y = height / 2;
      const points = d => [{ x: x - d, y }, { x: x + d, y }];
      await input.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(30) });
      await input.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(100) });
      await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      expect(await page.evaluate(() => visualViewport.scale)).toBeCloseTo(1, 2);
      // CDP simulates scale restored by the browser outside page gesture rules.
      await input.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1.5 });
      await expect.poll(() => page.evaluate(() => Math.abs(visualViewport.scale - 1) < .015 ||
        document.documentElement.hasAttribute("data-zoom-recovery"))).toBe(true);
      await input.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
      await expect(page.locator("#zoomRecovery")).toBeHidden();
      await expect(page.locator("html")).not.toHaveAttribute("data-zoom-recovery", "");
      await input.detach();
    }
  } finally { release(); }
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /minimum-scale=1, maximum-scale=1, user-scalable=no/);
  await expect(page.locator("#zoomRecovery")).toBeHidden();
  await page.locator("#setBtn").click();
  await expect(page.locator("#settingsPage")).toBeVisible();
});

test("audio returns on first tap after a cached page departure without a reload", async ({ page, hasTouch }) => {
  test.slow();
  await page.addInitScript(() => {
    const Native = window.AudioContext || window.webkitAudioContext;
    window.returnAudio = { contexts: [], masters: [], loops: [], buttons: 0 };
    const createGain = Native.prototype.createGain;
    Native.prototype.createGain = function(...args) {
      const gain = createGain.apply(this, args);
      if (!window.returnAudio.contexts.includes(this)) {
        window.returnAudio.contexts.push(this);
        window.returnAudio.masters.push(gain);
      }
      return gain;
    };
    const createSource = Native.prototype.createBufferSource;
    Native.prototype.createBufferSource = function(...args) {
      const source = createSource.apply(this, args);
      const start = source.start.bind(source);
      source.start = (...times) => {
        if (source.loop) window.returnAudio.loops.push({ audio: this, offset: times[1] || 0 });
        return start(...times);
      };
      return source;
    };
    const createOsc = Native.prototype.createOscillator;
    Native.prototype.createOscillator = function(...args) {
      const osc = createOsc.apply(this, args);
      const start = osc.start.bind(osc);
      osc.start = (...times) => { window.returnAudio.buttons++; return start(...times); };
      return osc;
    };
  });
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const tap = locator => hasTouch ? locator.tap() : locator.click();
  await tap(page.locator("#setBtn"));
  await expect.poll(() => page.evaluate(() => window.returnAudio.loops.length)).toBe(1);
  await page.waitForTimeout(250);
  await page.evaluate(() => {
    // A restored document can keep its JS heap while its audio device is gone.
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  const before = await page.evaluate(() => window.returnAudio.buttons);
  await tap(page.locator("#closeSettingsBtn"));
  await expect.poll(() => page.evaluate(() => window.returnAudio.loops.length)).toBe(2);
  await expect.poll(() => page.evaluate(() => window.returnAudio.buttons)).toBeGreaterThan(before);
  const after = await page.evaluate(() => {
    const p = window.returnAudio;
    const analyzer = p.contexts[1].createAnalyser();
    p.masters[1].connect(analyzer);
    p.analyzer = analyzer;
    return [p.contexts.length, p.contexts[1].state, p.masters[1].gain.value, p.loops[1].offset > 0];
  });
  expect(after[0]).toBe(2);
  expect(after[1]).toBe("running");
  expect(after[2]).toBeGreaterThan(0);
  expect(after[3]).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const a = window.returnAudio.analyzer, samples = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(samples);
    return Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
  })).toBeGreaterThan(.009);
  await expect(page.locator("#settingsPage")).toBeHidden();
});

test("the daily gift stays on the hero, repeatedly nudges and rests, and stops after claiming", async ({ page }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const gift = page.locator("#baseHero #dailyGift"), count = gift.locator("#giftCount");
  await expect(page.locator("[data-action=daily]")).toHaveCount(1);
  await expect(count).toHaveText("1");
  await expect(count).toBeVisible();
  await expect(gift).toHaveAccessibleName("รับเสบียงรายวัน · มี 1 รางวัล");
  const icon = gift.locator(".hero-gift-icon");
  await expect(icon).toHaveCSS("animation-name", "dailyGiftNudge");
  await expect(icon).toHaveCSS("animation-iteration-count", "infinite");
  await expect(icon).toHaveCSS("animation-duration", "4s");
  const motion = await icon.evaluate(async el => {
    const animation = el.getAnimations()[0];
    animation.pause();
    await animation.ready;
    // Sample two cycles, including the entire quiet part of each cycle.
    // Seeking the real CSS animation keeps the test independent of CI speed.
    const samples = [126, 700, 2000, 3990, 4126, 4700].map(ms => {
      animation.currentTime = ms;
      const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      return Math.abs(matrix.b) > 0.01;
    });
    animation.play();
    const { updateUI } = await import("/scr/ui/hud.js");
    for (let i = 0; i < 10; i++) updateUI();
    return { samples, sameAnimation: el.getAnimations()[0] === animation };
  });
  expect(motion).toEqual({samples:[true,false,false,false,true,false], sameAnimation:true});
  for (const [width,height] of [[1180,682],[834,1050],[390,844],[320,568],[844,390]]) {
    await page.setViewportSize({ width,height });
    await expect(gift).toBeInViewport({ratio:1});
    const geometry = await gift.evaluate(el => {
      const box = el.getBoundingClientRect(), hero = el.parentElement.getBoundingClientRect();
      const others = [...el.parentElement.querySelectorAll(".hero-actions button,.map-location,#gameTitle")];
      const overlaps = others.filter(node => node.getClientRects().length).filter(node => {
        const b = node.getBoundingClientRect();
        return box.left < b.right - 1 && box.right > b.left + 1 && box.top < b.bottom - 1 && box.bottom > b.top + 1;
      }).map(node => node.id || node.className);
      return { inside: box.right <= hero.right && box.top >= hero.top && box.width >= 44 && box.height >= 44,
        topRight: hero.right - box.right <= 20 && box.top - hero.top <= 20, overlaps };
    });
    expect(geometry, width+"x"+height).toEqual({inside:true, topRight:true, overlaps:[]});
  }
  await page.setViewportSize({width:390,height:844});
  await gift.click();
  const dialog = page.locator("#dailyRewardOverlay");
  await expect(dialog).toBeVisible();
  await dialog.locator("#dailyRewardClaimBtn").click();
  await expect(dialog.locator("#dailyRewardClaimBtn")).toBeDisabled();
  await expect(dialog.locator("#dailyRewardClaimBtn")).toContainText("รับแล้ววันนี้");
  await dialog.locator("#dailyRewardCloseBtn").click();
  await expect(count).toBeHidden();
  await expect(gift).toBeVisible();
  await expect(icon).toHaveCSS("animation-name", "none");
  await expect(gift).toHaveAccessibleName("ดูเสบียงรายวัน · รับแล้ววันนี้");
  await page.reload();
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await expect(count).toBeHidden();
  await expect(icon).toHaveCSS("animation-name", "none");
  await gift.click();
  await expect(dialog.locator("#dailyRewardClaimBtn")).toBeDisabled();
  await expect(dialog.locator("#dailyRewardClaimBtn")).toContainText("รับแล้ววันนี้");
});

test("daily gift handles a new day and respects reduced motion", async ({page}) => {
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const gift = page.locator("#dailyGift");
  await expect(gift.locator("#giftCount")).toHaveText("1");
  await expect(gift.locator(".hero-gift-icon")).toHaveCSS("animation-name","none");
  await page.evaluate(async () => {
    const {playerData} = await import("/scr/systems/playerData.js");
    const {updateUI} = await import("/scr/ui/hud.js");
    playerData.lastLoginDate = new Date().toISOString().slice(0,10);
    updateUI();
  });
  await expect(gift.locator("#giftCount")).toBeHidden();
  await page.evaluate(async () => {
    const {playerData} = await import("/scr/systems/playerData.js");
    playerData.lastLoginDate = "2000-01-01";
    window.dispatchEvent(new Event("focus"));
  });
  await expect(gift.locator("#giftCount")).toBeVisible();
  await expect(gift.locator(".hero-gift-icon")).toHaveCSS("animation-name","none");
  // Changing the accessibility preference should not require a HUD refresh.
  await page.emulateMedia({reducedMotion:"no-preference"});
  await expect(gift.locator(".hero-gift-icon")).toHaveCSS("animation-iteration-count","infinite");
  await expect(gift.locator(".hero-gift-icon")).toHaveCSS("animation-name","dailyGiftNudge");
});
