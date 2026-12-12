import { test, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { BANNER_PLACEMENTS } from "../scr/shared/adControlPolicy.js";

const placements = Object.keys(BANNER_PLACEMENTS);
const adNetwork = /(?:googlesyndication|doubleclick|googleadservices|fundingchoicesmessages)\./;
const screenshotDirectory = new URL("../operation-output/ads-mock/", import.meta.url);

async function prepare(page, { enabled = null, mode = "TEST" } = {}) {
  const adRequests = [], writes = [], errors = [];
  page.on("request", request => {
    if (adNetwork.test(request.url())) adRequests.push(request.url());
    if (/\/api\//.test(request.url()) && request.method() !== "GET") writes.push(request.url());
  });
  page.on("pageerror", error => errors.push(error.message));
  await page.route(url => adNetwork.test(url.href), route => route.abort());
  await page.route("**/api/config", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({
    environment: "development", onlineEnabled: false, configured: false,
    features: { battles: false, leaderboard: false, purchases: false },
    ads: { mode, masterEnabled: true, emergencyDisabled: false, effectiveFormats: { banner: true },
      display: { mode, environment: "development", enabled: true, provider: "mock",
      placements: Object.fromEntries(placements.map(id => [id, id === enabled])),
      minimumControlGap: 150, minimumIntervalSeconds: 0, approved: false, privacyReady: false,
      approvedOrigins: [], adUnits: {},
    } },
  }) }));
  await page.addInitScript(() => {
    localStorage.setItem("tvz_local_player", JSON.stringify({ name: "ผู้เล่นทดสอบ", level: 6, exp: 41,
      money: 3858, diamonds: 180, best_wave: 31, total_zombies_killed: 298, total_play_time: 758, total_money_earned: 5070 }));
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  return { adRequests, writes, errors };
}

async function enter(page, placementId) {
  if (placementId === "banner_base") return;
  if (placementId === "banner_workshop") return page.locator("#workshopBtn").click();
  if (placementId === "banner_quests") return page.locator('[data-action="quests"]').click();
  if (placementId === "banner_modules") return page.locator('[data-action="modules"]').click();
  if (placementId === "banner_guide") return page.locator("#helpBtn").click();
  if (placementId === "banner_leaderboard") {
    await page.getByRole("button", { name: "โปรไฟล์ผู้เล่น", exact: true }).first().click();
    return page.locator("#openLeaderboardBtn").click();
  }
  if (placementId === "banner_wave_result") {
    await page.locator("#deployBtn").click();
    // Synthetic post-save event, confined to the local development fixture.
    // It exercises the real result view without awarding money or ad benefits.
    await page.evaluate(async () => {
      const { showWaveRewards } = await import("/scr/ui/wavePreviewUI.js");
      showWaveRewards({ wave: 1, loot: { money: 24, exp: 8, diamonds: 0 } });
    });
    await page.locator("#waveRewards .wave-reward-item").first().click();
  }
}

async function image(page, name) {
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: new URL(name + ".png", screenshotDirectory).pathname, fullPage: true });
}

for (const placementId of placements) test(`Mock ${placementId} is independent, inline and has no advertising or account requests`, async ({ page }, testInfo) => {
  const evidence = await prepare(page, { enabled: placementId });
  await enter(page, placementId);
  const slot = page.locator(`[data-banner-placement="${placementId}"]`);
  if (testInfo.project.name === "landscape") {
    await expect(page.locator(".zvt-banner-space")).toHaveCount(0);
    if (placementId === "banner_base") await image(page, "landscape-safe-suppressed");
  } else {
    await expect(slot).toHaveAttribute("data-banner-status", "filled");
    await expect(page.locator(".zvt-banner-space")).toHaveCount(1);
    await slot.locator(".zvt-banner-mock").scrollIntoViewIfNeeded();
    await expect(slot.getByRole("img", { name: "พื้นที่โฆษณาจำลอง · ไม่ใช่โฆษณาจริง", exact: true })).toBeVisible();
    await expect(slot.locator("button, a, input, iframe, ins.adsbygoogle")).toHaveCount(0);
    const geometry = await slot.evaluate(async element => {
      const { bannerLayoutSafe } = await import("/scr/ui/bannerAdsUI.js");
      const box = element.querySelector(".zvt-banner-frame").getBoundingClientRect();
      return { safe: bannerLayoutSafe(element.parentElement, element), horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
        inViewport: box.top >= 0 && box.bottom <= innerHeight, position: getComputedStyle(element).position };
    });
    expect(geometry).toEqual({ safe: true, horizontalOverflow: false, inViewport: true, position: "static" });
    if (["banner_base", "banner_guide", "banner_wave_result"].includes(placementId))
      await image(page, `${testInfo.project.name}-${placementId}`);
    // Runtime config removal revokes an existing unit without a second request.
    await page.evaluate(id => {
      import("/scr/services/onlineTransport.js").then(({ online }) => {
        online.config.ads.display.placements[id] = false;
        window.dispatchEvent(new Event("zvt:ad-policy"));
      });
    }, placementId);
    await expect(page.locator(".zvt-banner-space")).toHaveCount(0);
  }
  expect(evidence.adRequests).toEqual([]);
  expect(evidence.writes).toEqual([]);
  expect(evidence.errors).toEqual([]);
});

test("OFF has no banners, empty ad space, SDK, display stylesheet or ad requests across real screens", async ({ page }) => {
  const evidence = await prepare(page, { mode: "OFF", enabled: "banner_base" });
  for (const id of ["banner_guide", "banner_workshop", "banner_modules", "banner_quests"]) {
    await enter(page, id);
    await expect(page.locator(".zvt-banner-space")).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
  await expect(page.locator("#bannerAdStyles, script[src*='adsbygoogle'], ins.adsbygoogle")).toHaveCount(0);
  expect(evidence.adRequests).toEqual([]);
  expect(evidence.writes).toEqual([]);
  expect(evidence.errors).toEqual([]);
});

test("screen removal, combat transition and compact rotation clean up without refreshing", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "landscape", "The initial compact layout correctly suppresses all units");
  const evidence = await prepare(page, { enabled: "banner_base" });
  await expect(page.locator(".zvt-banner-space")).toHaveCount(1);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator(".zvt-banner-space")).toHaveCount(0);
  await page.setViewportSize({ width: 1366, height: 850 });
  await expect(page.locator(".zvt-banner-space")).toHaveCount(0);
  await page.locator("#deployBtn").click();
  await expect(page.locator("#battleView")).toBeVisible();
  await expect(page.locator(".zvt-banner-space")).toHaveCount(0);
  expect(evidence.adRequests).toEqual([]);
  expect(evidence.writes).toEqual([]);
});
