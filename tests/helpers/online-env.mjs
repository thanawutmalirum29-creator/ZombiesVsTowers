// Isolated test infrastructure. No service credentials or auth bypass are
// provided to the production Worker; tests sign real RS256 test tokens and
// inject only the provider HTTP transport accepted by createApp().
import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { readFile, readdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../../server/index.js";
import { base64url, encoder, randomToken, sha256 } from "../../server/security.js";
import { initialState } from "../../server/commands.js";

const keyPair = crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
export const TEST_ORIGIN = "https://game.example";
export const TEST_TIME = Date.parse("2026-12-11T12:00:00Z");
let clientNumber = 0;

export async function testGoogleToken(claims, header = {}) {
  const signing = await keyPair;
  const prefix = base64url(encoder.encode(JSON.stringify({ alg: "RS256", kid: "unit-rsa-1", typ: "JWT", ...header }))) + "." +
    base64url(encoder.encode(JSON.stringify(claims)));
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signing.privateKey, encoder.encode(prefix));
  return prefix + "." + base64url(new Uint8Array(signature));
}

export async function localDatabase() {
  const path = await mkdtemp(join(tmpdir(), "zvt-online-test-"));
  // Miniflare 5's manifest/env config is used directly; README v4 options are
  // obsolete in the pinned Wrangler dependency. Remote bindings are absent.
  const mf = new Miniflare({
    host: "127.0.0.1", port: 0, resourcePersistencePath: path, cf: false,
    telemetry: { enabled: false }, enableDevRegistry: false,
    workers: [{ config: {
      name: "zvt-isolated-tests", compatibilityDate: "2026-12-01",
      manifest: { mainModule: "index.js", modules: {
        "index.js": { type: "esm", contents: "export default {fetch(){return new Response('local test database')}}" },
      } },
      env: { DB: { type: "d1", id: crypto.randomUUID() } },
    }, dev: { outboundService: { type: "fetcher", handler: () => new Response("External network disabled in local tests", { status: 502 }) } } }],
  });
  try {
    const db = await mf.getD1Database("DB");
    const files = (await readdir(new URL("../../migrations/", import.meta.url))).filter(name => name.endsWith(".sql")).sort();
    for (const file of files) {
      // D1 exec() treats every line as a separate statement. These additive
      // migrations contain no triggers; keep each multiline CREATE intact and
      // apply the file as one atomic batch, matching the migration boundary.
      const sql = await readFile(new URL("../../migrations/" + file, import.meta.url), "utf8");
      const statements = sql.replace(/^\s*--.*$/gm, "").split(";").map(part => part.trim()).filter(Boolean);
      await db.batch(statements.map(statement => db.prepare(statement)));
    }
    return { db, mf, path, close: async () => { await mf.dispose(); await rm(path, { recursive: true, force: true }); } };
  } catch (error) {
    await mf.dispose(); await rm(path, { recursive: true, force: true }); throw error;
  }
}

