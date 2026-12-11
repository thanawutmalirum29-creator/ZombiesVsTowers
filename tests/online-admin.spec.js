import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { adminAssets } from "../server/adminAssets.generated.js";
import { encryptBackup } from "../scripts/backup-crypto.mjs";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const PLAYER = "22222222-2222-4222-8222-222222222222";
const THAI_TIMESTAMP = Date.parse("2026-12-11T10:00:00Z");
const CONTENT_POLICY = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

async function compiledAdmin(page) {
  // Production serves these compiled bytes only after Worker authorization.
  // The static test server deliberately exposes none of the private source paths.
  await page.route("**/admin/**", route => {
    const path = new URL(route.request().url()).pathname;
    const asset = adminAssets[path === "/admin/" ? "/admin/index.html" : path];
    if (!asset) return route.fulfill({ status: 404, body: "Not found" });
    return route.fulfill({ contentType: asset.type, body: asset.body,
      headers: { "Cache-Control": "no-store", "Content-Security-Policy": CONTENT_POLICY, "X-Frame-Options": "DENY" } });
  });
}

async function fixture(page, { authenticated = true, role = "admin", environment = "staging" } = {}) {
  let playerStatus = "active";
  let settings = {
    revision: 0, maintenance: false, registrationOpen: false, budgetLevel: "normal", adsMode: "OFF", adDailyLimit: 3,
    placements: { daily_reward_bonus: false, wave_reward_bonus: false, shop_free_reward: false, return_to_base: false },
  };
  const requests = [], mutations = [];
  await compiledAdmin(page);
  await page.route("**/api/**", route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    requests.push(path);
    if (path === "/api/auth/session") return json(route, authenticated ?
      { authenticated: true, player: { id: ADMIN, name: "เจ้าของทดสอบ", role }, csrfToken: "fixture-csrf" } : { authenticated: false });
    if (path === "/api/config") return json(route, { environment, ads: { mode: "OFF" } });
    expect(request.headers()["x-player-id"]).toBe(ADMIN);
    if (request.method() === "POST") {
      expect(request.headers()["x-csrf-token"]).toBe("fixture-csrf");
      mutations.push({ path, body: request.postDataJSON() });
    }
    if (path === "/api/admin/overview") return json(route, {
      asOf: THAI_TIMESTAMP, version: "fixture-only", settings,
      activity: { dau: 3, wau: 7, mau: 10 }, newPlayers: 1, returningPlayers: 2,
      economy: { commands: 8, waves: 0, moneyEarned: 10, moneySpent: 2, diamondsEarned: 0, diamondsSpent: 0 },
      retention: [{ day: 1, cohortDay: "2026-12-10", cohort: 0, returned: 0, rate: null }],
      platform: { workerRequests: null, rowsRead: null, rowsWritten: null, cpu: null, latency: null, errors: null, note: "ยังไม่เชื่อมข้อมูลจริง" },
      advertisements: { claims: [], confirmedRevenue: null }, backup: { verified: false, note: "ยังไม่มีผลกู้คืนจริง" },
    });
    if (path === "/api/admin/settings") {
      const body = request.postDataJSON();
      expect(body.expectedRevision).toBe(settings.revision);
      expect(body.confirmation).toBe("APPLY_SETTINGS");
      settings = { ...settings, ...body.changes, revision: settings.revision + 1 };
      return json(route, { settings, auditId: "fixture-settings-audit" });
    }
    if (path === "/api/admin/players") return json(route, {
      players: [{ id: PLAYER, display_name: "<img src=x onerror=alert(1)>", status: playerStatus, created_at: THAI_TIMESTAMP }], nextCursor: null,
    });
    if (path === "/api/admin/players/" + PLAYER) return json(route, {
      player: { id: PLAYER, display_name: "<img src=x onerror=alert(1)>", status: playerStatus, created_at: THAI_TIMESTAMP },
      state: { revision: 1, money: 100, diamonds: 0, level: 1, wave: 1, prestige: 0, inventory: { normal: 1 }, teams: [], modules: [] },
      transactions: [{ id: "fixture-transaction", command: "claimDailyLogin", base_revision: 0, result_revision: 1, created_at: THAI_TIMESTAMP }],
      flags: ["battle_verification_unavailable"],
    });
    if (path === "/api/admin/players/" + PLAYER + "/status") {
      const body = request.postDataJSON();
      expect(body.confirmation).toBe(PLAYER);
      playerStatus = body.status;
      return json(route, { ok: true, status: playerStatus, auditId: "fixture-status-audit" });
    }
    return json(route, { error: { code: "NOT_FOUND", message: "ไม่พบ fixture นี้" } }, 404);
  });
  return { requests, mutations, get settings() { return settings; }, get playerStatus() { return playerStatus; } };
}

test("private admin sources are absent from static assets and an unauthorized session reads no admin data", async ({ page, request }) => {
  for (const path of ["/admin/index.html", "/admin/admin.js", "/admin/admin.css", "/server/adminAssets.generated.js"]) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
  const state = await fixture(page, { authenticated: true, role: "player" });
  await page.goto("/admin/");
  await expect(page.locator("#notice")).toContainText("ไม่มีสิทธิ์ผู้ดูแล");
  await expect(page.locator("#dashboard")).toBeHidden();
  expect(state.requests).toEqual(["/api/auth/session"]);
  expect(state.mutations).toEqual([]);
});

