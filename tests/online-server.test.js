import test from "node:test";
import assert from "node:assert/strict";
import { createOnlineEnv, testGoogleToken, TEST_TIME } from "./helpers/online-env.mjs";
import { sha256 } from "../server/security.js";
import { holdings } from "../scr/systems/savedTeams.js";

const ok = result => assert.equal(result.status, 200, result.text);
const rejects = (result, status, code) => {
  assert.equal(result.status, status, result.text);
  if (code) assert.equal(result.json?.error?.code, code, result.text);
};
const stateRow = async (env, id) => {
  const row = await env.db.prepare("SELECT * FROM player_state WHERE player_id=?").bind(id).first();
  return row && { ...row, state: JSON.parse(row.state_json) };
};

test("online API uses authenticated accounts and real isolated D1 transactions", { timeout: 180000 }, async t => {
  const env = await createOnlineEnv();
  t.after(() => env.close());
  const scenario = (name, fn) => t.test(name, async () => {
    env.now = TEST_TIME;
    Object.assign(env.env, { ONLINE_ENABLED: "true", ENVIRONMENT: "staging", REGISTRATION_OPEN: "true",
      BETA_ONLY: "false", MAINTENANCE: "false", MAX_PLAYERS: "250", ADMIN_GOOGLE_SUBS: "", ALLOWED_GOOGLE_SUBS: "", ADS_MODE: "OFF", ADS_PROVIDER: "mock" });
    await env.settings({ maintenance: false, registrationOpen: true, budgetLevel: "normal", adsMode: "OFF",
      adDailyLimit: 3, placements: { daily_reward_bonus: false, wave_reward_bonus: false, shop_free_reward: false, return_to_base: false } });
    await fn();
  });

  await scenario("Google registration verifies RS256 and stores subject, opaque session and permanent ID", async () => {
    const client = env.client();
    const login = await client.login("registration-subject");
    ok(login);
    assert.equal(login.json.player.role, "player");
    assert.match(login.json.player.id, /^[a-f0-9-]{36}$/);
    const cookie = login.response.headers.getSetCookie().find(value => value.startsWith("__Host-tvz_session="));
    for (const attribute of ["Secure", "HttpOnly", "SameSite=Strict", "Path=/"]) assert.ok(cookie.includes(attribute));
    const identity = await env.db.prepare("SELECT provider,subject,player_id FROM auth_identities WHERE player_id=?").bind(client.playerId).first();
    assert.deepEqual(identity, { provider: "google", subject: "registration-subject", player_id: client.playerId });
    const session = await env.db.prepare("SELECT token_hash FROM sessions WHERE player_id=?").bind(client.playerId).first();
    assert.notEqual(session.token_hash, client.jar.get("__Host-tvz_session"));
    const saved = await client.request("/api/state"); ok(saved);
    assert.equal(saved.json.state.money, 100); assert.equal(saved.json.state.diamonds, 3);
    assert.equal(saved.json.state.playerData.playerId, client.playerId);
    assert.equal(saved.json.revision, 0);
    assert.equal("activeWave" in saved.json.state, false);
  });

  await scenario("new device resumes the same subject; rename never changes Player ID", async () => {
    const a = env.client(), b = env.client();
    ok(await a.login("two-device-subject"));
    ok(await a.command("renamePlayer", ["ผู้บัญชาการ"]));
    ok(await b.login("two-device-subject", { claims: { email: "different@example.invalid", name: "untrusted profile" } }));
    assert.equal(a.playerId, b.playerId);
    const resumed = await b.request("/api/state"); ok(resumed);
    assert.equal(resumed.json.state.playerData.name, "ผู้บัญชาการ");
    assert.equal(resumed.json.revision, 1);
    assert.equal((await env.db.prepare("SELECT COUNT(*) AS n FROM auth_identities WHERE subject=?").bind("two-device-subject").first()).n, 1);
  });

  await scenario("logout revokes one device and logout-all revokes other devices", async () => {
    const a = env.client(), b = env.client();
    ok(await a.login("logout-subject")); ok(await b.login("logout-subject"));
    ok(await a.post("/api/auth/logout", {}));
    rejects(await a.request("/api/state"), 401);
    ok(await b.request("/api/state"));
    ok(await a.login("logout-subject"));
    ok(await b.post("/api/auth/logout-all", {}));
    rejects(await a.request("/api/state"), 401, "SESSION_EXPIRED");
  });

  await scenario("expired session cannot read or mutate and does not fall back to local money", async () => {
    const { client, id } = await env.seedAccount();
    env.now += 604800001;
    const session = await client.request("/api/auth/session"); ok(session);
    assert.equal(session.json.authenticated, false);
    rejects(await client.request("/api/state"), 401, "SESSION_EXPIRED");
    rejects(await client.command("claimDailyLogin"), 401, "SESSION_EXPIRED");
    assert.equal((await stateRow(env, id)).state.campaign.money, 100);
  });

  await scenario("removing beta access blocks an already-issued session without deleting progress", async () => {
    const { client, id, subject } = await env.seedAccount();
    env.env.BETA_ONLY = "true";
    env.env.ALLOWED_GOOGLE_SUBS = subject;
    ok(await client.request("/api/state"));
    env.env.ALLOWED_GOOGLE_SUBS = "";
    rejects(await client.request("/api/state"), 403, "BETA_ACCESS_REQUIRED");
    rejects(await client.command("claimDailyLogin"), 403, "BETA_ACCESS_REQUIRED");
    assert.equal((await stateRow(env, id)).revision, 0);
    assert.equal((await stateRow(env, id)).state.campaign.money, 100);
    env.env.ADMIN_GOOGLE_SUBS = subject;
    ok(await client.request("/api/state"));
  });

  await scenario("a new login survives the five-session cap even when issued timestamps tie", async () => {
    const account = await env.seedAccount({ subject: "session-cap-subject" });
    await env.db.prepare("DELETE FROM sessions WHERE player_id=?").bind(account.id).run();
    for (let i = 0; i < 5; i++) {
      await env.db.prepare("INSERT INTO sessions(token_hash,player_id,issued_at,expires_at) VALUES (?,?,?,?)")
        .bind("zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" + i, account.id, env.now, env.now + 604800000).run();
    }
    const newest = env.client(); ok(await newest.login(account.subject));
    ok(await newest.request("/api/state"));
    assert.equal((await env.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE player_id=? AND revoked_at IS NULL").bind(account.id).first()).n, 5);
  });

  await scenario("invalid issuer, audience, expiry, nonce, future issuance, algorithm and signature fail", async () => {
    const seconds = Math.floor(env.now / 1000);
    for (const claims of [{ iss: "https://evil.example" }, { aud: "another-client" }, { exp: seconds - 1 },
      { nonce: "another-nonce" }, { iat: seconds + 121 }, { sub: "" }, { azp: "another-client" }]) {
      const client = env.client();
      rejects(await client.login("invalid-subject", { claims }), 401, "INVALID_TOKEN");
    }
    for (const header of [{ alg: "none" }, { kid: "attacker-kid" }, { jku: "https://evil.example/keys" }]) {
      const client = env.client();
      const issued = await client.post("/api/auth/nonce", {}); ok(issued);
      const credential = await testGoogleToken({ iss: "https://accounts.google.com", aud: "test-audience", sub: "invalid-header",
        nonce: issued.json.nonce, iat: seconds, exp: seconds + 3600 }, header);
      rejects(await client.post("/api/auth/google", { ...issued.json, expiresAt: undefined, credential, turnstileToken: "test-turnstile" }), 401, "INVALID_TOKEN");
    }
    const client = env.client();
    const issued = await client.post("/api/auth/nonce", {}); ok(issued);
    const credential = await testGoogleToken({ iss: "https://accounts.google.com", aud: "test-audience", sub: "invalid-signature",
      nonce: issued.json.nonce, iat: seconds, exp: seconds + 3600 });
    const pieces = credential.split("."); pieces[2] = (pieces[2][0] === "A" ? "B" : "A") + pieces[2].slice(1);
    rejects(await client.post("/api/auth/google", { nonce: issued.json.nonce, csrfToken: issued.json.csrfToken,
      credential: pieces.join("."), turnstileToken: "test-turnstile" }), 401, "INVALID_TOKEN");
    assert.ok(env.providerCalls.every(url => ["https://www.googleapis.com/oauth2/v3/certs", "https://challenges.cloudflare.com/turnstile/v0/siteverify"].includes(url)));
  });

  await scenario("login nonce is atomically one-use under concurrent login and expires after five minutes", async () => {
    const client = env.client();
    const issued = await client.post("/api/auth/nonce", {}); ok(issued);
    const seconds = Math.floor(env.now / 1000);
    const credential = await testGoogleToken({ iss: "https://accounts.google.com", aud: "test-audience", sub: "nonce-race-subject",
      nonce: issued.json.nonce, iat: seconds, exp: seconds + 3600 });
    const body = { nonce: issued.json.nonce, csrfToken: issued.json.csrfToken, credential, turnstileToken: "test-turnstile" };
    const races = await Promise.all([client.post("/api/auth/google", body), client.post("/api/auth/google", body)]);
    assert.equal(races.filter(row => row.status === 200).length, 1);
    assert.equal((await env.db.prepare("SELECT COUNT(*) AS n FROM auth_identities WHERE subject='nonce-race-subject'").first()).n, 1);
    const later = env.client(), expiring = await later.post("/api/auth/nonce", {}); ok(expiring);
    env.now += 300001;
    rejects(await later.post("/api/auth/google", { ...body, nonce: expiring.json.nonce, csrfToken: expiring.json.csrfToken }), 401, "LOGIN_EXPIRED");
  });

  await scenario("Turnstile and both login-CSRF checks cannot be skipped", async () => {
    const client = env.client();
    rejects(await client.login("turnstile-failure", { turnstileToken: "forged" }), 403, "TURNSTILE_FAILED");
    const issued = await client.post("/api/auth/nonce", {}); ok(issued);
    const seconds = Math.floor(env.now / 1000);
    const credential = await testGoogleToken({ iss: "https://accounts.google.com", aud: "test-audience", sub: "csrf-login",
      nonce: issued.json.nonce, iat: seconds, exp: seconds + 3600 });
    rejects(await client.post("/api/auth/google", { nonce: issued.json.nonce, csrfToken: "wrong", credential, turnstileToken: "test-turnstile" }), 401, "LOGIN_EXPIRED");
    client.jar.clear();
    rejects(await client.post("/api/auth/google", { nonce: issued.json.nonce, csrfToken: issued.json.csrfToken, credential, turnstileToken: "test-turnstile" }), 401, "LOGIN_EXPIRED");
  });

  await scenario("nonce creation has a durable rate limit without storing the raw address", async () => {
    const client = env.client();
    for (let i = 0; i < 10; i++) ok(await client.post("/api/auth/nonce", {}));
    rejects(await client.post("/api/auth/nonce", {}), 429, "RATE_LIMITED");
    const rows = (await env.db.prepare("SELECT address_key FROM auth_nonces").all()).results;
    assert.equal(rows.some(row => row.address_key.includes(client.ip)), false);
  });

  await scenario("the global daily nonce cap applies across addresses and resets on the server day", async () => {
    const key = "login:" + new Date(env.now).toISOString().slice(0, 10);
    const prior = await env.db.prepare("SELECT * FROM quota_counters WHERE key=?").bind(key).first();
    try {
      await env.db.prepare(`INSERT INTO quota_counters(key,count,last_event,expires_at) VALUES (?,1999,'fixture',?)
        ON CONFLICT(key) DO UPDATE SET count=1999`).bind(key, env.now + 172800000).run();
      const raced = await Promise.all([env.client().post("/api/auth/nonce", {}), env.client().post("/api/auth/nonce", {})]);
      assert.deepEqual(raced.map(result => result.status).sort(), [200, 429]);
      rejects(await env.client().post("/api/auth/nonce", {}), 429, "LOGIN_BUDGET");
      assert.ok(env.metrics.at(-1).rowsRead <= 20, "a refused nonce must use the indexed daily counter");
      assert.equal((await env.db.prepare("SELECT count FROM quota_counters WHERE key=?").bind(key).first()).count, 2000);
      env.now += 86400000;
      ok(await env.client().post("/api/auth/nonce", {}));
    } finally {
      if (prior) await env.db.prepare("UPDATE quota_counters SET count=?,last_event=?,expires_at=? WHERE key=?")
        .bind(prior.count, prior.last_event, prior.expires_at, key).run();
      else await env.db.prepare("DELETE FROM quota_counters WHERE key=?").bind(key).run();
    }
  });

  await scenario("another player's ID, foreign origin and missing CSRF cannot authorize a request", async () => {
    const a = await env.seedAccount(), b = await env.seedAccount();
    rejects(await a.client.request("/api/state", { headers: { "X-Player-ID": b.id } }), 409, "ACCOUNT_CHANGED");
    rejects(await a.client.command("renamePlayer", ["attacker"], { playerId: b.id }), 400, "UNKNOWN_FIELD");
    rejects(await a.client.post("/api/commands", { command: "claimDailyLogin", expectedRevision: 0, idempotencyKey: crypto.randomUUID() },
      { headers: { "Origin": "https://evil.example" } }), 403, "INVALID_ORIGIN");
    rejects(await a.client.post("/api/commands", { command: "claimDailyLogin", expectedRevision: 0, idempotencyKey: crypto.randomUUID() },
      { headers: { "X-CSRF-Token": "wrong" } }), 403, "CSRF_REJECTED");
    assert.equal((await stateRow(env, b.id)).state.campaign.name, "Player");
  });

  await scenario("wallet and complete-save uploads, prototype keys and unbounded bodies are rejected", async () => {
    const { client, id } = await env.seedAccount();
    rejects(await client.command("claimDailyLogin", [], { money: 999999, diamonds: 999999 }), 400, "UNKNOWN_FIELD");
    rejects(await client.command("uploadSave", [{ money: 999999 }]), 400, "INVALID_COMMAND");
    rejects(await client.command("restoreBalanceBackup"), 400, "INVALID_COMMAND");
    rejects(await client.post("/api/commands", {}, { rawBody: '{"__proto__":{"money":99999}}' }), 400, "INVALID_FIELD");
    rejects(await client.post("/api/commands", {}, { rawBody: '{"data":"' + "x".repeat(17000) + '"}' }), 413, "BODY_TOO_LARGE");
    assert.equal((await stateRow(env, id)).revision, 0);
  });

  await scenario("concurrent exact retries commit one transaction and recover a lost response", async () => {
    const { client, id } = await env.seedAccount();
    const key = crypto.randomUUID(), options = { expectedRevision: 0, idempotencyKey: key };
    const replies = await Promise.all(Array.from({ length: 4 }, () => client.command("placeTower", ["normal", 0], options)));
    replies.forEach(ok);
    assert.equal(new Set(replies.map(row => row.json.transactionId)).size, 1);
    const saved = await stateRow(env, id);
    assert.equal(saved.revision, 1); assert.equal(saved.state.campaign.tower_inventory.normal, 2);
    assert.equal(saved.state.campaign.placed_towers.length, 1);
    assert.equal((await env.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE player_id=?").bind(id).first()).n, 1);
    const retry = await client.command("placeTower", ["normal", 0], options); ok(retry);
    assert.equal(retry.json.replayed, true);
    rejects(await client.command("placeTower", ["normal", 1], options), 409, "IDEMPOTENCY_CONFLICT");
  });

  await scenario("an identical command committed between receipt lookup and state read recovers its receipt", async () => {
    const { client, id } = await env.seedAccount();
    const body = { command: "claimDailyLogin", args: [], expectedRevision: 0, idempotencyKey: crypto.randomUUID() };
    let winningResponse;
    const interleavedDatabase = {
      prepare(sql) {
        const statement = env.db.prepare(sql);
        if (!sql.startsWith("SELECT schema_version,revision,state_json")) return statement;
        return { bind(...args) {
          const bound = statement.bind(...args);
          return { async all() {
            if (!winningResponse) {
              winningResponse = await client.post("/api/commands", body);
              ok(winningResponse);
            }
            return bound.all();
          } };
        } };
      },
      batch: statements => env.db.batch(statements),
    };
    const retried = await client.post("/api/commands", body, { environment: { ...env.env, DB: interleavedDatabase } });
    ok(retried);
    assert.equal(retried.json.transactionId, winningResponse.json.transactionId);
    assert.equal(retried.json.replayed, true);
    assert.equal((await stateRow(env, id)).revision, 1);
    assert.equal((await stateRow(env, id)).state.campaign.money, 150);
    assert.equal((await env.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE player_id=?").bind(id).first()).n, 1);
  });

  await scenario("different concurrent commands cannot overwrite another tab's revision", async () => {
    const { client, id } = await env.seedAccount();
    const races = await Promise.all([0, 1].map(slot => client.command("placeTower", ["normal", slot], { expectedRevision: 0 })));
    assert.deepEqual(races.map(row => row.status).sort(), [200, 409]);
    const saved = await stateRow(env, id);
    assert.equal(saved.revision, 1); assert.equal(saved.state.campaign.placed_towers.length, 1);
    assert.equal(saved.state.campaign.tower_inventory.normal, 2);
  });

  await scenario("receipt retention caps history at512 without making old revisions payable again", async () => {
    const { client, id } = await env.seedAccount();
    const uuidPrefix = crypto.randomUUID().slice(0, 30);
    const oldKey = "retention-fixture-key-000001";
    await env.db.batch([
      env.db.prepare(`WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM numbers WHERE n<513)
        INSERT INTO transactions(id,player_id,idempotency_key,intent_hash,command,base_revision,result_revision,result_json,created_at)
        SELECT ?||printf('%06x',n),?,'retention-fixture-key-'||printf('%06d',n),'fixture-intent','renameTeam',n-1,n,
        '{"shape":"result","value":{}}',? FROM numbers`).bind(uuidPrefix, id, env.now - 120000),
      env.db.prepare("UPDATE player_state SET revision=513 WHERE player_id=?").bind(id),
    ]);
    const key = crypto.randomUUID();
    ok(await client.command("claimDailyLogin", [], { expectedRevision: 513, idempotencyKey: key }));
    const bounds = await env.db.prepare("SELECT COUNT(*) AS n,MIN(result_revision) AS oldest,MAX(result_revision) AS newest FROM transactions WHERE player_id=?").bind(id).first();
    assert.deepEqual(bounds, { n: 512, oldest: 3, newest: 514 });
    const retry = await client.command("claimDailyLogin", [], { expectedRevision: 513, idempotencyKey: key });
    ok(retry); assert.equal(retry.json.replayed, true);
    rejects(await client.command("renameTeam", [1, "เก่า"], { expectedRevision: 0, idempotencyKey: oldKey }), 409, "REVISION_CONFLICT");
    assert.equal((await stateRow(env, id)).revision, 514);
    assert.equal((await stateRow(env, id)).state.campaign.money, 150);
  });

  await scenario("daily rewards use server day, pay once, and cannot use client date or clock", async () => {
    const { client, id } = await env.seedAccount();
    const key = crypto.randomUUID();
    const races = await Promise.all([client.command("claimDailyLogin", [], { expectedRevision: 0, idempotencyKey: key }),
      client.command("claimDailyLogin", [], { expectedRevision: 0, idempotencyKey: key })]);
    races.forEach(ok);
    assert.equal((await stateRow(env, id)).state.campaign.money, 150);
    rejects(await client.command("claimDailyLogin"), 409, "GAME_RULE_REJECTED");
    rejects(await client.command("claimDailyLogin", [], { clientDate: "2099-01-01" }), 400, "UNKNOWN_FIELD");
    rejects(await client.command("claimDailyLogin", ["2099-01-01"]), 400, "INVALID_COMMAND");
    env.now = Date.parse("2026-12-12T00:00:00Z");
    ok(await client.command("claimDailyLogin"));
    const row = (await stateRow(env, id)).state.campaign;
    assert.equal(row.money, 230); assert.equal(row.diamonds, 5);
    assert.equal(row.login_streak, 2); assert.equal(row.last_login_date, "2026-12-12");
  });

  await scenario("team unlocks, moves and modules preserve total ownership atomically", async () => {
    const { client, id } = await env.seedAccount({ mutate(state) { state.campaign.diamonds = 200; state.campaign.modules.stock.payload = 1; } });
    ok(await client.command("unlockTeam", [4])); ok(await client.command("unlockTeam", [5]));
    assert.equal((await stateRow(env, id)).state.campaign.diamonds, 60);
    ok(await client.command("placeTower", ["normal", 0]));
    ok(await client.command("equipModule", [0, "attack", "payload"]));
    const before = holdings((await stateRow(env, id)).state.campaign);
    ok(await client.command("moveTower", [0, 4]));
    ok(await client.command("activateTeam", [2, 0]));
    assert.equal((await stateRow(env, id)).state.campaign.placed_towers.length, 0);
    ok(await client.command("activateTeam", [1, 1]));
    const restored = (await stateRow(env, id)).state.campaign;
    assert.equal(restored.placed_towers[0].slotIndex, 4);
    assert.equal(restored.placed_towers[0].modules.attack, "payload");
    assert.deepEqual(holdings(restored), before);
    rejects(await client.command("activateTeam", [2, 2, { [restored.placed_towers[0].id]: { health: 100 } }]), 400, "CLIENT_STATE_REJECTED");
    ok(await client.command("equipModule", [4, "attack", null]));
    ok(await client.command("sellTower", [4]));
    const final = (await stateRow(env, id)).state.campaign;
    assert.equal(final.modules.stock.payload, 1); assert.equal(final.tower_inventory.normal, 3);
  });

  await scenario("duplicate module crafting and tower crafting spend resources once under contention", async () => {
    const { client, id } = await env.seedAccount({ mutate(state) {
      state.campaign.modules.parts = 10; state.campaign.blueprints.normal = 100; state.campaign.diamonds = 100;
    } });
    const moduleKey = crypto.randomUUID();
    const modules = await Promise.all([1, 2].map(() => client.command("craftModule", ["payload"], { expectedRevision: 0, idempotencyKey: moduleKey })));
    modules.forEach(ok);
    assert.equal((await stateRow(env, id)).state.campaign.modules.stock.payload, 1);
    assert.equal((await stateRow(env, id)).state.campaign.modules.parts, 0);
    const craftKey = crypto.randomUUID();
    const towers = await Promise.all([1, 2].map(() => client.command("craftTower", ["normal"], { expectedRevision: 1, idempotencyKey: craftKey })));
    towers.forEach(ok);
    assert.equal((await stateRow(env, id)).state.campaign.tower_inventory.normal, 4);
    assert.equal((await stateRow(env, id)).revision, 2);
  });

  await scenario("retired gacha cannot be revived by concurrent legacy callers", async () => {
    const { client, id } = await env.seedAccount();
    const results = await Promise.all(["rollGacha", "rollGacha", "recruitTower", "exchangeTower"].map(command => client.command(command)));
    results.forEach(result => rejects(result, 400, "RETIRED_COMMAND"));
    assert.equal((await stateRow(env, id)).revision, 0);
  });

  await scenario("fake battles, partial-loss rewards, checkpoints, leaderboard and purchases fail closed", async () => {
    const { client, id } = await env.seedAccount();
    for (const command of ["startWave", "killZombie", "completeWave", "failWave", "heartbeat", "startChallenge"]) {
      rejects(await client.command(command, ["fabricated-battle"]), 503, "BATTLE_VERIFICATION_UNAVAILABLE");
    }
    for (const path of ["/api/battles/start", "/api/battles/complete", "/api/battles/checkpoint", "/api/battles/recover"]) {
      rejects(await client.post(path, { battleId: "fabricated", kills: 100, outcome: "clear" }), 503, "BATTLE_VERIFICATION_UNAVAILABLE");
    }
    rejects(await client.request("/api/leaderboard"), 503, "LEADERBOARD_DISABLED");
    rejects(await client.post("/api/purchases", {}), 503, "PURCHASES_DISABLED");
    assert.equal((await stateRow(env, id)).revision, 0);
  });

  await scenario("mock ad claims cap at three, retry safely and never grant wallet rewards", async () => {
    const { client, id } = await env.seedAccount();
    env.env.ADS_MODE = "TEST";
    await env.settings({ adsMode: "TEST", placements: { daily_reward_bonus: true, shop_free_reward: true } });
    const keys = Array.from({ length: 4 }, () => crypto.randomUUID());
    const claims = await Promise.all(keys.map(idempotencyKey => client.post("/api/ads/claims", { placementId: "daily_reward_bonus", idempotencyKey })));
    assert.equal(claims.filter(row => row.status === 200).length, 3);
    assert.equal(claims.filter(row => row.status === 429).length, 1);
    for (const claimed of claims.filter(row => row.status === 200)) {
      assert.equal(claimed.json.rewardGranted, false);
      assert.deepEqual(claimed.json.reward, { type: "test_marker", amount: 0, economicValue: false });
    }
    const winningIndex = claims.findIndex(row => row.status === 200);
    const retry = await client.post("/api/ads/claims", { placementId: "daily_reward_bonus", idempotencyKey: keys[winningIndex] }); ok(retry);
    assert.equal(retry.json.replayed, true);
    rejects(await client.post("/api/ads/claims", { placementId: "shop_free_reward", idempotencyKey: keys[winningIndex] }), 409, "IDEMPOTENCY_CONFLICT");
    rejects(await client.post("/api/ads/complete", { claimId: retry.json.claimId, adViewed: true }), 403, "UNVERIFIED_AD_CALLBACK");
    assert.equal((await stateRow(env, id)).state.campaign.money, 100);
    assert.equal((await stateRow(env, id)).revision, 0);
    env.now += 86400000;
    const nextDay = await client.post("/api/ads/claims", { placementId: "daily_reward_bonus", idempotencyKey: crypto.randomUUID() }); ok(nextDay);
    assert.equal(nextDay.json.rewardGranted, false);
    env.env.ENVIRONMENT = "production";
    rejects(await client.post("/api/ads/claims", { placementId: "daily_reward_bonus", idempotencyKey: crypto.randomUUID() }), 503, "AD_REWARDS_UNAVAILABLE");
    const config = await client.request("/api/config"); ok(config); assert.equal(config.json.ads.mode, "OFF");
  });

  await scenario("unavailable ads return without reserving a claim or changing balances", async () => {
    const { client, id } = await env.seedAccount();
    rejects(await client.post("/api/ads/claims", { placementId: "daily_reward_bonus", idempotencyKey: crypto.randomUUID() }), 503, "AD_REWARDS_UNAVAILABLE");
    assert.equal((await env.db.prepare("SELECT COUNT(*) AS n FROM advertisement_claims WHERE player_id=?").bind(id).first()).n, 0);
    assert.equal((await stateRow(env, id)).revision, 0);
  });

  await scenario("admin pages and API require server allowlist; changes require confirmation and audit", async () => {
    const user = await env.seedAccount();
    rejects(await user.client.request("/api/admin/overview"), 403, "ADMIN_REQUIRED");
    assert.equal((await user.client.request("/admin")).status, 403);
    assert.equal((await env.client().request("/admin/dashboard.js")).status, 403);
    const admin = await env.seedAccount({ subject: "owner-admin-subject" });
    env.env.ADMIN_GOOGLE_SUBS = admin.subject;
    const overview = await admin.client.request("/api/admin/overview"); ok(overview);
    assert.equal(overview.json.platform.workerRequests, null);
    assert.equal(overview.json.advertisements.confirmedRevenue, null);
    for (const q of ["a".repeat(64), "ก".repeat(20), "%".repeat(25)]) {
      rejects(await admin.client.request("/api/admin/players?q=" + encodeURIComponent(q)), 400, "INVALID_SEARCH");
    }
    ok(await admin.client.request("/api/admin/players?q=" + admin.id));
    rejects(await admin.client.post("/api/admin/settings", { expectedRevision: overview.json.settings.revision, changes: { maintenance: true } }), 400, "CONFIRMATION_REQUIRED");
    const settings = await admin.client.post("/api/admin/settings", { expectedRevision: overview.json.settings.revision,
      changes: { maintenance: true }, confirmation: "APPLY_SETTINGS" }); ok(settings);
    assert.ok(settings.json.auditId);
    const audit = await env.db.prepare("SELECT action,actor_id FROM admin_audit_logs WHERE id=?").bind(settings.json.auditId).first();
    assert.equal(audit.action, "settings"); assert.equal(audit.actor_id, admin.id);
    await env.db.prepare("UPDATE players SET role='admin' WHERE id=?").bind(admin.id).run();
    env.env.ADMIN_GOOGLE_SUBS = "";
    rejects(await admin.client.request("/api/admin/overview"), 403, "ADMIN_REQUIRED");
  });

  await scenario("suspension revokes sessions and does not erase the player's items", async () => {
    const user = await env.seedAccount(), admin = await env.seedAccount({ subject: "suspending-admin" });
    env.env.ADMIN_GOOGLE_SUBS = admin.subject;
    rejects(await admin.client.post(`/api/admin/players/${user.id}/status`, { status: "suspended" }), 400, "CONFIRMATION_REQUIRED");
    ok(await admin.client.post(`/api/admin/players/${user.id}/status`, { status: "suspended", confirmation: user.id }));
    rejects(await user.client.request("/api/state"), 401, "SESSION_EXPIRED");
    assert.equal((await stateRow(env, user.id)).state.campaign.tower_inventory.normal, 3);
  });

  await scenario("maintenance preserves committed retry/export and blocks new economy writes", async () => {
    const { client, id } = await env.seedAccount();
    const options = { expectedRevision: 0, idempotencyKey: crypto.randomUUID() };
    ok(await client.command("claimDailyLogin", [], options));
    await env.settings({ maintenance: true });
    const retry = await client.command("claimDailyLogin", [], options); ok(retry); assert.equal(retry.json.replayed, true);
    rejects(await client.command("renamePlayer", ["paused"]), 503, "MAINTENANCE");
    ok(await client.request("/api/account/export"));
    assert.equal((await stateRow(env, id)).state.campaign.money, 150);
  });

  await scenario("registration switches and quota degradation stop new users while existing users can sign in", async () => {
    const existing = env.client(); ok(await existing.login("registration-existing"));
    await env.settings({ registrationOpen: false });
    rejects(await env.client().login("registration-closed"), 403, "LOGIN_DENIED");
    ok(await env.client().login("registration-existing"));
    await env.settings({ registrationOpen: true, budgetLevel: "degraded" });
    rejects(await env.client().login("registration-degraded"), 403, "LOGIN_DENIED");
    rejects(await existing.post("/api/analytics", { events: [{ name: "base_opened", count: 1 }] }), 503, "BUDGET_PROTECTION");
  });

  await scenario("the configured account cap rejects new subjects but keeps existing accounts usable", async () => {
    const existing = await env.seedAccount();
    const count = (await env.db.prepare("SELECT COUNT(*) AS n FROM players").first()).n;
    env.env.MAX_PLAYERS = String(count);
    rejects(await env.client().login("over-account-cap"), 403, "LOGIN_DENIED");
    const returning = env.client(); ok(await returning.login(existing.subject));
    assert.equal(returning.playerId, existing.id);
    ok(await returning.request("/api/state"));
    assert.equal((await env.db.prepare("SELECT COUNT(*) AS n FROM players").first()).n, count);
  });

  await scenario("daily registration budget survives account deletion and resets only on the server day", async () => {
    const key = "signup:" + new Date(env.now).toISOString().slice(0, 10);
    const prior = await env.db.prepare("SELECT * FROM quota_counters WHERE key=?").bind(key).first();
    const returning = await env.seedAccount();
    try {
      await env.db.prepare(`INSERT INTO quota_counters(key,count,last_event,expires_at) VALUES (?,99,'fixture',?)
        ON CONFLICT(key) DO UPDATE SET count=99`).bind(key, env.now + 90 * 86400000).run();
      const clients = [env.client(), env.client()];
      const raced = await Promise.all(clients.map((client, i) => client.login("registration-cap-race-" + i)));
      assert.deepEqual(raced.map(result => result.status).sort(), [200, 403]);
      const winner = clients[raced.findIndex(result => result.status === 200)];
      assert.equal((await env.db.prepare("SELECT count FROM quota_counters WHERE key=?").bind(key).first()).count, 100);
      ok(await winner.post("/api/account/delete", { confirmPlayerId: winner.playerId }));
      rejects(await env.client().login("replacement-after-delete"), 403, "LOGIN_DENIED");
      ok(await env.client().login(returning.subject));
      assert.equal((await env.db.prepare("SELECT count FROM quota_counters WHERE key=?").bind(key).first()).count, 100);
      env.now += 86400000;
      ok(await env.client().login("new-server-day-registration"));
    } finally {
      if (prior) await env.db.prepare("UPDATE quota_counters SET count=?,last_event=?,expires_at=? WHERE key=?")
        .bind(prior.count, prior.last_event, prior.expires_at, key).run();
      else await env.db.prepare("DELETE FROM quota_counters WHERE key=?").bind(key).run();
    }
  });

  await scenario("client analytics is batched, separately labeled and never affects economy", async () => {
    const { client, id } = await env.seedAccount();
    const events = { events: [{ name: "tutorial_completed", count: 1 }, { name: "session_seconds", count: 60 }] };
    const first = await client.post("/api/analytics", events); ok(first);
    assert.equal(first.json.trust, "client_reported"); assert.equal(first.json.economicEffect, false);
    rejects(await client.post("/api/analytics", events), 429, "ANALYTICS_THROTTLED");
    env.now += 60001;
    ok(await client.command("renamePlayer", ["active"]));
    ok(await client.post("/api/analytics", events));
    rejects(await client.post("/api/analytics", { events: [{ name: "reward_granted", count: 9999 }] }), 400, "INVALID_ANALYTICS");
    assert.equal((await stateRow(env, id)).state.campaign.money, 100);
  });

  await scenario("DB outages and quota errors fail closed with no sensitive details or phantom commits", async () => {
    const { client, id } = await env.seedAccount();
    for (const message of ["D1 unavailable", "D1_ERROR: daily read/write quota exceeded; private-sql-token"]) {
      const broken = { prepare() { throw new Error(message); } };
      const result = await client.request("/api/state", { environment: { ...env.env, DB: broken } });
      rejects(result, 503, "SERVICE_UNAVAILABLE");
      assert.equal(result.text.includes("private-sql-token"), false);
    }
    rejects(await client.request("/api/state", { environment: { ...env.env, DB: undefined } }), 503, "DATABASE_UNAVAILABLE");
    assert.equal((await stateRow(env, id)).revision, 0);
  });

  await scenario("failure in the middle of a D1 batch rolls back wallet, inventory and transaction receipt", async () => {
    const { client, id } = await env.seedAccount();
    const failingDatabase = {
      prepare: (...args) => env.db.prepare(...args),
      batch: statements => env.db.batch([...statements, env.db.prepare("INSERT INTO players(id,display_name,created_at) VALUES ('forced-batch-failure','',0)")]),
    };
    const result = await client.post("/api/commands", { command: "claimDailyLogin", args: [], expectedRevision: 0, idempotencyKey: crypto.randomUUID() },
      { environment: { ...env.env, DB: failingDatabase } });
    rejects(result, 503, "SERVICE_UNAVAILABLE");
    const row = await stateRow(env, id);
    assert.equal(row.revision, 0); assert.equal(row.state.campaign.money, 100);
    assert.equal((await env.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE player_id=?").bind(id).first()).n, 0);
  });

  await scenario("session revoked after the read cannot commit its already-computed reward", async () => {
    const { client, id, tokenHash } = await env.seedAccount();
    const revokingDatabase = {
      prepare: (...args) => env.db.prepare(...args),
      async batch(statements) {
        await env.db.prepare("UPDATE sessions SET revoked_at=? WHERE token_hash=?").bind(env.now, tokenHash).run();
        return env.db.batch(statements);
      },
    };
    const result = await client.post("/api/commands", { command: "claimDailyLogin", args: [], expectedRevision: 0, idempotencyKey: crypto.randomUUID() },
      { environment: { ...env.env, DB: revokingDatabase } });
    rejects(result, 401, "SESSION_EXPIRED");
    assert.equal((await stateRow(env, id)).revision, 0);
    assert.equal((await stateRow(env, id)).state.campaign.money, 100);
  });

  await scenario("concurrent revocation also blocks analytics, ad claims, admin changes and deletion", async () => {
    const revokingDatabase = account => {
      const revoke = () => env.db.prepare("UPDATE sessions SET revoked_at=? WHERE token_hash=?").bind(env.now, account.tokenHash).run();
      return {
        prepare(sql) {
          const statement = env.db.prepare(sql);
          if (!sql.startsWith("INSERT INTO advertisement_claims")) return statement;
          return { bind(...args) {
            const bound = statement.bind(...args);
            return { async run() { await revoke(); return bound.run(); } };
          } };
        },
        async batch(statements) { await revoke(); return env.db.batch(statements); },
      };
    };
    const analytics = await env.seedAccount();
    rejects(await analytics.client.post("/api/analytics", { events: [{ name: "tutorial_started", count: 1 }] },
      { environment: { ...env.env, DB: revokingDatabase(analytics) } }), 429);
    assert.equal((await env.db.prepare("SELECT COUNT(*) AS n FROM analytics_daily WHERE player_id=?").bind(analytics.id).first()).n, 0);

    env.env.ADS_MODE = "TEST";
    await env.settings({ adsMode: "TEST", placements: { daily_reward_bonus: true } });
    const ad = await env.seedAccount();
    rejects(await ad.client.post("/api/ads/claims", { placementId: "daily_reward_bonus", idempotencyKey: crypto.randomUUID() },
      { environment: { ...env.env, DB: revokingDatabase(ad) } }), 429);
    assert.equal((await env.db.prepare("SELECT COUNT(*) AS n FROM advertisement_claims WHERE player_id=?").bind(ad.id).first()).n, 0);

    const admin = await env.seedAccount(), target = await env.seedAccount();
    env.env.ADMIN_GOOGLE_SUBS = admin.subject;
    const settings = await env.db.prepare("SELECT revision,value_json FROM game_configuration WHERE id=1").first();
    rejects(await admin.client.post("/api/admin/settings", { confirmation: "APPLY_SETTINGS", expectedRevision: settings.revision, changes: { maintenance: true } },
      { environment: { ...env.env, DB: revokingDatabase(admin) } }), 409);
    assert.deepEqual(await env.db.prepare("SELECT revision,value_json FROM game_configuration WHERE id=1").first(), settings);
    assert.equal((await env.db.prepare("SELECT COUNT(*) AS n FROM admin_audit_logs WHERE actor_id=?").bind(admin.id).first()).n, 0);

    const secondAdmin = await env.seedAccount();
    env.env.ADMIN_GOOGLE_SUBS = secondAdmin.subject;
    rejects(await secondAdmin.client.post(`/api/admin/players/${target.id}/status`, { status: "suspended", confirmation: target.id },
      { environment: { ...env.env, DB: revokingDatabase(secondAdmin) } }), 409);
    assert.equal((await env.db.prepare("SELECT status FROM players WHERE id=?").bind(target.id).first()).status, "active");
    ok(await target.client.request("/api/state"));

    const deletion = await env.seedAccount();
    rejects(await deletion.client.post("/api/account/delete", { confirmPlayerId: deletion.id },
      { environment: { ...env.env, DB: revokingDatabase(deletion) } }), 401, "SESSION_EXPIRED");
    assert.equal((await stateRow(env, deletion.id)).state.campaign.money, 100);
  });

  await scenario("schema version mismatch preserves data; additive migration and rollback keep old rows", async () => {
    const { client, id } = await env.seedAccount();
    await env.db.prepare("UPDATE player_state SET schema_version=99 WHERE player_id=?").bind(id).run();
    rejects(await client.request("/api/state"), 503, "STATE_VERSION_UNSUPPORTED");
    assert.equal((await stateRow(env, id)).state.campaign.money, 100);
    await env.db.prepare("UPDATE player_state SET schema_version=1 WHERE player_id=?").bind(id).run();
    await env.db.batch([env.db.prepare("ALTER TABLE player_state ADD COLUMN migration_probe TEXT")]);
    ok(await client.request("/api/state"));
    await assert.rejects(env.db.batch([
      env.db.prepare("CREATE TABLE failed_migration_probe (id TEXT PRIMARY KEY)"),
      env.db.prepare("INSERT INTO players(id,display_name,created_at) VALUES ('bad-migration','',0)"),
    ]));
    assert.equal(await env.db.prepare("SELECT name FROM sqlite_master WHERE name='failed_migration_probe'").first(), null);
    assert.equal((await stateRow(env, id)).state.campaign.money, 100);
  });

  await scenario("account export omits session secrets and a local restore retains IDs, balances and history", async () => {
    const { client, id } = await env.seedAccount();
    ok(await client.command("claimDailyLogin"));
    const exported = await client.request("/api/account/export"); ok(exported);
    assert.equal(exported.json.player.id, id);
    assert.equal(exported.json.state.campaign.money, 150);
    assert.equal(exported.text.includes(client.jar.get("__Host-tvz_session")), false);
    assert.equal(exported.text.includes(await sha256(client.jar.get("__Host-tvz_session"))), false);
    // Real emulated D1 data is restored into a second fresh local database.
    // This verifies storage roundtrip, not Cloudflare Time Travel availability.
    const restored = await createOnlineEnv();
    try {
      const tables = ["players", "auth_identities", "player_state", "transactions"];
      for (const table of tables) {
        const rows = (await env.db.prepare(`SELECT * FROM ${table} WHERE ${table === "players" ? "id" : "player_id"}=?`).bind(id).all()).results;
        for (const row of rows) {
          delete row.migration_probe;
          const fields = Object.keys(row);
          await restored.db.prepare(`INSERT INTO ${table}(${fields.join(",")}) VALUES (${fields.map(() => "?").join(",")})`).bind(...fields.map(key => row[key])).run();
        }
      }
      assert.deepEqual((await stateRow(restored, id)).state, exported.json.state);
      assert.equal((await stateRow(restored, id)).revision, exported.json.revision);
      assert.equal((await restored.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE player_id=?").bind(id).first()).n, 1);
    } finally { await restored.close(); }
  });

  await scenario("account export and public projection redact only future loot without changing earned data or D1", async () => {
    const earnedDrop = { claimed: true, money: 7, exp: 3, blueprint: "normal" };
    const encounter = suffix => ({ id: "earned-encounter-" + suffix, owner: "server-battle-owner", wave: 1, practice: false,
      enemies: [{ type: "normal", count: 2, killed: 1, loot: [earnedDrop,
        { claimed: false, money: 987654321, exp: 123456789, blueprint: "unearned-private-roll-" + suffix }] }],
      earned: { money: 7, diamonds: 0, exp: 3, blueprints: { normal: 1 } } });
    const { client, id } = await env.seedAccount({ mutate(state) {
      const campaign = state.campaign;
      campaign.money = 107; campaign.exp = 3; campaign.total_money_earned = 7;
      campaign.total_zombies_killed = 1; campaign.blueprints = { normal: 1 };
      campaign.active_wave = encounter("campaign-active");
      campaign.interrupted_waves = { "wave-2": encounter("campaign-interrupted") };
      state.challenge = { ...structuredClone(campaign),
        challenge_session: { id: "speedrun", level: 1, wavesCompleted: 0, bankedRewards: { money: 0, diamonds: 0 } },
        active_wave: encounter("challenge-active"),
        interrupted_waves: { "wave-3": encounter("challenge-interrupted") } };
    } });
    const before = await stateRow(env, id);
    const exported = await client.request("/api/account/export"); ok(exported);
    assert.equal(exported.text.includes("unearned-private-roll-"), false);
    assert.equal(exported.text.includes("987654321"), false);
    assert.equal(exported.text.includes("123456789"), false);
    for (const name of ["campaign", "challenge"]) {
      const row = exported.json.state[name], original = before.state[name];
      for (const field of ["money", "exp", "total_money_earned", "total_zombies_killed", "blueprints", "challenge_session"])
        assert.deepEqual(row[field], original[field], name + " retains earned account data");
      for (const wave of [row.active_wave, ...Object.values(row.interrupted_waves)]) {
        assert.deepEqual(wave.enemies[0].loot, [earnedDrop, { claimed: false }]);
        assert.equal(wave.enemies[0].killed, 1);
        assert.deepEqual(wave.earned, original.active_wave.earned);
      }
    }
    const projected = await client.request("/api/state"); ok(projected);
    assert.equal(projected.text.includes("unearned-private-roll-"), false);
    assert.deepEqual(projected.json.state.playerData.interruptedWaves["wave-3"].enemies[0].loot,
      [earnedDrop, { claimed: false }]);
    assert.equal(projected.json.state.money, 107);
    assert.equal((await stateRow(env, id)).state_json, before.state_json, "export and projections never rewrite the authoritative ledger");
    assert.equal((await stateRow(env, id)).revision, before.revision);
  });

  await scenario("account deletion requires its ID and cascades only that account", async () => {
    const a = await env.seedAccount(), b = await env.seedAccount();
    rejects(await a.client.post("/api/account/delete", { confirmPlayerId: b.id }), 400, "CONFIRMATION_REQUIRED");
    ok(await a.client.post("/api/account/delete", { confirmPlayerId: a.id }));
    assert.equal(await stateRow(env, a.id), null);
    assert.ok(await stateRow(env, b.id));
    assert.equal((await env.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE player_id=?").bind(a.id).first()).n, 0);
    rejects(await a.client.request("/api/state"), 401);
  });
});
