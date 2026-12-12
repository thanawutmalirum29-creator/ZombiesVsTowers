import { test as base, expect } from "@playwright/test";
import { createGameService } from "../scr/systems/gameService.js";
import { readFile } from "node:fs/promises";
import { createOnlineHttpFixture } from "./helpers/online-http-fixture.mjs";
import { COMMERCE_PRODUCTS } from "../server/commerceCatalog.js";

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
  authProviders: { google: true, github: false },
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

test("startup paints its inline preview before scripts and checks versions while the full cover waits", async ({ page, onlineApi }) => {
  test.setTimeout(45000);
  const status = await signedContentStatus();
  let releaseStatus, releaseBootstrap, releaseCover;
  const statusReady = new Promise(resolve => { releaseStatus = resolve; });
  const bootstrapReady = new Promise(resolve => { releaseBootstrap = resolve; });
  const coverReady = new Promise(resolve => { releaseCover = resolve; });
  const backend = await onlineApi(async route => { await statusReady; return json(route, status); });
  await page.route("**/assets/content-loader/bootstrap.js", async route => { await bootstrapReady; await route.continue(); });
  await page.route("**/assets/content-loader/outpost-strip.webp*", async route => { await coverReady; await route.continue(); });
  try {
    await page.goto(backend.origin + "/?theme=default", { waitUntil: "commit" });
    const preview = page.locator("#startupPreview");
    await expect(preview).toBeVisible();
    await expect(preview).toHaveAttribute("src", /^data:image\/webp;base64,/);
    await preview.evaluate(img => img.decode());
    await expect(page.locator(".content-loader-panel")).toBeHidden();
    expect(backend.requests.filter(row => row.path === "/api/status")).toHaveLength(0);
    expect(await page.evaluate(() => typeof window.zvtContent)).toBe("undefined");

    releaseBootstrap();
    await expect.poll(() => backend.requests.filter(row => row.path === "/api/status").length).toBe(1);
    await expect(page.locator("#contentGate")).toHaveAttribute("data-startup-view", "preview");
    await expect(page.locator("#contentGate")).toHaveAttribute("data-preview-state", "ready");
    await expect(page.locator(".content-loader-panel")).toBeHidden();

    // Neither a network image nor its decoding may delay a usable update.
    releaseStatus();
    await expect(page.locator("#contentDownload")).toBeVisible({ timeout: 20000 });
    await expect(page.locator("#contentGate")).toHaveAttribute("data-startup-view", "details");
    await expect(page.locator("#contentGate")).toHaveAttribute("data-cover-fallback", "preview");
    await expect(page.locator(".content-loader-cover img")).toHaveCSS("visibility", "hidden");
    expect(await page.locator(".content-loader-cover").evaluate(el => el.style.backgroundImage)).toMatch(/^url\("data:image\/webp;base64,/);
    await expect(page.locator("#appShell")).toBeHidden();
    await expect(page.locator("#contentGate")).not.toContainText(/\d+\s*ไฟล์/);
  } finally { releaseBootstrap(); releaseStatus(); releaseCover(); }
});

test("startup explains JavaScript is required and keeps public links visible when scripts are disabled", async ({ browser, onlineApi }) => {
  const backend = await onlineApi(route => json(route, { ok: false }, 503));
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: test.info().project.use.viewport });
  try {
    const page = await context.newPage();
    await page.goto(backend.origin + "/?theme=christmas");
    await expect(page.locator("#startupPreview")).toBeVisible();
    await expect(page.locator("#contentNoScript")).toBeVisible();
    await expect(page.locator("#contentNoScript")).toContainText("เปิด JavaScript");
    await expect(page.locator("#contentStartupMessage")).toBeHidden();
    await expect(page.locator(".content-loader-panel")).toBeHidden();
    for (const href of ["/about.html", "/privacy.html", "/terms.html"]) {
      await expect(page.locator(`#contentPreview a[href="${href}"]`)).toBeVisible();
    }
    expect(backend.requests).toHaveLength(0);
  } finally { await context.close(); }
});

test("startup reveals only decoded cover pixels and ignores late artwork from a previous season", async ({ page, onlineApi }) => {
  const status = await signedContentStatus();
  const backend = await onlineApi(route => json(route, status));
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode;
    window.fixtureCoverDecodes = [];
    HTMLImageElement.prototype.decode = function() {
      const pending = decode.call(this);
      if (!this.closest(".content-loader-cover")) return pending;
      const src = this.src;
      return pending.then(() => new Promise(resolve => window.fixtureCoverDecodes.push({ src, resolve })));
    };
  });
  await page.goto(backend.origin + "/?theme=default");
  await expect(page.locator("#contentDownload")).toBeVisible({ timeout: 15000 });
  await page.waitForFunction(() => window.fixtureCoverDecodes.length === 1);
  const cover = page.locator(".content-loader-cover img");
  await expect(cover).toHaveCSS("visibility", "hidden");
  await expect(page.locator("#contentGate")).toHaveAttribute("data-cover-fallback", "preview");
  await page.evaluate(async () => {
    const { startupMetadata } = await import("/assets/content-loader/startupAssets.js");
    document.getElementById("contentGate").dataset.festival = "songkran";
    document.querySelector(".content-loader-cover img").src = startupMetadata("songkran").cover.url;
  });
  await page.waitForFunction(() => window.fixtureCoverDecodes.length === 2);
  await page.evaluate(() => window.fixtureCoverDecodes[0].resolve());
  await expect(cover).toHaveCSS("visibility", "hidden");
  await expect(page.locator("#contentGate")).toHaveAttribute("data-cover-state", "loading");
  await page.evaluate(() => window.fixtureCoverDecodes[1].resolve());
  await expect(cover).toHaveCSS("visibility", "visible");
  await expect(page.locator("#contentGate")).toHaveAttribute("data-cover-state", "ready");
  await expect(page.locator("#contentGate")).not.toHaveAttribute("data-cover-fallback");
  await expect(page.locator("#contentGate")).toHaveAttribute("data-festival", "songkran");
});

test("startup keeps download controls usable when both artwork decoders fail", async ({ page, onlineApi }) => {
  const status = await signedContentStatus();
  const backend = await onlineApi(route => json(route, status));
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function() {
      return this.id === "startupPreview" || this.closest(".content-loader-cover")
        ? Promise.reject(new Error("Synthetic unsupported image decode")) : decode.call(this);
    };
  });
  await page.goto(backend.origin + "/?theme=christmas");
  await expect(page.locator("#contentDownload")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#contentGate")).toHaveAttribute("data-cover-fallback", "text");
  await expect(page.locator("#contentGate")).toHaveAttribute("data-festival", "christmas");
  await expect(page.locator(".content-loader-cover")).toBeHidden();
  await expect(page.locator("#contentMessage")).toContainText(/[\d.]+ (KB|MB)/);
  await expect(page.locator("#appShell")).toBeHidden();
});

