import { test as base, expect } from "@playwright/test";
import { createGameService } from "../scr/systems/gameService.js";
import { readFile } from "node:fs/promises";
import { createOnlineHttpFixture } from "./helpers/online-http-fixture.mjs";

const test = base.extend({
  onlineApi: async ({ baseURL }, use) => {
    let fixture;
    try {
      await use(async handler => {
        if (fixture) throw Error("Create only one local online API per test");
        fixture = await createOnlineHttpFixture(baseURL, handler);
        return fixture;
      });
    } finally { await fixture?.close(); }
  },
});

const config = { environment: "staging", onlineEnabled: true, configured: true, googleClientId: "test-client",
  turnstileSiteKey: "test-site", features: { battles: false, leaderboard: false, purchases: false }, ads: { mode: "OFF" } };
const json = (route, value, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(value) });
async function signedContentStatus() {
  // The real production-pinned signature is used. Only API state is mocked here.
  const { manifest } = JSON.parse(await readFile(new URL("../content/manifest.json", import.meta.url), "utf8"));
  return { ok: true, onlineEnabled: true, configured: true, maintenance: false, appMinVersion: manifest.appBuildMin,
    apiVersion: manifest.apiVersion, rulesetVersion: manifest.rulesetVersion, contentVersion: manifest.version,
    contentManifestUrl: "/content/manifest.json", endpoints: { state: true, commands: true, battles: false, leaderboard: false } };
}
async function openVerifiedOnline(page, origin) {
  test.setTimeout(60000);
  await page.goto(origin + "/");
  await expect(page.locator("#contentDownload")).toBeVisible({ timeout: 20000 });
  await page.locator("#contentDownload").click();
  await expect(page.locator("#deployBtn")).toBeEnabled({ timeout: 30000 });
}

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
    if (!localStorage.getItem("tvz_play_mode")) localStorage.setItem("tvz_play_mode", "online");
    localStorage.setItem("tvz_local_player", raw);
  }, original);
  await page.route("**/api/config", route => json(route, { error: { code: "MAINTENANCE", message: "กำลังดูแลระบบ" } }, 503));
  await page.route("**/api/status", route => json(route, { ok: true, onlineEnabled: false, configured: false, maintenance: true }));
  await page.goto("/");
  await expect(page.locator("#contentGate")).toContainText("Online Alpha ยังไม่พร้อมให้บริการ");
  await expect(page.locator("#deployBtn")).toBeDisabled();
  expect(await page.evaluate(() => localStorage.getItem("tvz_local_player"))).toBe(original);
  await page.locator("#contentLegacy").click();
  await expect(page.locator("#deployBtn")).toBeEnabled();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("tvz_local_player")).money)).toBe(777);
});

