import { test, expect } from "@playwright/test";
import { createGameService } from "../scr/systems/gameService.js";

const config = { environment: "staging", onlineEnabled: true, configured: true, googleClientId: "test-client",
  turnstileSiteKey: "test-site", features: { battles: false, leaderboard: false, purchases: false }, ads: { mode: "OFF" } };
const json = (route, value, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(value) });

test("disabled online mode leaves the existing game and profile unchanged without loading providers", async ({ page }) => {
  const requests = [];
  page.on("request", request => requests.push(request.url()));
  await page.route("**/api/**", route => json(route, { ...config, onlineEnabled: false, configured: false }));
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await expect(page.locator("#accountPage")).toHaveCount(0);
  await page.getByRole("button", { name: "โปรไฟล์ผู้เล่น", exact: true }).click();
  await expect(page.locator("#openAccountBtn")).toHaveCount(0);
  expect(requests.filter(url => /accounts\.google|challenges\.cloudflare/.test(url))).toEqual([]);
  expect(requests.filter(url => /\/api\//.test(url))).toHaveLength(1);
});

test("online welcome requires an explicit choice and can open legacy play on a narrow screen", async ({ page }) => {
  const providerRequests = [];
  page.on("request", request => { if (/accounts\.google|challenges\.cloudflare/.test(request.url())) providerRequests.push(request.url()); });
  await page.route("**/api/config", route => json(route, config));
  await page.setViewportSize({ width: 280, height: 520 });
  await page.goto("/");
  await expect(page.getByRole("dialog", { name: "Zombies vs Towers" })).toBeVisible();
  await expect(page.locator("#deployBtn")).toBeDisabled();
  const overflow = await page.locator("#accountPage").evaluate(element => element.scrollWidth > element.clientWidth);
  expect(overflow).toBe(false);
  expect(providerRequests).toEqual([]);
  await page.getByRole("button", { name: "เล่นเซฟในเครื่อง", exact: true }).click();
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await expect(page.locator("#accountPage")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("tvz_play_mode"))).toBe("legacy");
});

test("a remembered online account fails closed during an outage until legacy is explicitly chosen", async ({ page }) => {
  const original = JSON.stringify({ money: 777, diamonds: 3, name: "Original" });
  await page.addInitScript(raw => {
    localStorage.setItem("tvz_play_mode", "online");
    localStorage.setItem("tvz_local_player", raw);
  }, original);
  await page.route("**/api/config", route => json(route, { error: { code: "MAINTENANCE", message: "กำลังดูแลระบบ" } }, 503));
  await page.goto("/");
  await expect(page.locator("#accountPage")).toContainText("กำลังดูแลระบบ");
  await expect(page.locator("#deployBtn")).toBeDisabled();
  expect(await page.evaluate(() => localStorage.getItem("tvz_local_player"))).toBe(original);
  await page.getByRole("button", { name: "เล่นเซฟในเครื่อง", exact: true }).click();
  await expect(page.locator("#deployBtn")).toBeEnabled();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("tvz_local_player")).money)).toBe(777);
});