test("startup waits for inline decoding but a stalled decoder has a bounded text fallback", async ({ page, onlineApi }) => {
  const status = await signedContentStatus();
  const backend = await onlineApi(route => json(route, status));
  await page.clock.install({ time: new Date("2026-12-12T12:00:00Z") });
  await page.clock.pauseAt(new Date("2026-12-12T12:00:01Z"));
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function() {
      return this.id === "startupPreview" || this.closest(".content-loader-cover")
        ? new Promise(() => {}) : decode.call(this);
    };
  });
  await page.goto(backend.origin + "/?theme=default");
  await expect(page.locator("#contentGate")).toHaveAttribute("data-phase", "offer", { timeout: 15000 });
  await expect(page.locator("#contentGate")).toHaveAttribute("data-preview-state", "loading");
  await expect(page.locator(".content-loader-panel")).toBeHidden();
  await expect(page.locator("#contentPreview")).toBeVisible();
  await page.clock.fastForward(1499);
  await expect(page.locator(".content-loader-panel")).toBeHidden();
  await page.clock.fastForward(1);
  await expect(page.locator("#contentDownload")).toBeVisible();
  await expect(page.locator("#contentGate")).toHaveAttribute("data-preview-state", "fallback");
  await expect(page.locator("#contentGate")).toHaveAttribute("data-cover-fallback", "text");
  await expect(page.locator(".content-loader-cover")).toBeHidden();
});

test("a previous HTML shell remains usable with the new bootstrap during deployment", async ({ page, onlineApi }) => {
  const status = await signedContentStatus();
  const backend = await onlineApi(route => json(route, status));
  await page.route(url => url.pathname === "/", async route => {
    const response = await route.fetch();
    const html = await response.text();
    const previewStart = html.indexOf('<div id="contentPreview"');
    const panelStart = html.indexOf('<section class="content-loader-panel"', previewStart);
    expect(previewStart).toBeGreaterThan(0);
    expect(panelStart).toBeGreaterThan(previewStart);
    const oldMarkup = (html.slice(0, previewStart) + html.slice(panelStart))
      .replace('<section class="content-loader-panel" hidden>', '<section class="content-loader-panel">')
      .replace('alt="Zombies vs Towers" style="visibility: hidden"', 'alt="Zombies vs Towers"');
    await route.fulfill({ response, body: oldMarkup });
  });
  await page.goto(backend.origin);
  await expect(page.locator("#startupPreview")).toHaveCount(0);
  await expect(page.locator("#contentDownload")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#contentGate")).toHaveAttribute("aria-labelledby", "contentTitle");
  await expect(page.locator("#contentMessage")).toContainText(/[\d.]+ (KB|MB)/);
  await expect(page.locator("#appShell")).toBeHidden();
});

test("the full download offer fits one screen and shows sizes without file counts", async ({ page, onlineApi }) => {
  const status = await signedContentStatus();
  const backend = await onlineApi(route => json(route, status));
  await page.goto(backend.origin);
  const info = page.locator("#contentInfo");
  await expect(page.locator("#contentMessage")).toContainText(/[\d.]+ (KB|MB)/, { timeout: 15000 });
  await expect(page.locator("#contentCleanup")).toBeHidden();
  await info.locator("summary").click();
  const { manifest } = JSON.parse(await readFile(new URL("../content/manifest.json", import.meta.url), "utf8"));
  await expect(page.locator("#contentPacks li")).toHaveCount(manifest.packs.length);
  await expect(page.locator("#contentDetail")).toContainText(manifest.version);
  await page.locator("#contentCleanup").click();
  await expect(page.locator("#contentStorageResult")).toContainText("ล้างไฟล์เก่า");
  await expect(page.locator("#contentGate")).not.toContainText(/\d+\s*ไฟล์/);

  for (const [width, height] of [[280, 320], [280, 520], [320, 568], [390, 844], [480, 270], [568, 320], [844, 390], [1366, 768]]) {
    await page.setViewportSize({ width, height });
    const outside = await page.evaluate(() => {
      const panel = document.querySelector(".content-loader-panel");
      const bounds = panel.getBoundingClientRect();
      const issues = [];
      for (const el of [document.scrollingElement, document.body, document.getElementById("contentGate"), panel]) {
        if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) issues.push(el.id || el.tagName);
      }
      for (const el of panel.querySelectorAll("h2, p, a, button:not([hidden]), summary, li, small")) {
        const r = el.getBoundingClientRect();
        if (!r.height || r.top < bounds.top || r.left < bounds.left || r.bottom > bounds.bottom || r.right > bounds.right) {
          issues.push(el.id || el.innerText);
        }
      }
      return issues;
    });
    expect(outside, `${width}×${height}`).toEqual([]);
  }
  await info.locator("summary").click();
  await expect(page.locator("#contentStorage")).toBeHidden();
  await expect(page.locator("#contentDownload")).toBeInViewport();
  await page.setViewportSize({ width: 568, height: 320 });
  const panel = await page.locator(".content-loader-panel").boundingBox();
  const cover = await page.locator(".content-loader-cover img").boundingBox();
  const button = await page.locator("#contentDownload").boundingBox();
  const summary = await info.locator("summary").boundingBox();
  expect(cover.x + cover.width).toBeLessThanOrEqual(button.x);
  expect(summary.y + summary.height).toBeLessThanOrEqual(panel.y + panel.height);
});