test("signed-in play uses server state, keeps legacy bytes intact, and sends versioned name changes", async ({ page, onlineApi }) => {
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
  const status = await signedContentStatus();
  const backend = await onlineApi(async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/status") return json(route, status);
    if (path === "/api/config") return json(route, config);
    if (path === "/api/auth/session") return json(route, authenticated ?
      { authenticated: true, player: { id: "online-player", name: "Cloud", role: "player" }, csrfToken: "csrf-online" } : { authenticated: false });
    if (path === "/api/events") return json(route, { events: [], serverTime: Date.now() });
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
  await openVerifiedOnline(page, backend.origin);
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  expect(backend.requests.filter(request => request.path === "/api/status").length).toBeGreaterThanOrEqual(2);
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

test("staging test ads require opt-in, keep normal rewards, and recover cleanly from no-fill", async ({ page, onlineApi }) => {
  await page.addInitScript(() => localStorage.setItem("tvz_play_mode", "online"));
  const ads = { mode: "TEST", provider: "mock", dailyLimit: 3, placements: {
    daily_reward_bonus: true, shop_free_reward: true, wave_reward_bonus: true, return_to_base: false,
  } };
  const service = createGameService({ playerId: "test-ads-player", authoritative: true });
  let revision = 0;
  const claims = [], providers = [];
  page.on("request", request => { if (/googlesyndication/.test(request.url())) providers.push(request.url()); });
  const status = await signedContentStatus();
  const backend = await onlineApi(async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/status") return json(route, status);
    if (path === "/api/config") return json(route, { ...config, ads });
    if (path === "/api/auth/session") return json(route, { authenticated: true, player: { id: "test-ads-player", name: "Tester" }, csrfToken: "csrf-test" });
    if (path === "/api/events") return json(route, { events: [], serverTime: Date.now() });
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
  await openVerifiedOnline(page, backend.origin);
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

test("production cannot render mock ad placements even when its supplied config requests TEST", async ({ page, onlineApi }) => {
  await page.addInitScript(() => localStorage.setItem("tvz_play_mode", "online"));
  const service = createGameService({ playerId: "production-player", authoritative: true });
  const status = await signedContentStatus();
  const backend = await onlineApi(async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/status") return json(route, status);
    if (path === "/api/config") return json(route, { ...config, environment: "production",
      ads: { mode: "TEST", provider: "mock", placements: { shop_free_reward: true } } });
    if (path === "/api/auth/session") return json(route, { authenticated: true, player: { id: "production-player", name: "Production" }, csrfToken: "csrf" });
    if (path === "/api/events") return json(route, { events: [], serverTime: Date.now() });
    if (path === "/api/state") return json(route, { state: await service.api.getState(), revision: 0, playerId: "production-player" });
    return json(route, {});
  });
  await openVerifiedOnline(page, backend.origin);
  await page.locator("#workshopBtn").click();
  await expect(page.locator("[data-ad-placement]")).toHaveCount(0);
});

const githubOnlyConfig = { ...config, googleClientId: "", authProviders: { github: true, google: false }, accountLinking: false };
const fakeTurnstile = `window.turnstile = {
  render: (target, options) => {
    const box = document.createElement('div');
    box.style.width = options.size === 'compact' ? '150px' : '300px';
    box.style.height = options.size === 'compact' ? '140px' : '65px';
    target.append(box);
    setTimeout(() => options.callback('unit-turnstile'), 0); return 1;
  },
  remove: () => {}, reset: () => {}
};`;
async function openAccountHarness(page, suffix = "") {
  // The actual account modules are exercised independently from the content
  // bootstrap. Every provider/API response in these tests is a local fixture.
  await page.goto("/privacy.html" + suffix);
  await page.evaluate(() => { void import("/scr/ui/accountUI.js").then(module => module.initializeAccount()); });
}

test("GitHub account UI hides unconfigured Google and only starts OAuth after the player confirms", async ({ page }) => {
  const providerRequests = [], starts = [];
  page.on("request", request => { if (/accounts\.google|challenges\.cloudflare|github\.com/.test(request.url())) providerRequests.push(request.url()); });
  await page.route("**/api/config", route => json(route, githubOnlyConfig));
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", route => route.fulfill({ contentType: "application/javascript", body: fakeTurnstile }));
  await page.route("**/api/auth/github/start", route => {
    starts.push(route.request().postDataJSON());
    return json(route, { authorizationUrl: "https://github.com/login/oauth/authorize?client_id=unit&scope=&state=unit-state&code_challenge=unit-challenge&code_challenge_method=S256", expiresAt: Date.now() + 300000 });
  });
  await page.route("https://github.com/login/oauth/authorize**", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Unit provider fixture</title>Mock GitHub page; no external authorization performed." }));
  await page.setViewportSize({ width: 280, height: 520 });
  await openAccountHarness(page);
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย GitHub", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google", exact: true })).toHaveCount(0);
  expect(providerRequests).toEqual([]);
  expect(await page.locator("#accountPage").evaluate(element => element.scrollWidth > element.clientWidth)).toBe(false);
  await page.getByRole("button", { name: "เข้าสู่ระบบด้วย GitHub", exact: true }).click();
  await expect(page.getByRole("button", { name: "ดำเนินการด้วย GitHub", exact: true })).toBeEnabled();
  expect(await page.locator("#accountPage").evaluate(element => element.scrollWidth > element.clientWidth)).toBe(false);
  expect(starts).toEqual([]);
  await page.getByRole("button", { name: "ดำเนินการด้วย GitHub", exact: true }).click();
  await expect(page).toHaveURL(/^https:\/\/github\.com\/login\/oauth\/authorize\?/);
  expect(starts).toEqual([{ turnstileToken: "unit-turnstile" }]);
  expect(providerRequests.some(url => url.includes("accounts.google"))).toBe(false);
});

test("GitHub callback cancellation and private beta identity render safely and remove callback markers", async ({ page }) => {
  const injection = '<img src=x onerror="window.githubInjected=true">';
  await page.route("**/api/config", route => json(route, githubOnlyConfig));
  await page.route("**/api/auth/github/result", route => json(route, { authenticated: false, provider: "github", error: {
    code: "BETA_ACCESS_REQUIRED", message: injection, status: 403, details: { provider: "github", subject: "100", identity: "github:100" },
  } }));
  await openAccountHarness(page, "?auth=github");
  await expect(page.locator("#accountPage .account-status")).toContainText(injection);
  await expect(page.locator("#accountPage .account-status code")).toHaveText("github:100");
  await expect(page.getByRole("button", { name: "คัดลอกรหัสบัญชี", exact: true })).toBeVisible();
  await expect(page.locator("#accountPage img")).toHaveCount(0);
  expect(await page.evaluate(() => window.githubInjected)).toBeUndefined();
  expect(new URL(page.url()).searchParams.has("auth")).toBe(false);
  await page.route("**/api/auth/github/result", route => json(route, { authenticated: false, provider: "github", error: {
    code: "OAUTH_CANCELLED", message: "ยกเลิกการเข้าสู่ระบบด้วย GitHub แล้ว", status: 401,
  } }));
  await openAccountHarness(page, "?auth=github");
  await expect(page.locator("#accountPage")).toContainText("ยกเลิกการเข้าสู่ระบบด้วย GitHub แล้ว");
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย GitHub", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "เล่นเซฟในเครื่อง", exact: true })).toBeEnabled();
});

test("GitHub offline start keeps the user in the game with an explicit legacy choice", async ({ page }) => {
  await page.route("**/api/config", route => json(route, githubOnlyConfig));
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", route => route.fulfill({ contentType: "application/javascript", body: fakeTurnstile }));
  await page.route("**/api/auth/github/start", route => route.abort("internetdisconnected"));
  await openAccountHarness(page);
  await page.getByRole("button", { name: "เข้าสู่ระบบด้วย GitHub", exact: true }).click();
  await page.getByRole("button", { name: "ดำเนินการด้วย GitHub", exact: true }).click();
  await expect(page.locator("#accountPage")).toContainText("เชื่อมต่อบัญชีออนไลน์ไม่ได้");
  expect(new URL(page.url()).pathname).toBe("/privacy.html");
  expect(await page.evaluate(() => localStorage.getItem("tvz_play_mode"))).toBeNull();
  await page.getByRole("button", { name: "เล่นเซฟในเครื่อง", exact: true }).click();
  await expect(page.locator("#accountPage")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("tvz_play_mode"))).toBe("legacy");
});

test("expired GitHub session asks for login and does not silently load a legacy account", async ({ page }) => {
  await page.route("**/api/auth/session", route => json(route, { authenticated: false }));
  await page.goto("/privacy.html");
  await page.evaluate(async configuration => {
    localStorage.setItem("tvz_local_player", "untouched legacy bytes");
    const { online } = await import("/scr/services/onlineTransport.js");
    online.config = configuration;
    online.mode = "online";
    online.session = { authenticated: true, player: { id: "expired-player", name: "Expired", providers: ["github"] }, csrfToken: "expired-csrf" };
    const { openAccountPage } = await import("/scr/ui/accountUI.js");
    openAccountPage();
  }, githubOnlyConfig);
  await expect(page.locator("#accountPage")).toContainText("หมดเวลาเข้าสู่ระบบ");
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย GitHub", exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("tvz_local_player"))).toBe("untouched legacy bytes");
  expect(await page.evaluate(async () => (await import("/scr/services/onlineTransport.js")).online.mode)).toBe("online");
});

test("successful GitHub return enters the verified content session and awaits account then battle synchronization", async ({ page }) => {
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/config") return json(route, githubOnlyConfig);
    if (path === "/api/auth/github/result") return json(route, { authenticated: true, provider: "github" });
    if (path === "/api/auth/session") return json(route, { authenticated: true,
      player: { id: "github-synchronized", name: "Initial", providers: ["github"] }, csrfToken: "unit-csrf" });
    if (path === "/api/state") {
      expect(route.request().headers()["x-player-id"]).toBe("github-synchronized");
      return json(route, { playerId: "github-synchronized", revision: 4, state: { money: 100, playerData: { name: "ชื่อจากเซิร์ฟเวอร์" } } });
    }
    return json(route, { error: { code: "NOT_FOUND" } }, 404);
  });
  await page.goto("/privacy.html?auth=github");
  const result = await page.evaluate(async () => {
    const events = [];
    let synchronize;
    window.zvtContent = {
      ensureOnlineReady: async () => { events.push("content-ready"); },
      registerSynchronizer: handler => { synchronize = handler; },
    };
    const { online, registerOnlineSynchronizer } = await import("/scr/services/onlineTransport.js");
    registerOnlineSynchronizer(async ({ transport }) => {
      events.push("battle-after-revision-" + transport.revision);
      await new Promise(resolve => setTimeout(resolve, 10));
      events.push("battle-ready");
    });
    await (await import("/scr/ui/accountUI.js")).initializeAccount();
    events.push("authenticated-" + online.session.player.id);
    await synchronize();
    events.push("safe-to-resume");
    return { events, mode: online.mode, name: online.session.player.name, preference: online.preference() };
  });
  expect(result.events).toEqual(["content-ready", "authenticated-github-synchronized", "battle-after-revision-4", "battle-ready", "safe-to-resume"]);
  expect(result.mode).toBe("online");
  expect(result.preference).toBe("online");
  expect(result.name).toBe("ชื่อจากเซิร์ฟเวอร์");
  await expect(page.locator("#accountPage")).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has("auth")).toBe(false);
});