export async function createOnlineEnv({ env: changes = {}, time = TEST_TIME } = {}) {
  const database = await localDatabase();
  const metrics = [], providerCalls = [], githubCodes = new Map();
  let clock = time;
  const env = {
    DB: database.db, ENVIRONMENT: "staging", ONLINE_ENABLED: "true",
    GOOGLE_CLIENT_ID: "test-audience", TURNSTILE_SITE_KEY: "test-site-key",
    TURNSTILE_SECRET_KEY: "test-only-secret", APP_ORIGIN: TEST_ORIGIN,
    AUTH_RATE_LIMIT_SALT: "test-only-abuse-hmac-salt-32-characters",
    REGISTRATION_OPEN: "true", BETA_ONLY: "false", ADS_MODE: "OFF",
    ASSETS: { fetch: async () => new Response("<!doctype html><title>Test static asset</title>", { headers: { "Content-Type": "text/html" } }) },
    ...changes,
  };
  const fetcher = async (url, options) => {
    providerCalls.push(String(url));
    if (String(url) === "https://www.googleapis.com/oauth2/v3/certs") {
      const key = await crypto.subtle.exportKey("jwk", (await keyPair).publicKey);
      return new Response(JSON.stringify({ keys: [{ ...key, kid: "unit-rsa-1", alg: "RS256", use: "sig" }] }),
        { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" } });
    }
    if (String(url) === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
      const body = JSON.parse(options.body);
      const valid = body.response === "test-turnstile" && body.secret === env.TURNSTILE_SECRET_KEY;
      return new Response(JSON.stringify({ success: valid, action: "login",
        hostname: new URL(env.APP_ORIGIN).hostname, challenge_ts: new Date(clock).toISOString() }),
      { headers: { "Content-Type": "application/json" } });
    }
    if (String(url) === "https://github.com/login/oauth/access_token") {
      const form = new URLSearchParams(options.body), fixture = githubCodes.get(form.get("code"));
      if (!fixture || fixture.used || form.get("client_id") !== env.GITHUB_CLIENT_ID || form.get("client_secret") !== env.GITHUB_CLIENT_SECRET
        || form.get("redirect_uri") !== env.APP_ORIGIN + "/api/auth/github/callback"
        || await sha256(form.get("code_verifier") || "") !== fixture.challenge)
        return Response.json({ error: "bad_verification_code" });
      fixture.used = true;
      fixture.exchange = { redirectUri: form.get("redirect_uri"), challenge: await sha256(form.get("code_verifier")), redirect: options.redirect };
      if (fixture.exchangeFailure) return new Response("Synthetic provider outage", { status: 503 });
      return Response.json({ access_token: "gho_unit_" + form.get("code"), token_type: "bearer", scope: fixture.scope ?? "" });
    }
    if (String(url) === "https://api.github.com/user") {
      const code = new Headers(options.headers).get("Authorization")?.replace("Bearer gho_unit_", "");
      const fixture = githubCodes.get(code);
      if (!fixture?.used || fixture.profileFailure) return new Response("Synthetic profile failure", { status: 401 });
      fixture.profileRequest = { apiVersion: new Headers(options.headers).get("X-GitHub-Api-Version"), redirect: options.redirect };
      return Response.json({ id: fixture.id, type: "User", login: "test-login", email: "public-profile@example.invalid", ...fixture.profile });
    }
    throw new Error("Tests must not make external requests: " + url);
  };
  const app = createApp({ fetcher, now: () => clock, observe: metric => metrics.push(metric) });
  const test = {
    ...database, env, app, metrics, providerCalls, githubCodes,
    get now() { return clock; },
    set now(value) { clock = value; },
    client: () => createClient(test),
    async settings(changes) {
      const row = await database.db.prepare("SELECT value_json FROM game_configuration WHERE id=1").first();
      const current = JSON.parse(row.value_json);
      const next = { ...current, ...changes, placements: { ...current.placements, ...changes.placements } };
      await database.db.prepare("UPDATE game_configuration SET value_json=?,revision=revision+1,updated_at=? WHERE id=1")
        .bind(JSON.stringify(next), clock).run();
      return next;
    },
    async seedAccount({ id = crypto.randomUUID(), subject = "fixture-" + crypto.randomUUID(), mutate } = {}) {
      const state = await initialState(id, clock);
      mutate?.(state);
      const token = randomToken(), hash = await sha256(token), issued = clock;
      await database.db.batch([
        database.db.prepare("INSERT INTO players(id,display_name,created_at) VALUES (?,?,?)").bind(id, state.campaign.name, issued),
        database.db.prepare("INSERT INTO auth_identities(provider,subject,player_id,created_at) VALUES ('google',?,?,?)").bind(subject, id, issued),
        database.db.prepare("INSERT INTO player_state(player_id,state_json,updated_at) VALUES (?,?,?)").bind(id, JSON.stringify(state), issued),
        database.db.prepare("INSERT INTO sessions(token_hash,player_id,issued_at,expires_at) VALUES (?,?,?,?)").bind(hash, id, issued, issued + 604800000),
      ]);
      const client = createClient(test);
      client.jar.set("__Host-tvz_session", token);
      client.playerId = id; client.csrfToken = await sha256("csrf:" + token); client.revision = 0;
      return { client, id, state, tokenHash: hash, subject };
    },
  };
  return test;
}

export function createClient(test) {
  const number = ++clientNumber;
  const client = {
    jar: new Map(), playerId: null, csrfToken: null, revision: 0,
    ip: `198.18.${Math.floor(number / 250) % 255}.${number % 250 + 1}`,
    async request(path, { method = "GET", body, headers = {}, environment, rawBody } = {}) {
      const requestHeaders = new Headers({ "Origin": test.env.APP_ORIGIN, "Sec-Fetch-Site": "same-origin",
        "CF-Connecting-IP": client.ip, ...headers });
      if (client.jar.size && !requestHeaders.has("Cookie")) requestHeaders.set("Cookie", [...client.jar].map(([key, value]) => key + "=" + value).join("; "));
      if (client.playerId && !requestHeaders.has("X-Player-ID")) requestHeaders.set("X-Player-ID", client.playerId);
      if (client.csrfToken && !requestHeaders.has("X-CSRF-Token")) requestHeaders.set("X-CSRF-Token", client.csrfToken);
      if (method === "POST" && !requestHeaders.has("Content-Type")) requestHeaders.set("Content-Type", "application/json");
      const request = new Request(test.env.APP_ORIGIN + path, { method, headers: requestHeaders,
        ...(method === "POST" ? { body: rawBody ?? JSON.stringify(body ?? {}) } : {}) });
      const response = await test.app.fetch(request, environment ?? test.env, { waitUntil: promise => promise.catch(() => {}) });
      for (const cookie of response.headers.getSetCookie()) {
        const [pair] = cookie.split(";"), index = pair.indexOf("=");
        const name = pair.slice(0, index), value = pair.slice(index + 1);
        if (/Max-Age=0(?:;|$)/i.test(cookie)) client.jar.delete(name); else client.jar.set(name, value);
      }
      const text = await response.text();
      let json; try { json = JSON.parse(text); } catch { /* HTML assets and CSV are valid. */ }
      if (json?.csrfToken) client.csrfToken = json.csrfToken;
      if (json?.player?.id) client.playerId = json.player.id;
      if (Number.isSafeInteger(json?.revision)) client.revision = json.revision;
      return { response, status: response.status, json, text };
    },
    post: (path, body, options = {}) => client.request(path, { ...options, method: "POST", body }),
    command: (command, args = [], overrides = {}) => client.post("/api/commands", {
      command, args, expectedRevision: client.revision, idempotencyKey: crypto.randomUUID(), ...overrides,
    }),
    async login(subject = "test-subject-" + number, { claims = {}, turnstileToken = "test-turnstile" } = {}) {
      const issued = await client.post("/api/auth/nonce", {});
      assert.equal(issued.status, 200, "nonce: " + issued.text);
      const { nonce, csrfToken } = issued.json;
      const seconds = Math.floor(test.now / 1000);
      const credential = await testGoogleToken({ iss: "https://accounts.google.com", aud: test.env.GOOGLE_CLIENT_ID,
        sub: subject, nonce, iat: seconds, exp: seconds + 3600, ...claims });
      const body = { credential, nonce, csrfToken, turnstileToken };
      return { ...await client.post("/api/auth/google", body), body, subject };
    },
    async startGithub(turnstileToken = "test-turnstile") {
      const response = await client.post("/api/auth/github/start", { turnstileToken });
      if (response.status !== 200) return response;
      const authorization = new URL(response.json.authorizationUrl);
      return { ...response, authorization, state: authorization.searchParams.get("state") };
    },
    async finishGithub(start, id, fixture = {}) {
      const code = crypto.randomUUID().replaceAll("-", "");
      test.githubCodes.set(code, { id, challenge: start.authorization.searchParams.get("code_challenge"), ...fixture });
      const binding = client.jar.get("__Host-tvz_oauth_github");
      const callback = await client.request("/api/auth/github/callback?" + new URLSearchParams({ state: start.state, code }),
        { headers: { Origin: "https://github.com", "Sec-Fetch-Site": "cross-site", Cookie: binding ? "__Host-tvz_oauth_github=" + binding : "" } });
      return { ...callback, code };
    },
    async loginGithub(id, fixture = {}) {
      const start = await client.startGithub();
      assert.equal(start.status, 200, start.text);
      const callback = await client.finishGithub(start, id, fixture);
      const result = await client.request("/api/auth/github/result");
      if (result.json.authenticated) await client.request("/api/auth/session");
      return { ...result, callback, start };
    },
  };
  return client;
}