test("a missing festival cover keeps its inline theme preview without blocking the update", async ({ page, onlineApi }) => {
  const status = await signedContentStatus();
  const backend = await onlineApi(route => json(route, status));
  await page.route("**/assets/content-loader/festivals/songkran.webp*", route => route.fulfill({ status: 404, body: "" }));
  await page.goto(backend.origin + "/?theme=songkran");
  await expect(page.locator("#contentDownload")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#contentGate")).toHaveAttribute("data-festival", "songkran");
  await expect(page.locator("#contentGate")).toHaveAttribute("data-cover-fallback", "preview");
  await expect(page.locator("#contentGate")).toHaveAttribute("data-preview-state", "ready");
  const cover = page.locator(".content-loader-cover img");
  await expect(cover).toHaveAttribute("src", /\/assets\/content-loader\/festivals\/songkran\.webp\?v=[a-f0-9]{64}/);
  await expect(cover).toHaveCSS("visibility", "hidden");
  await page.locator("#startupPreview").evaluate(img => img.decode());
  expect(await page.locator(".content-loader-cover").evaluate(el => el.style.backgroundImage)).toMatch(/^url\("data:image\/webp;base64,/);
});

test("unavailable public startup keeps the game covered and preserves the old local save", async ({ page }) => {
  const requests = [];
  page.on("request", request => requests.push(request.url()));
  await page.addInitScript(() => {
    localStorage.setItem("tvz_play_mode", "legacy");
    localStorage.setItem("tvz_local_player", "original campaign bytes");
  });
  await page.route(url => url.pathname === "/", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(' data-zvt-development="true"', "") });
  });
  await page.route("**/api/**", route => json(route, { ...config, onlineEnabled: false, configured: false }));
  await page.goto("/#legacy");
  await expect(page.locator("#contentRetry")).toBeVisible();
  await expect(page.locator("#deployBtn")).toBeDisabled();
  await expect(page.locator("#appShell")).toBeHidden();
  await expect(page.locator("#accountPage")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("tvz_local_player"))).toBe("original campaign bytes");
  expect(await page.evaluate(() => typeof window.zvtContent.chooseLegacy)).toBe("undefined");
  expect(requests.filter(url => /accounts\.google|challenges\.cloudflare/.test(url))).toEqual([]);
  expect(requests.filter(url => /\/api\//.test(url))).toHaveLength(1);
});

test("online welcome requires an account on a narrow screen and only exports the old local save", async ({ page }) => {
  const providerRequests = [];
  page.on("request", request => { if (/accounts\.google|challenges\.cloudflare/.test(request.url())) providerRequests.push(request.url()); });
  await page.addInitScript(() => {
    localStorage.setItem("tvz_play_mode", "legacy");
    localStorage.setItem("tvz_local_player", "preserved local bytes");
  });
  await page.route("**/api/config", route => json(route, config));
  await page.route("**/api/auth/session", route => json(route, { authenticated: false }));
  await page.setViewportSize({ width: 280, height: 520 });
  await openAccountHarness(page, "#legacy");
  await expect(page.getByRole("dialog", { name: "เข้าสู่เกม" })).toBeVisible();
  expect(await page.evaluate(() => window.accountReady)).toBeUndefined();
  const overflow = await page.locator("#accountPage").evaluate(element => element.scrollWidth > element.clientWidth);
  expect(overflow).toBe(false);
  expect(providerRequests).toEqual([]);
  await expect(page.getByRole("button", { name: "เล่นเซฟในเครื่อง", exact: true })).toHaveCount(0);
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "ส่งออกเซฟเดิม", exact: true }).click();
  expect((await downloaded).suggestedFilename()).toBe("ZombiesVsTowers-legacy-save.json");
  await expect(page.locator("#accountPage")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("tvz_play_mode"))).toBe("legacy");
  expect(await page.evaluate(() => localStorage.getItem("tvz_local_player"))).toBe("preserved local bytes");
});

test("a remembered online account remains online during an outage and offers a retry", async ({ page }) => {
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
  await expect(page.locator("#contentLegacy")).toHaveCount(0);
  await page.locator("#contentRetry").click();
  await expect(page.locator("#contentGate")).toContainText("Online Alpha ยังไม่พร้อมให้บริการ");
  await expect(page.locator("#appShell")).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("tvz_play_mode"))).toBe("online");
  expect(await page.evaluate(() => localStorage.getItem("tvz_local_player"))).toBe(original);
});

