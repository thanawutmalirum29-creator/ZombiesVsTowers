import assert from "node:assert/strict";
import { test } from "node:test";
import { OnlineTransport, PLAY_MODE_KEY, exportLegacyData, registerOnlineSynchronizer } from "../scr/services/onlineTransport.js";
import { createMemoryStorage } from "../scr/systems/gameService.js";

const enabled = { onlineEnabled: true, configured: true };
const response = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const fail = (code, status = 409) => response({ error: { code, message: code } }, status);
function fixture({ storage = createMemoryStorage(), commandHandler } = {}) {
  const server = { revision: 0, playerId: "player-a", money: 100, writes: 0, requests: [], receipts: new Map() };
  const payload = () => ({ playerId: server.playerId, revision: server.revision,
    state: { money: server.money, diamonds: 3, playerData: { name: "Online" } } });
  const fetcher = async (path, options) => {
    server.requests.push({ path, options });
    if (path === "/api/auth/session") return response({ authenticated: true, player: { id: server.playerId, name: "Online" }, csrfToken: "csrf-a" });
    if (path === "/api/config") return response(enabled);
    if (options.headers["X-Player-ID"] !== server.playerId) return fail("ACCOUNT_CHANGED");
    if (path === "/api/state") return response(payload());
    if (path === "/api/commands") {
      const body = JSON.parse(options.body);
      if (commandHandler) return commandHandler(body, server, payload);
      const prior = server.receipts.get(body.idempotencyKey);
      if (prior) return response({ ...payload(), result: { state: payload().state }, replayed: true });
      if (body.expectedRevision !== server.revision) return fail("REVISION_CONFLICT");
      server.revision++; server.writes++;
      server.money += 50;
      server.receipts.set(body.idempotencyKey, true);
      return response({ ...payload(), result: { state: payload().state, rewardMoney: 50 }, replayed: false });
    }
    if (path === "/api/query") return response({ result: { quests: [] } });
    if (path.startsWith("/api/auth/logout")) return response({ ok: true });
    return fail("NOT_FOUND", 404);
  };
  let count = 0;
  const transport = new OnlineTransport({ storage, fetcher, makeId: () => "command-" + String(++count).padStart(20, "0") });
  transport.config = enabled;
  return { transport, server, storage, fetcher };
}

async function connected(options) {
  const data = fixture(options);
  await data.transport.enterOnline();
  await data.transport.invoke("getState", [{ restartWave: true }]);
  return data;
}

test("session resumption distinguishes an expired login from a network failure without importing Legacy", async () => {
  const { transport, storage, server, fetcher } = fixture();
  storage.setItem("tvz_local_player", "preserved legacy bytes");
  transport.fetcher = (path, options) => path === "/api/auth/session"
    ? Promise.resolve(response({ authenticated: false })) : fetcher(path, options);
  assert.equal(await transport.resumeSession(), false);
  assert.equal(transport.mode, "legacy");
  assert.equal(storage.getItem(PLAY_MODE_KEY), null);
  transport.fetcher = () => Promise.resolve(fail("MAINTENANCE", 503));
  await assert.rejects(transport.resumeSession(), { code: "MAINTENANCE" });
  assert.equal(storage.getItem(PLAY_MODE_KEY), null);
  transport.fetcher = fetcher;
  assert.equal(await transport.resumeSession(), true);
  assert.equal(transport.mode, "online");
  assert.equal(storage.getItem(PLAY_MODE_KEY), "online");
  assert.equal(storage.getItem("tvz_local_player"), "preserved legacy bytes");
  assert.deepEqual(server.requests.map(request => request.path), ["/api/auth/session"]);
});

test("aborted session and config requests ignore late responses even if the network implementation ignores abort", async t => {
  for (const operation of ["readSession", "loadConfig"]) await t.test(operation, async () => {
    let release;
    const deferred = new Promise(resolve => { release = resolve; });
    const { transport } = fixture();
    const initialSession = transport.session, initialConfig = transport.config;
    transport.fetcher = () => deferred;
    const controller = new AbortController();
    const pending = transport[operation]({ signal: controller.signal });
    controller.abort();
    release(response({ ...enabled, authenticated: true, player: { id: "late-account", name: "Late" }, csrfToken: "late-fixture", serverTime: 5000 }));
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(transport.session, initialSession);
    assert.equal(transport.config, initialConfig);
    assert.equal(transport.serverClock, null);
    assert.equal(transport.mode, "legacy");
  });
});