test("signed-in play uses server state, keeps legacy bytes intact, and sends versioned name changes", async ({ page }) => {
  const original = {
    tvz_local_player: JSON.stringify({ name: "Legacy", money: 999999, diamonds: 99999 }),
    tvz_fullsave: "original mirror bytes",
    tvz_player: JSON.stringify({ name: "LegacyName", level: 900, settings: { sound: false, music: false, gameSpeed: 1 } }),
  };
  await page.addInitScript(values => {
    if (!localStorage.getItem("tvz_play_mode")) localStorage.setItem("tvz_play_mode", "online");
    for (const [key, value] of Object.entries(values)) if (!localStorage.getItem(key)) localStorage.setItem(key, value);
    window.legacyWrites = [];
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (["tvz_local_player", "tvz_fullsave", "tvz_player"].includes(key)) window.legacyWrites.push(key);
      return put.call(this, key, value);
    };
  }, original);
  const service = createGameService({ playerId: "online-player", authoritative: true });
  await service.api.renamePlayer("Cloud");
  let revision = 0, authenticated = true;
  const commands = [];
  await page.route("**/api/**", async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/config") return json(route, config);
    if (path === "/api/auth/session") return json(route, authenticated ?
      { authenticated: true, player: { id: "online-player", name: "Cloud", role: "player" }, csrfToken: "csrf-online" } : { authenticated: false });
    expect(request.headers()["x-player-id"]).toBe("online-player");
    if (path === "/api/state") return json(route, { state: await service.api.getState(), revision, playerId: "online-player" });
    if (path === "/api/query") return json(route, { result: { quests: [] } });
    if (path === "/api/commands") {
      expect(request.headers()["x-csrf-token"]).toBe("csrf-online");
      const body = request.postDataJSON();
      commands.push(body);
      expect(body.expectedRevision).toBe(revision);
      const result = await service.api[body.command](...body.args);
      revision++;
      return json(route, { result, state: await service.api.getState(), revision, playerId: "online-player", transactionId: "tx-" + revision, replayed: false });
    }
    if (path === "/api/auth/logout") { authenticated = false; return json(route, { ok: true }); }
    return json(route, { error: { code: "NOT_FOUND", message: "unexpected request" } }, 404);
  });
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await page.getByRole("button", { name: "โปรไฟล์ผู้เล่น", exact: true }).click();
  await expect(page.locator("#profileNameDisplay")).toHaveText("Cloud");
  await page.locator("#editNameBtn").click();
  await page.locator("#playerNameInput").fill("CloudNew");
  await page.locator("#saveProfileBtn").click();
  await expect(page.locator("#profileNameDisplay")).toHaveText("CloudNew");
  expect(commands).toHaveLength(1);
  expect(commands[0].command).toBe("renamePlayer");
  expect(commands[0].idempotencyKey.length).toBeGreaterThan(15);
  expect(await page.evaluate(() => window.legacyWrites)).toEqual([]);
  expect(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(original))).toEqual(original);
  await page.locator("#openLeaderboardBtn").click();
  await expect(page.locator("#leaderboardList")).toContainText("อันดับออนไลน์ยังไม่เปิด");
  await page.locator("#closeLeaderboardBtn").click();
  await page.locator("#openAccountBtn").click();
  await page.getByRole("button", { name: "ออกจากระบบ", exact: true }).click();
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google", exact: true })).toBeVisible();
  expect(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(original))).toEqual(original);
});

test("leaderboard names render as text and own-row highlighting uses player IDs", async ({ page }) => {
  await page.route("**/api/config", route => json(route, { ...config, onlineEnabled: false, configured: false }));
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  const malicious = '<img src=x onerror="window.nameInjected=true">';
  await page.evaluate(async name => {
    const { api } = await import("/scr/systems/api.js");
    const { playerData } = await import("/scr/systems/playerData.js");
    const { openLeaderboardPage } = await import("/scr/ui/leaderboardUI.js");
    const mine = { playerId: playerData.playerId, name, rank: 2, level: 1, bestWave: 1 };
    api.getLeaderboard = async () => ({ leaderboard: [{ playerId: "someone-else", name: playerData.name, rank: 1, level: 1, bestWave: 1 }, mine] });
    api.getMyRank = async () => mine;
    await openLeaderboardPage();
  }, malicious);
  await expect(page.locator("#leaderboardList .leaderboard-row--me .leaderboard-name")).toHaveText(malicious);
  await expect(page.locator("#leaderboardList .leaderboard-row--me")).toHaveCount(1);
  await expect(page.locator("#leaderboardList img")).toHaveCount(0);
  expect(await page.evaluate(() => window.nameInjected)).toBeUndefined();
});