test("signed-in play uses server state, keeps legacy bytes intact, and sends versioned name changes", async ({ page, onlineApi }) => {
  const providerRequests = [];
  page.on("request", request => {
    if (/accounts\.google|challenges\.cloudflare/.test(request.url())) providerRequests.push(request.url());
  });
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
  let revision = 0, authenticated = true, unauthenticatedSessionChecks = 0;
  const commands = [];
  const status = await signedContentStatus();
  const backend = await onlineApi(async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/status") return json(route, status);
    if (path === "/api/config") return json(route, config);
    if (path === "/api/auth/session") {
      if (!authenticated) unauthenticatedSessionChecks++;
      return json(route, authenticated ?
        { authenticated: true, player: { id: "online-player", name: "Cloud", role: "player" }, csrfToken: "csrf-online" } : { authenticated: false });
    }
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
  // This scenario performs two complete signed-content startups: first login
  // and the reload after logout. Each startup retains its own bounded wait.
  test.setTimeout(90000);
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
  await page.locator("#openMapThemeBtn").click();
  const festival = page.locator('#mapThemeList [data-theme="loy-krathong"]');
  await festival.click();
  await expect(festival).toHaveAttribute("aria-pressed", "true");
  expect(commands.at(-1)).toMatchObject({ command: "equipMapTheme", args: ["loy-krathong"] });
  expect((await service.api.getState()).playerData.mapTheme.equipped).toBe("loy-krathong");
  await page.locator("#closeMapThemeBtn").click();
  expect(await page.evaluate(() => window.legacyWrites)).toEqual([]);
  expect(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(original))).toEqual(original);
  await page.locator("#openLeaderboardBtn").click();
  await expect(page.locator("#leaderboardList")).toContainText("อันดับออนไลน์ยังไม่เปิด");
  await page.locator("#closeLeaderboardBtn").click();
  await page.locator("#openAccountBtn").click();
  await page.getByRole("button", { name: "ออกจากระบบ", exact: true }).click();
  // A cached release is re-hashed and pinned before account initialization.
  // Wait for that real startup, as above, before inspecting provider choices.
  await expect(page.getByRole("dialog", { name: "เข้าสู่เกม", exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.locator("#contentGate")).toBeHidden();
  await expect(page.locator("#deployBtn")).toBeDisabled();
  expect(unauthenticatedSessionChecks).toBeGreaterThan(0);
  expect(await page.evaluate(async () => ({
    controlled: Boolean(navigator.serviceWorker.controller),
    session: (await import("/scr/services/onlineTransport.js")).online.session,
  }))).toEqual({ controlled: true, session: null });
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google", exact: true })).toBeVisible();
  expect(providerRequests).toEqual([]);
  expect(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(original))).toEqual(original);
});

test("leaderboard names render as text and own-row highlighting uses player IDs", async ({ page }) => {
  await page.route("**/api/config", route => json(route, { ...config, environment: "development", onlineEnabled: false, configured: false }));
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
  const adTime = Date.now();
  let fixtureTime = adTime;
  // Advance Date for cadence assertions without running ten minutes of game
  // animation or timers. Claim expiry uses the same simulated server time.
  await page.clock.setFixedTime(adTime);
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
    if (path === "/api/events") return json(route, { events: [], serverTime: fixtureTime });
    if (path === "/api/state") return json(route, { state: await service.api.getState(), revision, playerId: "test-ads-player" });
    if (path === "/api/commands") {
      const body = request.postDataJSON();
      const result = await service.api[body.command](...body.args); revision++;
      return json(route, { result, state: await service.api.getState(), revision, playerId: "test-ads-player" });
    }
    if (path === "/api/ads/claims") {
      const body = request.postDataJSON(); claims.push(body);
      return json(route, { claimId: "claim-" + claims.length, placementId: body.placementId, expiresAt: fixtureTime + 300000, serverTime: fixtureTime,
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
  const shopAd = page.locator('[data-ad-placement="shop_free_reward"]');
  await expect(shopAd).toHaveCount(0);
  expect(claims).toHaveLength(1);
  await page.locator("#workshop .menu-close").click();
  // The shared ten-minute interval also applies between different Mock slots.
  fixtureTime = adTime + 599999;
  await page.clock.setFixedTime(fixtureTime);
  await page.locator("#workshopBtn").click();
  await expect(shopAd).toHaveCount(0);
  expect(claims).toHaveLength(1);
  await page.locator("#workshop .menu-close").click();
  fixtureTime = adTime + 600000;
  await page.clock.setFixedTime(fixtureTime);
  await page.locator("#workshopBtn").click();
  await expect(shopAd).toBeVisible();
  await shopAd.click();
  await page.locator("#gameActionAccept").click();
  await expect.poll(() => claims.length).toBe(2);
  await expect(page.locator("#advertisementWaiting")).toHaveCount(0);
  await expect(page.locator("#uxToast")).toContainText("ไม่มีโฆษณาพร้อมแสดง");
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
  await page.addStyleTag({ url: "/assets/content-loader/player-shell.css" });
  await page.evaluate(() => {
    window.accountInitialization = import("/scr/ui/accountUI.js").then(module => module.initializeAccount());
    window.accountInitialization.then(() => { window.accountReady = true; }, error => { window.accountInitError = error.message; });
  });
}

test("GitHub account UI keeps unavailable Google visible and only starts OAuth after the player confirms", async ({ page }) => {
  const providerRequests = [], starts = [];
  page.on("request", request => { if (/accounts\.google|challenges\.cloudflare|github\.com/.test(request.url())) providerRequests.push(request.url()); });
  await page.route("**/api/config", route => json(route, githubOnlyConfig));
  await page.route("**/api/auth/session", route => json(route, { authenticated: false }));
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", route => route.fulfill({ contentType: "application/javascript", body: fakeTurnstile }));
  await page.route("**/api/auth/github/start", route => {
    starts.push(route.request().postDataJSON());
    return json(route, { authorizationUrl: "https://github.com/login/oauth/authorize?client_id=unit&scope=&state=unit-state&code_challenge=unit-challenge&code_challenge_method=S256", expiresAt: Date.now() + 300000 });
  });
  await page.route("https://github.com/login/oauth/authorize**", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Unit provider fixture</title>Mock GitHub page; no external authorization performed." }));
  await page.setViewportSize({ width: 280, height: 520 });
  await openAccountHarness(page);
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย GitHub", exact: true })).toBeVisible();
  await expect(page.locator(".login-google")).toBeVisible();
  await expect(page.locator(".login-google")).toBeDisabled();
  await expect(page.locator("#loginAvailability")).toContainText("GitHub · Google ยังไม่พร้อม");
  await expect(page.getByRole("button", { name: "ตรวจสอบการเชื่อมต่ออีกครั้ง", exact: true })).toBeEnabled();
  expect(providerRequests).toEqual([]);
  expect(await page.locator("#accountPage").evaluate(element => element.scrollWidth > element.clientWidth)).toBe(false);
  await page.getByRole("button", { name: "เข้าสู่ระบบด้วย GitHub", exact: true }).click();
  await expect(page.locator(".login-github")).toBeHidden();
  await expect(page.locator(".login-github")).toBeDisabled();
  await expect(page.locator(".login-google")).toBeHidden();
  await expect(page.locator(".login-google")).toBeDisabled();
  await expect(page.locator(".login-divider")).toBeHidden();
  await expect(page.getByRole("button", { name: "ดำเนินการด้วย GitHub", exact: true })).toBeEnabled();
  expect(await page.locator("#accountPage").evaluate(element => element.scrollWidth > element.clientWidth)).toBe(false);
  expect(starts).toEqual([]);
  await page.getByRole("button", { name: "ดำเนินการด้วย GitHub", exact: true }).click();
  await expect(page).toHaveURL(/^https:\/\/github\.com\/login\/oauth\/authorize\?/);
  expect(starts).toEqual([{ turnstileToken: "unit-turnstile" }]);
  expect(providerRequests.some(url => url.includes("accounts.google"))).toBe(false);
});

test("GitHub stays first and Google remains visible while unavailable configuration is checked again", async ({ page }) => {
  let configuration = { ...config, authProviders: { google: true, github: true } };
  let holdConfiguration = false, releaseConfiguration;
  const configurationReady = new Promise(resolve => { releaseConfiguration = resolve; });
  const providers = [];
  page.on("request", request => { if (/accounts\.google|challenges\.cloudflare|\/api\/auth\/nonce/.test(request.url())) providers.push(request.url()); });
  await page.route("**/api/config", async route => {
    if (holdConfiguration) await configurationReady;
    return json(route, configuration);
  });
  await page.route("**/api/auth/session", route => json(route, { authenticated: false }));
  await openAccountHarness(page);
  await expect(page.locator(".login-github")).toBeVisible();
  await expect(page.locator(".login-google")).toBeVisible();
  await expect(page.locator(".login-google")).toBeEnabled();
  expect(await page.locator(".login-github").evaluate(github => Boolean(github.compareDocumentPosition(document.querySelector(".login-google")) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  configuration = { ...config, googleClientId: "", authProviders: { google: true, github: false } };
  await openAccountHarness(page);
  await expect(page.locator(".login-google")).toBeVisible();
  await expect(page.locator(".login-google")).toBeDisabled();
  await expect(page.locator(".login-github")).toBeVisible();
  await expect(page.locator(".login-github")).toBeDisabled();
  await expect(page.locator(".login-divider")).toBeVisible();
  await expect(page.locator("#loginAvailability")).toContainText("ยังไม่มีผู้ให้บริการเข้าสู่ระบบพร้อมใช้งาน");
  await expect(page.getByRole("button", { name: "ตรวจสอบการเชื่อมต่ออีกครั้ง", exact: true })).toBeEnabled();
  expect(await page.evaluate(() => window.accountReady)).toBeUndefined();
  holdConfiguration = true;
  configuration = { ...config, authProviders: { google: true, github: true } };
  try {
    await page.getByRole("button", { name: "ตรวจสอบการเชื่อมต่ออีกครั้ง", exact: true }).click();
    await expect(page.locator(".login-github")).toBeVisible();
    await expect(page.locator(".login-github")).toBeDisabled();
    await expect(page.locator(".login-google")).toBeVisible();
    await expect(page.locator(".login-google")).toBeDisabled();
    await expect(page.locator(".login-divider")).toBeVisible();
    await expect(page.locator("#loginAvailability")).toContainText("กำลังตรวจสอบการเชื่อมต่อและสถานะ Google");
    await page.locator(".login-google").dispatchEvent("click");
    expect(providers).toEqual([]);
  } finally { releaseConfiguration(); }
  await expect(page.locator(".login-google")).toBeEnabled();
  await expect(page.locator(".login-github")).toBeEnabled();
  await expect(page.getByRole("button", { name: "ตรวจสอบการเชื่อมต่ออีกครั้ง", exact: true })).toBeHidden();
  expect(await page.locator(".login-github").evaluate(github => Boolean(github.compareDocumentPosition(document.querySelector(".login-google")) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  expect(providers).toEqual([]);
  expect(await page.evaluate(() => window.accountReady)).toBeUndefined();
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
  await expect(page.locator("#accountPage .account-status img")).toHaveCount(0);
  expect(await page.evaluate(() => window.githubInjected)).toBeUndefined();
  expect(new URL(page.url()).searchParams.has("auth")).toBe(false);
  await page.route("**/api/auth/github/result", route => json(route, { authenticated: false, provider: "github", error: {
    code: "OAUTH_CANCELLED", message: "ยกเลิกการเข้าสู่ระบบด้วย GitHub แล้ว", status: 401,
  } }));
  await openAccountHarness(page, "?auth=github");
  await expect(page.locator("#accountPage")).toContainText("ยกเลิกการเข้าสู่ระบบด้วย GitHub แล้ว");
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย GitHub", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "เล่นเซฟในเครื่อง", exact: true })).toHaveCount(0);
});

test("GitHub offline start keeps the login gate open with no local-play fallback", async ({ page }) => {
  await page.route("**/api/config", route => json(route, githubOnlyConfig));
  await page.route("**/api/auth/session", route => json(route, { authenticated: false }));
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", route => route.fulfill({ contentType: "application/javascript", body: fakeTurnstile }));
  await page.route("**/api/auth/github/start", route => route.abort("internetdisconnected"));
  await openAccountHarness(page);
  await page.getByRole("button", { name: "เข้าสู่ระบบด้วย GitHub", exact: true }).click();
  await page.getByRole("button", { name: "ดำเนินการด้วย GitHub", exact: true }).click();
  await expect(page.locator("#accountPage")).toContainText("เชื่อมต่อบัญชีออนไลน์ไม่ได้");
  expect(new URL(page.url()).pathname).toBe("/privacy.html");
  expect(await page.evaluate(() => localStorage.getItem("tvz_play_mode"))).toBeNull();
  await expect(page.getByRole("button", { name: "เล่นเซฟในเครื่อง", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย GitHub", exact: true })).toBeEnabled();
  await expect(page.locator("#accountPage")).toBeVisible();
  expect(await page.evaluate(() => window.accountReady)).toBeUndefined();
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

async function googleLoginApi(page, authenticated = false) {
  const requests = { nonces: 0, submissions: [], sessions: 0 };
  const player = { id: "google-fixture-player", name: "Fixture", providers: ["google"] };
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/config") return json(route, config);
    if (path === "/api/auth/session") {
      requests.sessions++;
      return json(route, authenticated ? { authenticated, player, csrfToken: "fixture-session-csrf" } : { authenticated: false });
    }
    if (path === "/api/auth/nonce") {
      requests.nonces++;
      return json(route, { nonce: "fixture-nonce-" + requests.nonces, csrfToken: "fixture-login-csrf", expiresAt: Date.now() + 300000 });
    }
    if (path === "/api/auth/google") {
      requests.submissions.push(route.request().postDataJSON());
      authenticated = true;
      return json(route, { authenticated: true });
    }
    return json(route, { error: { code: "NOT_FOUND", message: "Unexpected test request" } }, 404);
  });
  return requests;
}

const fakeGoogle = `window.google = { accounts: { id: {
  initialize(options) { window.googleOptions = options; },
  renderButton(host) {
    const choice = document.createElement('button');
    choice.textContent = 'เลือกบัญชีทดสอบ';
    choice.onclick = () => window.googleOptions.callback({ credential: 'fixture-credential' });
    host.append(choice);
  },
  cancel() { window.googleCancelled = (window.googleCancelled || 0) + 1; }
} } };`;
async function googleLoginProviders(page) {
  await page.route("https://accounts.google.com/gsi/client", route => route.fulfill({ contentType: "application/javascript", body: fakeGoogle }));
  await page.route("https://challenges.cloudflare.com/turnstile/**", route => route.fulfill({
    contentType: "application/javascript", body: `window.turnstile = {
      render(host, options) { window.widgetOptions = options; return 'fixture-widget'; },
      remove() { window.widgetOptions = null; }
    };`,
  }));
}

test("the game login replaces the chooser with one Google or GitHub action and restores focus on cancel", async ({ page }) => {
  await googleLoginApi(page);
  await googleLoginProviders(page);
  await page.route("**/api/config", route => json(route, { ...config, authProviders: { github: true, google: true } }));
  await page.route("https://challenges.cloudflare.com/turnstile/**", route => route.fulfill({
    contentType: "application/javascript", body: fakeTurnstile,
  }));
  await page.goto("/");
  const github = page.locator(".login-github"), google = page.locator(".login-google");
  const cancel = page.getByRole("button", { name: "ยกเลิกการเข้าสู่ระบบ", exact: true });
  const githubMark = button => button.evaluate(el => getComputedStyle(el, "::before").maskImage);
  await expect(github).toBeVisible();
  expect(await githubMark(github)).toContain("image/svg+xml");
  await expect(google.locator("img")).toHaveJSProperty("naturalWidth", 48);
  for (const [choice, next] of [[google, "เลือกบัญชีทดสอบ"], [github, "ดำเนินการด้วย GitHub"]]) {
    await choice.click();
    const action = page.getByRole("button", { name: next, exact: true });
    await expect(action).toBeEnabled();
    await expect(page.locator(".login-options button:visible")).toHaveCount(2);
    await expect(google).toBeHidden();
    await expect(github).toBeHidden();
    if (choice === github) expect(await githubMark(action)).toContain("image/svg+xml");
    await cancel.click();
    await expect(choice).toBeFocused();
    await expect(google).toBeVisible();
    await expect(github).toBeVisible();
  }
});

test("a remembered valid session resumes at startup without a nonce or identity provider", async ({ page }) => {
  const requests = await googleLoginApi(page, true), providers = [];
  await page.addInitScript(() => {
    localStorage.setItem("tvz_play_mode", "online");
    localStorage.setItem("tvz_local_player", "unchanged legacy bytes");
  });
  page.on("request", request => { if (/accounts\.google|challenges\.cloudflare/.test(request.url())) providers.push(request.url()); });
  await openAccountHarness(page);
  await page.waitForFunction(() => window.accountReady === true);
  await expect(page.locator("#accountPage")).toHaveCount(0);
  expect(requests).toEqual({ nonces: 0, submissions: [], sessions: 1 });
  expect(providers).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("tvz_local_player"))).toBe("unchanged legacy bytes");
  expect(await page.evaluate(async () => (await import("/scr/services/onlineTransport.js")).online.mode)).toBe("online");
});

test("a valid account resumes despite a remembered local preference and legacy bookmark", async ({ page }) => {
  const requests = await googleLoginApi(page, true), providers = [];
  await page.addInitScript(() => localStorage.setItem("tvz_play_mode", "legacy"));
  page.on("request", request => { if (/accounts\.google|challenges\.cloudflare/.test(request.url())) providers.push(request.url()); });
  await openAccountHarness(page, "#legacy");
  await page.waitForFunction(() => window.accountReady === true);
  await expect(page.locator("#accountPage")).toHaveCount(0);
  expect(requests).toEqual({ nonces: 0, submissions: [], sessions: 1 });
  expect(providers).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("tvz_play_mode"))).toBe("online");
});

test("session outage retries stay available until the remembered account can resume", async ({ page }) => {
  const requests = await googleLoginApi(page, true), providers = [];
  page.on("request", request => { if (/accounts\.google|challenges\.cloudflare/.test(request.url())) providers.push(request.url()); });
  await page.addInitScript(() => localStorage.setItem("tvz_play_mode", "online"));
  await page.route("**/api/auth/session", route => json(route, { error: { code: "MAINTENANCE", message: "กำลังดูแลระบบ" } }, 503), { times: 2 });
  await openAccountHarness(page);
  const retry = page.getByRole("button", { name: "ตรวจสอบการเชื่อมต่ออีกครั้ง", exact: true });
  await expect(page.locator(".account-status")).toContainText("กำลังดูแลระบบ");
  await retry.click();
  await expect(retry).toBeEnabled();
  await expect(retry).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("tvz_play_mode"))).toBe("online");
  await retry.click();
  await page.waitForFunction(() => window.accountReady === true);
  await expect(page.locator("#accountPage")).toHaveCount(0);
  expect(requests).toEqual({ nonces: 0, submissions: [], sessions: 1 });
  expect(providers).toEqual([]);
});

test("Google hands off to a single picker and a cancelled SDK load cannot log in", async ({ page }) => {
  const requests = await googleLoginApi(page);
  await googleLoginProviders(page);
  let releaseScript;
  const scriptReady = new Promise(resolve => { releaseScript = resolve; });
  const providerLoads = [];
  page.on("request", request => { if (/accounts\.google|challenges\.cloudflare/.test(request.url())) providerLoads.push(request.url()); });
  await page.route("https://accounts.google.com/gsi/client", async route => {
    await scriptReady;
    await route.fulfill({ contentType: "application/javascript", body: fakeGoogle });
  });
  try {
    await openAccountHarness(page);
    const signIn = page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google", exact: true });
    await expect(signIn).toBeVisible();
    await expect(signIn).toBeEnabled();
    await expect(page.locator(".login-github")).toBeVisible();
    await expect(page.locator(".login-github")).toBeDisabled();
    expect(providerLoads).toEqual([]);
    await signIn.click();
    await expect(page.locator(".account-status")).toContainText("กำลังเตรียมปุ่ม Google");
    await expect(signIn).toBeHidden();
    await expect(page.locator(".login-google")).toBeDisabled();
    await expect(page.locator(".login-github")).toBeHidden();
    await expect(page.locator(".login-github")).toBeDisabled();
    await expect(page.locator(".login-divider")).toBeHidden();
    await page.locator(".login-google").dispatchEvent("click");
    await expect.poll(() => providerLoads.length).toBe(1);
    expect(requests.nonces).toBe(0);
    await page.getByRole("button", { name: "ยกเลิกการเข้าสู่ระบบ", exact: true }).click();
    await expect(signIn).toBeEnabled();
    releaseScript();
    await page.waitForFunction(() => Boolean(window.google?.accounts?.id));
    expect(requests.nonces).toBe(0);
    expect(requests.submissions).toEqual([]);
    expect(await page.evaluate(() => window.accountReady)).toBeUndefined();
    await signIn.click();
    await expect(page.getByRole("button", { name: "เลือกบัญชีทดสอบ", exact: true })).toBeVisible();
    await expect(signIn).toBeHidden();
    await expect(page.locator(".login-google")).toBeDisabled();
    expect(requests.nonces).toBe(1);
    expect(providerLoads).toHaveLength(1);
    await page.getByRole("button", { name: "ยกเลิกการเข้าสู่ระบบ", exact: true }).click();
    await expect(signIn).toBeEnabled();
  } finally { releaseScript(); }
});

test("fresh Google login selects an account before Turnstile and retries an expired challenge only on demand", async ({ page }) => {
  const requests = await googleLoginApi(page), challengeLoads = [];
  await googleLoginProviders(page);
  page.on("request", request => { if (request.url().includes("challenges.cloudflare.com")) challengeLoads.push(request.url()); });
  await page.setViewportSize({ width: 280, height: 520 });
  await openAccountHarness(page);
  const signIn = page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google", exact: true });
  const choose = page.getByRole("button", { name: "เลือกบัญชีทดสอบ", exact: true });
  await expect(signIn).toBeVisible();
  await expect(signIn).toBeEnabled();
  await signIn.click();
  await expect(choose).toBeVisible();
  await expect(signIn).toBeHidden();
  await expect(page.locator(".login-google")).toBeDisabled();
  expect(challengeLoads).toEqual([]);
  expect(await page.evaluate(() => ({ nonce: window.googleOptions.nonce, autoSelect: window.googleOptions.auto_select })))
    .toEqual({ nonce: "fixture-nonce-1", autoSelect: false });
  await choose.click();
  await page.waitForFunction(() => Boolean(window.widgetOptions));
  const options = await page.evaluate(() => {
    window.widgetOptions["before-interactive-callback"]();
    return [window.widgetOptions.appearance, window.widgetOptions.action, window.widgetOptions.retry];
  });
  expect(options).toEqual(["interaction-only", "login", "never"]);
  await expect(page.locator(".account-status")).toContainText("Cloudflare");
  expect(await page.locator("#accountPage").evaluate(element => element.scrollWidth > element.clientWidth)).toBe(false);
  await page.evaluate(() => window.widgetOptions["timeout-callback"]());
  await expect(signIn).toBeEnabled();
  expect(requests).toEqual({ nonces: 1, submissions: [], sessions: 2 });
  await signIn.click();
  await choose.click();
  await page.waitForFunction(() => Boolean(window.widgetOptions));
  await page.evaluate(() => window.widgetOptions.callback("fixture-proof"));
  await page.waitForFunction(() => window.accountReady === true);
  expect(requests.submissions).toEqual([{ credential: "fixture-credential", nonce: "fixture-nonce-2",
    csrfToken: "fixture-login-csrf", turnstileToken: "fixture-proof" }]);
  expect(challengeLoads).toHaveLength(1);
  expect(await page.evaluate(() => localStorage.getItem("tvz_play_mode"))).toBe("online");
});

test("cancelled Google picker callbacks cannot complete a later login attempt", async ({ page }) => {
  const requests = await googleLoginApi(page), challengeLoads = [];
  await googleLoginProviders(page);
  page.on("request", request => { if (request.url().includes("challenges.cloudflare.com")) challengeLoads.push(request.url()); });
  await openAccountHarness(page);
  const signIn = page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google", exact: true });
  await signIn.click();
  await expect(page.getByRole("button", { name: "เลือกบัญชีทดสอบ", exact: true })).toBeVisible();
  await page.evaluate(() => { window.oldGoogleCallback = window.googleOptions.callback; });
  await page.getByRole("button", { name: "ยกเลิกการเข้าสู่ระบบ", exact: true }).click();
  await expect(signIn).toBeVisible();
  await signIn.click();
  await expect(page.getByRole("button", { name: "เลือกบัญชีทดสอบ", exact: true })).toBeVisible();
  await page.evaluate(() => window.oldGoogleCallback({ credential: "obsolete-credential" }));
  await expect(page.getByRole("button", { name: "เลือกบัญชีทดสอบ", exact: true })).toBeVisible();
  expect(requests).toEqual({ nonces: 2, submissions: [], sessions: 3 });
  expect(challengeLoads).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("tvz_play_mode"))).toBeNull();
  await page.getByRole("button", { name: "ยกเลิกการเข้าสู่ระบบ", exact: true }).click();
});

test("cancelling verification discards the late callback and preserves the online login gate", async ({ page }) => {
  const requests = await googleLoginApi(page);
  await googleLoginProviders(page);
  await page.addInitScript(() => localStorage.setItem("tvz_local_player", "original legacy bytes"));
  await openAccountHarness(page);
  await page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google", exact: true }).click();
  await page.getByRole("button", { name: "เลือกบัญชีทดสอบ", exact: true }).click();
  await page.waitForFunction(() => Boolean(window.widgetOptions));
  await page.evaluate(() => { window.delayedProof = window.widgetOptions.callback; });
  await page.getByRole("button", { name: "ยกเลิกการเข้าสู่ระบบ", exact: true }).click();
  await page.evaluate(() => window.delayedProof("late-fixture-proof"));
  await expect(page.locator("#accountPage")).toBeVisible();
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google", exact: true })).toBeEnabled();
  expect(await page.evaluate(() => window.accountReady)).toBeUndefined();
  expect(await page.evaluate(() => localStorage.getItem("tvz_play_mode"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("tvz_local_player"))).toBe("original legacy bytes");
  expect(requests.submissions).toEqual([]);
});

test("a provider script failure remains retryable without creating a login nonce in the failed attempt", async ({ page }) => {
  const requests = await googleLoginApi(page);
  await googleLoginProviders(page);
  await page.route("https://accounts.google.com/gsi/client", route => route.abort("internetdisconnected"), { times: 1 });
  await openAccountHarness(page);
  const signIn = page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google", exact: true });
  await signIn.click();
  await expect(page.locator(".account-status")).toContainText("โหลดบริการเข้าสู่ระบบไม่สำเร็จ");
  await expect(signIn).toBeVisible();
  expect(requests.nonces).toBe(0);
  await signIn.click();
  await expect(page.getByRole("button", { name: "เลือกบัญชีทดสอบ", exact: true })).toBeVisible();
  expect(requests.nonces).toBe(1);
  await page.getByRole("button", { name: "ยกเลิกการเข้าสู่ระบบ", exact: true }).click();
});

test("account actions re-enable after delayed network success and failure", async ({ page }) => {
  await googleLoginApi(page, true);
  await page.addInitScript(() => localStorage.setItem("tvz_play_mode", "online"));
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  let release, failRequest = false, count = 0;
  await page.route("**/api/account/export", async route => {
    count++;
    expect(route.request().headers()["x-player-id"]).toBe("google-fixture-player");
    // Hold the actual browser request across tasks. An already resolved
    // Promise can hide use of event.currentTarget after event dispatch ends.
    await new Promise(resolve => { release = resolve; });
    return failRequest
      ? json(route, { error: { code: "MAINTENANCE", message: "ยังส่งออกไม่ได้ กรุณาลองใหม่" } }, 503)
      : json(route, { exportVersion: 1, playerId: "google-fixture-player" });
  });
  await openAccountHarness(page);
  await page.waitForFunction(() => window.accountReady === true);
  await page.evaluate(async () => (await import("/scr/ui/accountUI.js")).openAccountPage());
  const exportButton = page.getByRole("button", { name: "ดาวน์โหลดข้อมูลบัญชี", exact: true });
  for (const shouldFail of [false, true]) {
    failRequest = shouldFail; release = null;
    await exportButton.click();
    await expect(exportButton).toBeDisabled();
    await expect.poll(() => typeof release).toBe("function");
    const download = shouldFail ? null : page.waitForEvent("download");
    release();
    if (download) expect((await download).suggestedFilename()).toBe("ZombiesVsTowers-account.json");
    else await expect(page.locator("#accountPage .account-status")).toContainText("ยังส่งออกไม่ได้ กรุณาลองใหม่");
    await expect(exportButton).toBeEnabled();
  }
  expect(count).toBe(2);
  expect(errors).toEqual([]);
});

test("account management shows the refreshed identity and keeps confirmations and focus inside the dialog", async ({ page }) => {
  const player = { id: "15a493d4-1627-45fe-8b31-c6f295be501e", name: "ผู้เล่น & ทีม", providers: ["github"] };
  const mutations = [];
  page.on("request", request => {
    if (request.method() === "POST" && /\/api\/(?:auth\/logout|account\/delete)/.test(request.url())) mutations.push(request.url());
  });
  await page.route("**/api/auth/session", route => json(route, { authenticated: true, player, csrfToken: "fixture" }));
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
  await page.getByRole("button", { name: "โปรไฟล์ผู้เล่น", exact: true }).click();
  // Use the running profile and dialog stack with a cached account and a fresh session response.
  await page.evaluate(async player => {
    const { online } = await import("/scr/services/onlineTransport.js");
    online.mode = "online";
    online.session = { authenticated: true, player: { ...player, name: "Cached", providers: [] }, csrfToken: "fixture" };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { async writeText(value) {
      if (window.copiedPlayerId) throw new DOMException("Clipboard denied", "NotAllowedError");
      window.copiedPlayerId = value;
    } } });
  }, player);
  const opener = page.locator("#openAccountBtn");
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "บัญชีออนไลน์", exact: true });
  const close = dialog.getByRole("button", { name: "ปิด", exact: true });
  await expect(close).toBeFocused();
  await expect(dialog.getByRole("heading", { name: player.name, exact: true })).toBeVisible();
  await expect(dialog).toContainText("เข้าสู่ระบบด้วย GitHub");
  await expect(dialog.locator("code")).toHaveText(player.id);
  const copy = dialog.getByRole("button", { name: "คัดลอก Player ID" });
  await copy.click();
  await expect(dialog.getByRole("status")).toHaveText("คัดลอก Player ID แล้ว");
  expect(await page.evaluate(() => window.copiedPlayerId)).toBe(player.id);
  await copy.click();
  await expect(dialog.getByRole("status")).toContainText("คัดลอก Player ID ไม่สำเร็จ");
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "ส่งออกเซฟเดิม", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("ZombiesVsTowers-legacy-save.json");

  await page.setViewportSize({ width: 320, height: 480 });
  const scroller = dialog.locator(".account-scroll");
  expect(await scroller.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  for (const [label, title] of [
    ["ออกจากระบบทุกอุปกรณ์", "ออกจากระบบทุกอุปกรณ์?"],
    ["ลบข้อมูลบัญชี", "ลบข้อมูลบัญชีนี้?"],
  ]) {
    const action = dialog.getByRole("button", { name: label, exact: true });
    await action.scrollIntoViewIfNeeded();
    await expect(close).toBeInViewport();
    await action.click();
    const confirmation = page.getByRole("dialog", { name: title, exact: true });
    await confirmation.getByRole("button", { name: "ยกเลิก" }).click();
    await expect(action).toBeFocused();
  }
  expect(mutations).toEqual([]);
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("refresh keeps the lobby covered through account lookup and login artwork decoding", async ({ page }) => {
  await page.addInitScript(() => {
    window.exposedLobby = false;
    function observeFrame() {
      const shell = document.getElementById("appShell");
      if (shell && getComputedStyle(shell).visibility !== "hidden") window.exposedLobby = true;
      requestAnimationFrame(observeFrame);
    }
    requestAnimationFrame(observeFrame);
  });
  await page.route("**/api/config", route => json(route, config));
  await page.route("**/api/auth/session", route => json(route, { authenticated: false }));
  await page.goto("/");
  await expect(page.locator("#accountPage")).toBeVisible();

  let releaseConfig, releaseArt;
  const slowConfig = new Promise(resolve => { releaseConfig = resolve; });
  const slowArt = new Promise(resolve => { releaseArt = resolve; });
  await page.route("**/api/config", async route => { await slowConfig; await json(route, config); });
  await page.route("**/assets/art/login-outpost.webp", async route => { await slowArt; await route.continue(); });
  try {
    await page.reload({ waitUntil: "domcontentloaded" });
    const gate = page.locator("#contentGate");
    await expect(gate).toHaveAttribute("data-phase", "account");
    await expect(gate).toBeVisible();
    await expect(page.locator("#appShell")).toBeHidden();
    releaseConfig();
    await expect(page.locator("#accountPage")).toBeAttached();
    await expect(page.locator("#accountPage")).toBeHidden();
    await expect(gate).toBeVisible();
    releaseArt();
    await expect(page.locator("#accountPage")).toBeVisible();
    await expect(gate).toBeHidden();
    await expect(page.locator("#appShell")).toBeHidden();
    expect(await page.evaluate(() => window.exposedLobby)).toBe(false);
  } finally {
    releaseConfig(); releaseArt();
  }
});


test("cosmetic storefront shows honest future availability and applies only server-owned decorations", async ({ page }) => {
  const player = { id: "commerce-fixture-player", name: "ผู้เล่นร้านค้า", providers: ["github"] };
  let commerce = { checkoutReady: false, products: COMMERCE_PRODUCTS.map(product => ({ ...product, price: null, available: false })),
    entitlements: [], selected: { frame: null, badge: null } };
  const payments = [], providers = [];
  page.on("request", request => {
    if (request.url().includes("/api/purchases")) payments.push(request.url());
    if (/stripe\.com|googlesyndication/.test(request.url())) providers.push(request.url());
  });
  await page.route("**/api/auth/session", route => json(route, { authenticated: true, player, csrfToken: "fixture" }));
  await page.route("**/api/commerce/account", route => json(route, commerce));
  await page.route("**/api/commerce/equip", route => {
    const body = route.request().postDataJSON();
    commerce.selected[body.slot] = body.productId;
    return json(route, { equipped: true, ...body });
  });
  await page.goto("/privacy.html");
  await page.evaluate(async player => {
    const { online } = await import("/scr/services/onlineTransport.js");
    online.mode = "online"; online.config = { features: { battles: true } };
    online.session = { authenticated: true, player, csrfToken: "fixture" };
    (await import("/scr/ui/accountUI.js")).openAccountPage();
  }, player);
  await page.getByRole("button", { name: "ร้านของตกแต่ง", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "ร้านของตกแต่ง", exact: true })).toBeVisible();
  await expect(page.locator(".commerce-product")).toHaveCount(3);
  await expect(page.locator(".commerce-store .account-status")).toContainText("ยังไม่มีการเรียกเก็บเงิน");
  for (const control of await page.getByRole("button", { name: "เตรียมเปิดจำหน่าย", exact: true }).all()) await expect(control).toBeDisabled();
  expect(await page.locator(".commerce-store").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(payments).toEqual([]); expect(providers).toEqual([]);
  commerce = { ...commerce, entitlements: [{ product_id: "profile_frame_neon", status: "active" }, { product_id: "supporter_badge", status: "active" }],
    selected: { frame: null, badge: "supporter_badge" } };
  await page.evaluate(async () => (await import("/scr/ui/accountUI.js")).openCommercePage());
  await page.locator(".commerce-product").filter({ has: page.getByRole("heading", { name: "กรอบบัญชีนีออน", exact: true }) }).getByRole("button", { name: "ใช้ของตกแต่งนี้", exact: true }).click();
  await expect(page.locator(".commerce-product").filter({ has: page.getByRole("heading", { name: "กรอบบัญชีนีออน", exact: true }) }).getByRole("button", { name: "ถอดของตกแต่ง", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "กลับบัญชี", exact: true }).click();
  await expect(page.locator(".account-card")).toHaveClass(/commerce-frame-neon/);
  await expect(page.locator("[data-supporter-badge]")).toContainText("ผู้สนับสนุน");
  commerce.entitlements = [];
  await page.locator("#closeAccountBtn").click();
  await page.evaluate(async () => (await import("/scr/ui/accountUI.js")).openAccountPage());
  await expect(page.locator(".account-card")).not.toHaveClass(/commerce-frame-neon/);
  await expect(page.locator("[data-supporter-badge]")).toHaveCount(0);
  expect(payments).toEqual([]); expect(providers).toEqual([]);
});