test("cancelled Google and GitHub submissions cannot select online mode after their response arrives", async t => {
  for (const provider of ["google", "github"]) await t.test(provider, async () => {
    let release;
    const paths = [], storage = createMemoryStorage();
    const deferred = new Promise(resolve => { release = resolve; });
    const transport = new OnlineTransport({ storage, fetcher: path => { paths.push(path); return deferred; } });
    transport.config = { ...enabled, authProviders: { google: true, github: true } };
    const controller = new AbortController();
    const pending = provider === "google"
      ? transport.loginGoogle({ credential: "fixture-credential", nonce: "fixture-nonce", csrfToken: "fixture-csrf", turnstileToken: "fixture-proof" }, { signal: controller.signal })
      : transport.beginGithubLogin("fixture-proof", { signal: controller.signal });
    controller.abort();
    release(response({ authenticated: true, authorizationUrl: "https://github.com/login/oauth/authorize?state=fixture-state" }));
    await assert.rejects(pending, { name: "AbortError" });
    assert.deepEqual(paths, [provider === "google" ? "/api/auth/google" : "/api/auth/github/start"]);
    assert.equal(transport.mode, "legacy");
    assert.equal(transport.session, null);
    assert.equal(storage.getItem(PLAY_MODE_KEY), null);
  });
});

test("cancelling online entry while content verification is pending keeps public commands blocked", async t => {
  const descriptors = Object.fromEntries(["window", "navigator", "indexedDB"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  let verified, started, registrations = 0;
  const contentStarted = new Promise(resolve => { started = resolve; });
  const contentReady = new Promise(resolve => { verified = resolve; });
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: { zvtContent: {
      ensureOnlineReady: () => { started(); return contentReady; },
      registerSynchronizer: () => { registrations++; },
    } } },
    navigator: { configurable: true, value: { locks: { request: (_key, operation) => operation() } } },
    indexedDB: { configurable: true, value: {} },
  });
  t.after(() => {
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  });
  const { transport, storage } = fixture();
  const controller = new AbortController();
  const pending = transport.enterOnline({ signal: controller.signal });
  await contentStarted;
  controller.abort();
  assert.throws(() => transport.chooseLegacy(), { code: "ONLINE_REQUIRED" });
  verified();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(transport.mode, "pending");
  await assert.rejects(transport.invoke("getState"), { code: "SESSION_REQUIRED" });
  assert.equal(storage.getItem(PLAY_MODE_KEY), null);
  assert.equal(registrations, 0);
});

