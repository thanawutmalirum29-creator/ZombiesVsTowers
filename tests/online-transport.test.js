import assert from "node:assert/strict";
import { test } from "node:test";
import { OnlineTransport, PLAY_MODE_KEY, exportLegacyData } from "../scr/services/onlineTransport.js";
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