test("staging test ads require opt-in, keep normal rewards, and recover cleanly from no-fill", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("tvz_play_mode", "online"));
  const ads = { mode: "TEST", provider: "mock", dailyLimit: 3, placements: {
    daily_reward_bonus: true, shop_free_reward: true, wave_reward_bonus: true, return_to_base: false,
  } };
  const service = createGameService({ playerId: "test-ads-player", authoritative: true });
  let revision = 0;
  const claims = [], providers = [];
  page.on("request", request => { if (/googlesyndication/.test(request.url())) providers.push(request.url()); });
  await page.route("**/api/**", async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/config") return json(route, { ...config, ads });
    if (path === "/api/auth/session") return json(route, { authenticated: true, player: { id: "test-ads-player", name: "Tester" }, csrfToken: "csrf-test" });
    if (path === "/api/state") return json(route, { state: await service.api.getState(), revision, playerId: "test-ads-player" });
    if (path === "/api/commands") {
      const body = request.postDataJSON();
      const result = await service.api[body.command](...body.args); revision++;
      return json(route, { result, state: await service.api.getState(), revision, playerId: "test-ads-player" });
    }
    if (path === "/api/ads/claims") {
      const body = request.postDataJSON(); claims.push(body);
      return json(route, { claimId: "claim-" + claims.length, placementId: body.placementId, expiresAt: Date.now() + 300000,
        reward: { type: "test_marker", amount: 0, economicValue: false }, rewardGranted: false });
    }
    if (path === "/api/analytics") return json(route, { accepted: true });
    return json(route, { result: {} });
  });
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await page.locator("#dailyGift").click();
  await expect(page.locator('[data-ad-placement="daily_reward_bonus"]')).toHaveCount(0);
  await page.locator("#dailyRewardClaimBtn").click();
  const dailyAd = page.locator('[data-ad-placement="daily_reward_bonus"]');
  await expect(dailyAd).toBeVisible();
  const normalReward = (await service.api.getState()).money;
  expect(normalReward).toBe(150);
  await dailyAd.click();
  await expect(page.locator("#gameActionConfirm")).toContainText("ไม่ได้รับเงิน เพชร หรือไอเทม");
  expect(claims).toHaveLength(0);
  await page.locator("#gameActionAccept").click();
  await expect.poll(() => claims.length).toBe(1);
  await expect(page.locator("#advertisementWaiting")).toHaveCount(0);
  await expect(dailyAd).toBeEnabled();
  expect((await service.api.getState()).money).toBe(normalReward);
  await page.locator("#dailyRewardCloseBtn").click();
  await page.locator("#workshopBtn").click();
  await page.locator('[data-ad-placement="shop_free_reward"]').click();
  await page.locator("#gameActionAccept").click();
  await expect.poll(() => claims.length).toBe(2);
  await expect(page.locator("#advertisementWaiting")).toHaveCount(0);
  const restored = await page.evaluate(async () => {
    const { isAdvertisementMuted } = await import("/scr/systems/soundSystem.js");
    const { state } = await import("/scr/core/state.js");
    return { muted: isAdvertisementMuted(), modalOpen: state.modalOpen, money: state.money };
  });
  expect(restored).toEqual({ muted: false, modalOpen: true, money: normalReward });
  await expect(page.locator('[data-ad-placement="return_to_base"]')).toHaveCount(0);
  expect(providers).toEqual([]);
  expect(claims.map(claim => claim.placementId)).toEqual(["daily_reward_bonus", "shop_free_reward"]);
});

test("production cannot render mock ad placements even when its supplied config requests TEST", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("tvz_play_mode", "online"));
  const service = createGameService({ playerId: "production-player", authoritative: true });
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/config") return json(route, { ...config, environment: "production",
      ads: { mode: "TEST", provider: "mock", placements: { shop_free_reward: true } } });
    if (path === "/api/auth/session") return json(route, { authenticated: true, player: { id: "production-player", name: "Production" }, csrfToken: "csrf" });
    if (path === "/api/state") return json(route, { state: await service.api.getState(), revision: 0, playerId: "production-player" });
    return json(route, {});
  });
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await page.locator("#workshopBtn").click();
  await expect(page.locator("[data-ad-placement]")).toHaveCount(0);
});