test("the local adapter requires both a local origin and the explicit development marker", async t => {
  const originals = Object.fromEntries(["window", "location"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.after(() => {
    for (const [key, descriptor] of Object.entries(originals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  });
  for (const [hostname, development, permitted] of [
    ["game.example", false, false], ["game.example", true, false], ["127.0.0.1", false, false], ["127.0.0.1", true, true],
  ]) {
    Object.defineProperties(globalThis, {
      window: { configurable: true, value: { zvtContent: { development } } },
      location: { configurable: true, value: { hostname } },
    });
    const storage = createMemoryStorage({ [PLAY_MODE_KEY]: "legacy", tvz_local_player: "unchanged original save" });
    const transport = new OnlineTransport({ storage });
    assert.equal(transport.mode, permitted ? "legacy" : "pending");
    if (permitted) transport.chooseLegacy();
    else {
      assert.throws(() => transport.chooseLegacy(), { code: "ONLINE_REQUIRED" });
      await assert.rejects(transport.invoke("startWave"), { code: "SESSION_REQUIRED" });
    }
    assert.equal(storage.getItem("tvz_local_player"), "unchanged original save");
  }
});

test("Google is offered only with an enabled provider and a configured client ID", () => {
  const { transport } = fixture();
  transport.config = { ...enabled, authProviders: { google: true, github: true } };
  assert.equal(transport.providerAvailable("github"), true);
  assert.equal(transport.providerAvailable("google"), false);
  transport.config.googleClientId = "fixture-client";
  assert.equal(transport.providerAvailable("google"), true);
  transport.config.authProviders.google = false;
  assert.equal(transport.providerAvailable("google"), false);
});

test("the public game API rejects a stale local mode without reading or changing campaign storage", async t => {
  const { online } = await import("../scr/services/onlineTransport.js");
  const { api, committedMirror } = await import("../scr/systems/api.js");
  const originals = Object.fromEntries(["window", "location", "localStorage"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const mode = online.mode, accesses = [];
  t.after(() => {
    online.mode = mode;
    for (const [key, descriptor] of Object.entries(originals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  });
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: { zvtContent: { development: false } } },
    location: { configurable: true, value: { hostname: "game.example" } },
    localStorage: { configurable: true, value: {
      getItem(key) { accesses.push(["read", key]); return "original campaign bytes"; },
      setItem(key) { accesses.push(["write", key]); },
      removeItem(key) { accesses.push(["delete", key]); },
    } },
  });
  online.mode = "legacy";
  await assert.rejects(api.getState(), { code: "ONLINE_REQUIRED" });
  await assert.rejects(api.startWave(), { code: "ONLINE_REQUIRED" });
  assert.equal(committedMirror(), null);
  assert.deepEqual(accesses, []);
});

test("mutations serialize revisions and carry CSRF plus the expected player identity", async () => {
  const { transport, server } = await connected();
  await Promise.all([transport.invoke("claimDailyLogin"), transport.invoke("claimAchievement", ["kill_100"])]);
  const requests = server.requests.filter(r => r.path === "/api/commands");
  assert.deepEqual(requests.map(r => JSON.parse(r.options.body).expectedRevision), [0, 1]);
  assert.notEqual(JSON.parse(requests[0].options.body).idempotencyKey, JSON.parse(requests[1].options.body).idempotencyKey);
  for (const { options } of requests) {
    assert.equal(options.credentials, "same-origin");
    assert.equal(options.headers["X-CSRF-Token"], "csrf-a");
    assert.equal(options.headers["X-Player-ID"], "player-a");
  }
  assert.equal(transport.state.money, 200);
  assert.equal(await transport.readPending(), null);
});

test("GitHub start validates navigation and private callback errors never become authenticated sessions", async () => {
  const storage = createMemoryStorage(), requests = [];
  let destination = "https://attacker.example/login", result = { authenticated: false,
    error: { code: "BETA_ACCESS_REQUIRED", message: "รออนุญาต", status: 403, details: { identity: "github:100" } } };
  const transport = new OnlineTransport({ storage, fetcher: async (path, options) => {
    requests.push({ path, options });
    if (path === "/api/auth/github/start") return response({ authorizationUrl: destination, expiresAt: 999999 });
    if (path === "/api/auth/github/result") return response(result);
    if (path === "/api/auth/session") return response({ authenticated: true, player: { id: "github-player", name: "Server name" }, csrfToken: "csrf-github" });
    throw Error("Unexpected mock request");
  } });
  transport.config = { ...enabled, authProviders: { github: true, google: false } };
  assert.equal(transport.providerAvailable("github"), true);
  assert.equal(transport.providerAvailable("google"), false);
  await assert.rejects(transport.beginGithubLogin("turnstile"), { code: "INVALID_RESPONSE" });
  assert.equal(storage.getItem(PLAY_MODE_KEY), null);
  destination = "https://github.com/login/oauth/authorize?state=mock-state";
  assert.equal((await transport.beginGithubLogin("turnstile")).authorizationUrl, destination);
  assert.equal(storage.getItem(PLAY_MODE_KEY), "online");
  await assert.rejects(transport.completeGithubLogin(), error => error.code === "BETA_ACCESS_REQUIRED" && error.details.identity === "github:100");
  assert.equal(transport.session, null);
  result = { authenticated: true, provider: "github" };
  await transport.completeGithubLogin();
  assert.equal(transport.mode, "online");
  assert.equal(transport.session.player.id, "github-player");
  for (const request of requests) assert.equal(request.options.headers["X-CSRF-Token"], undefined);
});

test("session refresh cannot replace an active account and authoritative name updates reach the account menu", async () => {
  const { transport, server } = await connected();
  transport.acceptState({ playerId: server.playerId, revision: 1, state: { money: 100, playerData: { name: "ชื่อใหม่" } } });
  assert.equal(transport.session.player.name, "ชื่อใหม่");
  server.playerId = "different-account";
  await assert.rejects(transport.readSession(), { code: "ACCOUNT_CHANGED" });
  assert.equal(transport.session.player.id, "player-a");
});

test("repeated online entry reconnects account and battle once and removes handlers at account lifecycle boundaries", async t => {
  const original = Object.fromEntries(["window", "navigator", "indexedDB"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const callbacks = new Set(), order = [];
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: { zvtContent: {
      ensureOnlineReady: async () => {},
      registerSynchronizer(callback) { callbacks.add(callback); return () => callbacks.delete(callback); },
    } } },
    navigator: { configurable: true, value: { locks: { request: (_name, operation) => operation() } } },
    indexedDB: { configurable: true, value: {} },
  });
  const { transport, server, storage, fetcher } = fixture();
  const unsubscribeBattle = registerOnlineSynchronizer(async ({ transport: current }) => {
    assert.equal(current, transport);
    assert.equal(current.state.money, 150, "battle recovery sees the recovered authoritative account");
    await Promise.resolve(); order.push("battle");
  });
  t.after(() => {
    transport.detachContentSynchronizer(); unsubscribeBattle();
    for (const [key, descriptor] of Object.entries(original)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  let authenticated = true;
  transport.fetcher = async (path, options) => {
    if (path === "/api/auth/session" && !authenticated) return response({ authenticated: false });
    if (path === "/api/account/delete") return response({ deleted: true });
    if (path === "/api/commands") order.push("pending");
    if (path === "/api/state") order.push("state");
    return fetcher(path, options);
  };
  await transport.enterOnline();
  const obsolete = [...callbacks][0];
  await transport.enterOnline();
  assert.equal(callbacks.size, 1);
  await assert.rejects(obsolete(), { code: "ACCOUNT_CHANGED" });
  storage.setItem("tvz_online_pending:player-a", JSON.stringify({ playerId: "player-a", body: {
    command: "claimDailyLogin", args: [], expectedRevision: 0, idempotencyKey: "original-pending-command-001",
  } }));
  for (const callback of [...callbacks]) await callback();
  assert.deepEqual(order, ["pending", "state", "battle"]);
  assert.equal(server.writes, 1);
  assert.equal(await transport.readPending(), null);

  await transport.logout(); assert.equal(callbacks.size, 0);
  await transport.enterOnline(); assert.equal(callbacks.size, 1);
  order.length = 0;
  for (const callback of [...callbacks]) await callback();
  assert.deepEqual(order, ["state", "battle"], "re-login has one awaited account/battle recovery");
  authenticated = false;
  await transport.readSession(); assert.equal(callbacks.size, 0);
  assert.equal(transport.mode, "online", "expiry does not silently select Legacy");
  authenticated = true;
  await transport.enterOnline();
  assert.throws(() => transport.chooseLegacy(), { code: "ONLINE_REQUIRED" });
  assert.equal(callbacks.size, 1, "a rejected local-mode switch keeps online synchronization attached");
  await transport.logout(); assert.equal(callbacks.size, 0);
  await transport.enterOnline();
  await transport.deleteAccount(); assert.equal(callbacks.size, 0);
});

test("lost responses survive reload and replay the original command exactly once", async () => {
  let lost = false;
  const { transport, server, storage, fetcher } = await connected({ commandHandler: (body, state, payload) => {
    if (!state.receipts.has(body.idempotencyKey)) {
      state.money += 50; state.revision++; state.writes++;
      state.receipts.set(body.idempotencyKey, true);
    }
    if (!lost) { lost = true; throw Error("response lost after commit"); }
    return response({ ...payload(), result: { rewardMoney: 50, state: payload().state }, replayed: true });
  } });
  await assert.rejects(transport.invoke("claimDailyLogin"), { code: "NETWORK_ERROR" });
  const original = structuredClone(await transport.readPending());
  await assert.rejects(transport.invoke("placeTower", ["normal", 0]), { code: "PENDING_TRANSACTION" });
  const afterReload = new OnlineTransport({ storage, fetcher, makeId: () => { throw Error("must not create a replacement key"); } });
  afterReload.config = enabled;
  await afterReload.enterOnline();
  const state = await afterReload.invoke("getState");
  assert.equal(state.money, 150);
  assert.equal(server.writes, 1);
  assert.equal(await afterReload.readPending(), null);
  const bodies = server.requests.filter(r => r.path === "/api/commands").map(r => JSON.parse(r.options.body));
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0], original.body);
  assert.deepEqual(bodies[1], original.body);
});

test("revision conflicts refresh authoritative state without automatically repeating the action", async () => {
  const { transport, server } = await connected();
  server.revision = 7; server.money = 913;
  await assert.rejects(transport.invoke("claimDailyLogin"), { code: "REVISION_CONFLICT" });
  assert.equal(transport.state.money, 913);
  assert.equal(transport.revision, 7);
  assert.equal(await transport.readPending(), null);
  assert.equal(server.writes, 0);
  await transport.invoke("claimDailyLogin");
  assert.equal(server.writes, 1);
  assert.equal(transport.revision, 8);
});

test("account changes reject stale tabs and retain their player-specific unresolved journal", async () => {
  const { transport, server, storage } = await connected();
  server.playerId = "player-b";
  await assert.rejects(transport.invoke("claimDailyLogin"), { code: "ACCOUNT_CHANGED" });
  assert.ok(storage.getItem("tvz_online_pending:player-a"));
  assert.equal(storage.getItem("tvz_online_pending:player-b"), null);
  assert.equal(server.writes, 0);
  assert.equal(transport.session.player.id, "player-a");
  assert.equal(transport.state.money, 100);
});

test("per-kill and heartbeat calls buffer locally and disabled battles never fall through to legacy", async () => {
  const { transport, server } = await connected();
  const before = server.requests.length;
  for (let i = 0; i < 600; i++) {
    await transport.invoke("heartbeat", [10]);
    const kill = await transport.invoke("killZombie", [0, i, "encounter"]);
    assert.equal(kill.rewardMoney, 0);
    assert.equal(kill.buffered, true);
  }
  for (const method of ["startWave", "completeWave", "failWave", "startChallenge", "exitChallenge"])
    await assert.rejects(transport.invoke(method), { code: "BATTLE_VERIFICATION_UNAVAILABLE" });
  await assert.rejects(transport.invoke("getLeaderboard"), { code: "LEADERBOARD_DISABLED" });
  await assert.rejects(transport.invoke("restoreBalanceBackup"), { code: "LEGACY_ONLY" });
  assert.equal(server.requests.length, before);
  assert.equal(transport.buffer.kills.length, 512);
  assert.equal(transport.buffer.playTime, 3600);
  assert.equal(transport.state.money, 100);
});

test("online team activation excludes client health and preserves the original legacy save bytes", async () => {
  const legacy = "{\"money\":999999,\"name\":\"Legacy\"}";
  const storage = createMemoryStorage({ tvz_local_player: legacy, tvz_player: "legacy-preferences", tvz_before_saved_teams: "original" });
  const { transport, server } = await connected({ storage });
  await transport.invoke("activateTeam", [2, 0, { tower: { health: 900, cooldown: -1 } }]);
  const body = JSON.parse(server.requests.find(r => r.path === "/api/commands").options.body);
  assert.deepEqual(body.args, [2, 0]);
  assert.equal(storage.getItem("tvz_local_player"), legacy);
  assert.equal(storage.getItem("tvz_player"), "legacy-preferences");
  assert.equal(storage.getItem("tvz_before_saved_teams"), "original");
  assert.equal(exportLegacyData(storage).saves.tvz_local_player, legacy);
  assert.equal(exportLegacyData(storage).trust, "unverified-local");
  assert.equal(storage.getItem(PLAY_MODE_KEY), "online");
});

test("a journal storage failure prevents sending a mutation at all", async () => {
  const backing = createMemoryStorage();
  const storage = { ...backing, setItem(key, value) { if (key.startsWith("tvz_online_pending:")) throw Error("storage full"); backing.setItem(key, value); } };
  const { transport, server } = await connected({ storage });
  await assert.rejects(transport.invoke("claimDailyLogin"), /storage full/);
  assert.equal(server.requests.filter(r => r.path === "/api/commands").length, 0);
});

test("server game-rule rejection unblocks later commands while CSRF rejection retains uncertain work", async () => {
  let error = "GAME_RULE_REJECTED";
  const { transport } = await connected({ commandHandler: () => fail(error, error === "CSRF_REJECTED" ? 403 : 409) });
  await assert.rejects(transport.invoke("craftTower", ["normal"]), { code: "GAME_RULE_REJECTED" });
  assert.equal(await transport.readPending(), null);
  error = "CSRF_REJECTED";
  await assert.rejects(transport.invoke("claimDailyLogin"), { code: "CSRF_REJECTED" });
  assert.equal((await transport.readPending()).body.command, "claimDailyLogin");
});

test("two tab transports serialize the durable journal and cannot replace an unresolved command", async () => {
  const { transport: first, server, storage, fetcher } = await connected({ commandHandler: async (body, server) => {
    await new Promise(resolve => setTimeout(resolve, 5));
    server.writes++;
    server.receipts.set(body.idempotencyKey, true);
    throw Error("response lost");
  } });
  let lock = Promise.resolve();
  const acquireLock = (_playerId, operation) => {
    const next = lock.then(operation, operation);
    lock = next.catch(() => {});
    return next;
  };
  first.acquireLock = acquireLock;
  const second = new OnlineTransport({ storage, fetcher, acquireLock, makeId: () => "second-tab-command-00001" });
  second.config = enabled;
  await second.enterOnline();
  await second.invoke("getState");
  const outcomes = await Promise.allSettled([first.invoke("claimDailyLogin"), second.invoke("placeTower", ["normal", 0])]);
  assert.equal(outcomes[0].reason.code, "NETWORK_ERROR");
  assert.equal(outcomes[1].reason.code, "PENDING_TRANSACTION");
  assert.equal((await second.readPending()).body.command, "claimDailyLogin");
  assert.equal(server.requests.filter(r => r.path === "/api/commands").length, 1);
  assert.equal(server.writes, 1);
});