test("compiled admin UI labels unknown metrics, escapes account text, and confirms authenticated changes on narrow screens", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const state = await fixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/");
  await expect(page.locator("#notice")).toContainText("โหลดข้อมูลล่าสุดแล้ว");
  await expect(page.locator("#platform dd")).toHaveText(Array(6).fill("ไม่มีข้อมูลจริง"));
  await expect(page.locator("#ad-summary")).toContainText("ไม่มีข้อมูลจริง");
  await expect(page.locator("#retention")).toContainText("ยังไม่มี cohort");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.getByRole("button", { name: "ตั้งค่า", exact: true }).click();
  await page.locator("#setting-maintenance").check();
  await page.locator("#save-settings").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(state.mutations).toEqual([]);
  await page.locator("#confirmation-cancel").click();
  expect(state.mutations).toEqual([]);
  await page.locator("#save-settings").click();
  await page.locator("#confirmation-accept").click();
  await expect(page.locator("#notice")).toHaveText("บันทึกการตั้งค่าและ audit log แล้ว");
  expect(state.settings.maintenance).toBe(true);
  expect(state.mutations[0].body).toEqual({ expectedRevision: 0, changes: { maintenance: true }, confirmation: "APPLY_SETTINGS" });

  await page.getByRole("button", { name: "ผู้เล่น", exact: true }).click();
  await page.getByRole("button", { name: "ค้นหา", exact: true }).click();
  await expect(page.locator(".player-row")).toContainText("<img src=x onerror=alert(1)>");
  await expect(page.locator("#player-list img")).toHaveCount(0);
  await page.locator(".player-row").click();
  await expect(page.locator("#detail-name")).toHaveText("<img src=x onerror=alert(1)>");
  await page.locator("#change-player-status").click();
  await expect(page.locator("#confirmation-accept")).toBeDisabled();
  await page.locator("#confirmation-input").fill("different-player");
  await expect(page.locator("#confirmation-accept")).toBeDisabled();
  expect(state.mutations).toHaveLength(1);
  await page.locator("#confirmation-input").fill(PLAYER);
  await page.locator("#confirmation-accept").click();
  await expect(page.locator("#notice")).toHaveText("บันทึกสถานะบัญชีแล้ว");
  expect(state.playerStatus).toBe("suspended");
  expect(state.mutations[1].body).toEqual({ status: "suspended", confirmation: PLAYER });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test("staging verification panel retries an uncertain request unchanged and bounds or stops sampling", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await fixture(page);
  const calls = [], receipts = new Map();
  let loseNextStep = true, holdNextStep = false, releaseStep;
  await page.route("**/api/admin/battle-verification**", async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    expect(request.headers()["x-player-id"]).toBe(ADMIN);
    if (request.method() === "GET") return json(route, { scenarios: ["starter", "mixed_140"], ticks: [30, 60, 120],
      release: { available: false, rulesetVersion: "fixture-rules", kernelHash: "fixture-hash" } });
    expect(request.headers()["x-csrf-token"]).toBe("fixture-csrf");
    const body = request.postDataJSON(); calls.push({ path, body });
    if (receipts.has(body.idempotencyKey)) return json(route, { ...receipts.get(body.idempotencyKey), replayed: true,
      measurements: { wallMs: 0.5, cpuMs: null, rowsRead: 2, rowsWritten: 0 } });
    const start = path.endsWith("/start");
    expect(Object.keys(body).sort()).toEqual(start ? ["idempotencyKey", "scenario"] : ["idempotencyKey", "runId", "sequence", "ticks"]);
    expect(body.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{16,96}$/);
    const result = { runId: start ? body.idempotencyKey : body.runId, scenario: "starter", sequence: start ? 0 : body.sequence,
      summary: { tick: start ? 0 : body.sequence * body.ticks, outcome: "ongoing" }, kernelHash: "fixture-hash",
      checkpointBytes: 4321, replayed: false, serverTime: THAI_TIMESTAMP,
      measurements: { wallMs: 3.125, cpuMs: null, rowsRead: 7, rowsWritten: 3 } };
    receipts.set(body.idempotencyKey, result);
    if (!start && loseNextStep) { loseNextStep = false; return route.abort("failed"); }
    if (!start && holdNextStep) { holdNextStep = false; await new Promise(resolve => { releaseStep = resolve; }); }
    return json(route, result);
  });
  await page.goto("/admin/");
  await expect(page.locator("#battle-verification-panel")).toBeVisible();
  await expect(page.locator("#verification-controls")).toBeHidden();
  expect(calls).toHaveLength(0);
  await page.locator("#verification-load").click();
  await expect(page.locator("#verification-release")).toContainText("Public gate: ปิด");
  expect(calls).toHaveLength(0);
  await page.locator("#verification-start").click();
  await expect(page.locator("#verification-step")).toBeEnabled();
  await page.locator("#verification-step").click();
  await expect(page.locator("#verification-retry")).toBeVisible();
  await expect(page.locator("#verification-step")).toBeDisabled();
  await page.locator("#verification-retry").click();
  await expect(page.locator("#verification-step")).toBeEnabled();
  expect(calls[2]).toEqual(calls[1]);
  await expect(page.locator("#verification-values")).toContainText("CPUยังไม่มีค่าจาก Cloudflare");
  await expect(page.locator("#verification-results")).toContainText("0.500");
  await page.locator("#verification-batch").click();
  await expect(page.locator("#verification-step")).toBeEnabled();
  expect(calls).toHaveLength(13); // one start, one uncertain step+retry, exactly ten more steps
  expect(calls.at(-1).body.sequence).toBe(11);
  holdNextStep = true;
  await page.locator("#verification-batch").click();
  await expect.poll(() => Boolean(releaseStep)).toBe(true);
  await page.locator("#verification-stop").click();
  releaseStep();
  await expect(page.locator("#verification-start")).toBeEnabled();
  await expect(page.locator("#verification-step")).toBeDisabled();
  expect(calls).toHaveLength(14);
  await expect(page.locator("#verification-message")).toContainText("หยุดการวัดแล้ว");
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#verification-download").click();
  const evidence = JSON.parse(await readFile(await (await downloadPromise).path(), "utf8"));
  expect(evidence.samples).toHaveLength(13);
  expect(evidence.samples.every(sample => sample.measurements.cpuMs === null)).toBe(true);
  expect(JSON.stringify(evidence)).not.toContain("fixture-csrf");
  expect(evidence.release.available).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test("production admin never exposes or requests the staging verification harness", async ({ page }) => {
  const state = await fixture(page, { environment: "production" });
  await page.goto("/admin/");
  await expect(page.locator("#notice")).toContainText("โหลดข้อมูลล่าสุดแล้ว");
  await expect(page.locator("#battle-verification-panel")).toBeHidden();
  expect(state.requests.some(path => path.includes("battle-verification"))).toBe(false);
  expect(state.mutations).toEqual([]);
});

test("built standalone backup tools create keys and decrypt a Node-encrypted backup locally, rejecting tampering", async ({ page }) => {
  // RSA generation may take longer on the WebKit CI runner. No real provider
  // or account is involved; these are disposable keys and a tiny SQL fixture.
  test.setTimeout(45000);
  const errors = [], cryptoRequests = [];
  let watchCrypto = false;
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (watchCrypto && new URL(request.url()).pathname !== "/favicon.ico") cryptoRequests.push(request.url());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/backup-tools.html");
  await expect(page.locator("#backup-key-output")).toBeHidden();
  await expect(page.locator("#backup-tool-message")).toHaveText("ยังไม่มีการสร้างกุญแจหรืออ่านไฟล์");
  watchCrypto = true;
  await page.locator("#generate-backup-key").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator("#backup-key-output")).toBeHidden();
  await page.locator("#confirmation-accept").click();
  await expect(page.locator("#backup-key-output")).toBeVisible({ timeout: 20000 });
  const publicPem = await page.locator("#backup-public-key").inputValue();
  expect(publicPem).toMatch(/^-----BEGIN PUBLIC KEY-----/);
  const privateDownloadPromise = page.waitForEvent("download");
  await page.locator("#download-backup-private").click();
  const privatePem = await readFile(await (await privateDownloadPromise).path(), "utf8");
  const plaintext = "CREATE TABLE restored_test(id TEXT);\nINSERT INTO restored_test VALUES ('ทดสอบ backup');\n";
  const envelope = encryptBackup(Buffer.from(plaintext), publicPem, THAI_TIMESTAMP);
  await page.locator("#encrypted-backup-file").setInputFiles({ name: "fixture.zvtbackup", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(envelope)) });
  await page.locator("#backup-private-file").setInputFiles({ name: "private.pem", mimeType: "text/plain", buffer: Buffer.from(privatePem) });
  const sqlPromise = page.waitForEvent("download");
  await page.locator("#decrypt-backup").click();
  const sql = await readFile(await (await sqlPromise).path(), "utf8");
  expect(sql).toBe(plaintext);
  await expect(page.locator("#backup-tool-message")).toContainText("ยังไม่ได้ restore ลงฐานข้อมูล");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const ciphertext = Buffer.from(envelope.ciphertext, "base64");
  ciphertext[0] ^= 1;
  const changed = { ...envelope, ciphertext: ciphertext.toString("base64") };
  await page.locator("#encrypted-backup-file").setInputFiles({ name: "tampered.zvtbackup", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(changed)) });
  await page.locator("#backup-private-file").setInputFiles({ name: "private.pem", mimeType: "text/plain", buffer: Buffer.from(privatePem) });
  let extraDownloads = 0;
  page.on("download", () => extraDownloads++);
  await page.locator("#decrypt-backup").click();
  await expect(page.locator("#backup-tool-message")).toContainText("ถอดรหัสไม่ได้");
  expect(extraDownloads).toBe(0);
  expect(cryptoRequests).toEqual([]);
  expect(errors).toEqual([]);
});
