// Same-origin, cookie-authenticated transport. Local saves are never read here.
// A persisted command keeps its original identity until the server resolves it.
export const PLAY_MODE_KEY = "tvz_play_mode";
const PENDING_PREFIX = "tvz_online_pending:";
const READ_COMMANDS = new Set(["getAchievements", "getDailyQuests", "getPrestige", "getChallenges"]);
const RANK_COMMANDS = new Set(["getLeaderboard", "getMyRank", "getChallengeLeaderboard", "getMyChallengeLeaderboard"]);
const BATTLE_COMMANDS = new Set(["startWave", "completeWave", "failWave", "startChallenge", "exitChallenge"]);
const BACKUP_COMMANDS = new Set(["getBlueprintBackup", "getSurvivalBackup", "restoreSurvivalBackup", "getBalanceBackup", "restoreBalanceBackup"]);
const DEFINITIVE_REJECTIONS = new Set(["INVALID_COMMAND", "INVALID_ARGUMENT", "CLIENT_STATE_REJECTED", "INVALID_CONTEXT", "INVALID_NAME",
  "INVALID_JSON", "INVALID_CONTENT_TYPE", "INVALID_FIELD", "UNKNOWN_FIELD", "BODY_TOO_COMPLEX", "BODY_TOO_LARGE", "REVISION_REQUIRED",
  "IDEMPOTENCY_REQUIRED", "RETIRED_COMMAND", "GAME_RULE_REJECTED", "STATE_LIMIT", "RESULT_LIMIT", "INVALID_SERVER_STATE", "BATTLE_ACTIVE"]);
let battleTransport;
const extraSynchronizers = new Set();
export function registerOnlineSynchronizer(handler) {
  if (typeof handler !== "function") throw new TypeError("Online synchronizer must be a function");
  extraSynchronizers.add(handler);
  return () => extraSynchronizers.delete(handler);
}
export function registerBattleTransport(handler) {
  if (handler !== null && typeof handler !== "function") throw new TypeError("Battle transport must be a function");
  battleTransport = handler;
}

export class OnlineError extends Error {
  constructor(message, code = "ONLINE_UNAVAILABLE", status = 0) {
    super(message);
    this.name = "OnlineError";
    this.code = code;
    this.status = status;
  }
}

export function localRuntimeAllowed() {
  if (typeof window === "undefined") return true;
  return ["localhost", "127.0.0.1", "[::1]"].includes(globalThis.location?.hostname)
    && window.zvtContent?.development === true;
}

function randomId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  if (!globalThis.crypto?.getRandomValues) throw new OnlineError("เบราว์เซอร์นี้ยังสร้างคำสั่งออนไลน์อย่างปลอดภัยไม่ได้");
  return [...crypto.getRandomValues(new Uint8Array(24))].map(n => n.toString(16).padStart(2, "0")).join("");
}

const browserStorage = {
  getItem: key => globalThis.localStorage?.getItem(key) ?? null,
  setItem: (key, value) => globalThis.localStorage.setItem(key, value),
  removeItem: key => globalThis.localStorage.removeItem(key),
};

// WebKit can retain a stale localStorage view even after a cross-tab Web Lock.
// Read the durable command journal through IndexedDB transactions instead.
function browserJournal() {
  let database;
  const open = () => {
    if (database) return database;
    const opening = new Promise((resolve, reject) => {
      const request = indexedDB.open("tvz-online-journal", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("pending");
      request.onsuccess = () => {
        const db = request.result;
        const forget = () => { if (database === opening) database = null; };
        db.onclose = forget;
        db.onversionchange = () => { forget(); db.close(); };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    });
    database = opening;
    opening.catch(() => { if (database === opening) database = null; });
    return opening;
  };
  const run = async (mode, operation) => {
    let tx;
    for (let attempt = 0; attempt < 2; attempt++) {
      const opening = open(), db = await opening;
      try { tx = db.transaction("pending", mode); break; }
      catch (error) {
        if (error?.name !== "InvalidStateError") throw error;
        if (database === opening) database = null;
        try { db.close(); } catch { /* The stale handle may already be closed. */ }
        // No transaction or operation exists yet. Reopen once; never repeat
        // a write whose transaction started, aborted or has an unknown result.
        if (attempt) throw error;
      }
    }
    return new Promise((resolve, reject) => {
      let request, failure;
      tx.oncomplete = () => resolve(request.result ?? null);
      tx.onabort = () => reject(failure || tx.error || Error("บันทึกรายการที่รอยืนยันไม่สำเร็จ"));
      tx.onerror = event => { failure ||= event.target?.error || tx.error; };
      try { request = operation(tx.objectStore("pending")); }
      catch (error) {
        failure = error;
        try { tx.abort(); } catch { reject(failure); }
      }
    });
  };
  return { getItem: key => run("readonly", store => store.get(key)),
    setItem: (key, value) => run("readwrite", store => store.put(value, key)),
    removeItem: key => run("readwrite", store => store.delete(key)) };
}

export class OnlineTransport {
  constructor({ fetcher = (...args) => globalThis.fetch(...args), storage = browserStorage, journal, makeId = randomId, onState = () => {}, acquireLock, monotonic = () => performance.now() } = {}) {
    this.fetcher = fetcher;
    this.storage = storage;
    this.journal = journal ?? (storage === browserStorage && typeof window !== "undefined" ? browserJournal() : storage);
    this.acquireLock = acquireLock ?? ((playerId, operation) => typeof window !== "undefined"
      ? navigator.locks.request("tvz-online:" + playerId, operation) : operation());
    this.makeId = makeId;
    this.onState = onState;
    this.monotonic = monotonic;
    this.serverClock = null;
    // Browser accounts fail closed before any local save can be loaded. Only
    // Node tests and the explicitly marked local harness use the local adapter.
    this.mode = localRuntimeAllowed() ? "legacy" : "pending";
    this.config = null;
    this.session = null;
    this.state = null;
    this.revision = null;
    this.tail = Promise.resolve();
    this.buffer = { playTime: 0, kills: [] };
    this.contentSynchronizer = null;
  }

  preference() {
    try { return this.storage.getItem(PLAY_MODE_KEY); }
    catch { return null; }
  }

  chooseLegacy() {
    if (!localRuntimeAllowed()) throw new OnlineError("เกมนี้ต้องเชื่อมต่อบัญชีออนไลน์", "ONLINE_REQUIRED");
    this.storage.setItem(PLAY_MODE_KEY, "legacy");
    this.detachContentSynchronizer();
    this.mode = "legacy";
    this.session = null;
    this.state = null;
    this.revision = null;
    this.buffer = { playTime: 0, kills: [] };
  }

  detachContentSynchronizer() {
    const registration = this.contentSynchronizer;
    this.contentSynchronizer = null;
    if (typeof registration?.unsubscribe === "function") registration.unsubscribe();
  }

  async request(path, { body, method = body === undefined ? "GET" : "POST", authenticated = true, signal, keepalive = false } = {}) {
    signal?.throwIfAborted();
    const headers = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (authenticated && this.session?.player?.id) headers["X-Player-ID"] = this.session.player.id;
    if (method !== "GET" && authenticated && this.session?.csrfToken) headers["X-CSRF-Token"] = this.session.csrfToken;
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await this.fetcher(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        credentials: "same-origin", cache: "no-store", signal: controller.signal, keepalive });
      let payload;
      try { payload = await response.json(); }
      catch {
        controller.signal.throwIfAborted();
        throw new OnlineError("เซิร์ฟเวอร์ตอบข้อมูลไม่สมบูรณ์ กรุณาลองอีกครั้ง", "INVALID_RESPONSE", response.status);
      }
      controller.signal.throwIfAborted();
      if (!response.ok) {
        const detail = payload?.error;
        const error = new OnlineError(typeof detail === "string" ? detail : detail?.message || payload?.message || "ยังทำรายการออนไลน์ไม่ได้ กรุณาลองอีกครั้ง",
          detail?.code || payload?.code || "REQUEST_FAILED", response.status);
        error.details = detail?.details || payload?.details;
        throw error;
      }
      if (Number.isSafeInteger(payload?.serverTime) && payload.serverTime >= 0)
        this.serverClock = { time: payload.serverTime, receivedAt: this.monotonic() };
      return payload;
    } catch (error) {
      if (error instanceof OnlineError || signal?.aborted) throw error;
      const networkError = new OnlineError("เชื่อมต่อบัญชีออนไลน์ไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง", "NETWORK_ERROR");
      if (this.mode === "online" && typeof window !== "undefined" && window.zvtContent?.reportNetworkFailure) {
        try { window.zvtContent.reportNetworkFailure(networkError); } catch { /* Pending commands still retain their original key. */ }
      }
      throw networkError;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
    }
  }

  async loadConfig({ signal } = {}) {
    const configuration = await this.request("/api/config", { authenticated: false, signal });
    signal?.throwIfAborted();
    this.config = configuration;
    return this.config;
  }

  available() { return this.config?.onlineEnabled === true && this.config?.configured === true; }
  providerAvailable(provider) {
    if (!this.available()) return false;
    if (provider === "google" && !this.config.googleClientId) return false;
    return this.config.authProviders ? this.config.authProviders[provider] === true
      : provider === "google" && Boolean(this.config.googleClientId);
  }
  serverNow() { return this.serverClock ? this.serverClock.time + Math.max(0, this.monotonic() - this.serverClock.receivedAt) : Date.now(); }

  async readSession({ signal } = {}) {
    const session = await this.request("/api/auth/session", { authenticated: false, signal });
    signal?.throwIfAborted();
    if (session.authenticated && (!session.player?.id || !session.csrfToken)) throw new OnlineError("ข้อมูลบัญชีไม่ครบถ้วน กรุณาเข้าสู่ระบบใหม่");
    if (this.mode === "online" && this.session?.player?.id && session.authenticated && session.player.id !== this.session.player.id)
      throw new OnlineError("บัญชีถูกเปลี่ยนในอีกแท็บ กรุณาโหลดหน้าบัญชีใหม่", "ACCOUNT_CHANGED", 409);
    if (!session.authenticated) this.detachContentSynchronizer();
    this.session = session.authenticated ? session : null;
    return session;
  }

  async enterOnline({ signal } = {}) {
    if (!this.available()) throw new OnlineError("ระบบบัญชีออนไลน์ยังไม่พร้อมให้บริการ", "ONLINE_DISABLED");
    if (typeof window !== "undefined" && (!globalThis.navigator?.locks || !globalThis.indexedDB))
      throw new OnlineError("เบราว์เซอร์นี้ยังบันทึกรายการออนไลน์อย่างปลอดภัยไม่ได้ กรุณาอัปเดตเบราว์เซอร์แล้วลองอีกครั้ง", "UNSUPPORTED_BROWSER");
    const session = await this.readSession({ signal });
    signal?.throwIfAborted();
    if (!session.authenticated) throw new OnlineError("กรุณาเข้าสู่ระบบบัญชีออนไลน์อีกครั้ง", "SESSION_REQUIRED", 401);
    if (typeof window !== "undefined" && window.zvtContent?.ensureOnlineReady) await window.zvtContent.ensureOnlineReady();
    signal?.throwIfAborted();
    this.storage.setItem(PLAY_MODE_KEY, "online");
    this.detachContentSynchronizer();
    this.mode = "online";
    this.state = null;
    this.revision = null;
    if (typeof window !== "undefined" && window.zvtContent?.registerSynchronizer) {
      const registration = { unsubscribe: null };
      this.contentSynchronizer = registration;
      const assertCurrent = () => {
        this.requireSession();
        if (this.contentSynchronizer !== registration)
          throw new OnlineError("บริบทบัญชีเปลี่ยนแล้ว กรุณาตรวจสอบการเชื่อมต่ออีกครั้ง", "ACCOUNT_CHANGED", 409);
      };
      registration.unsubscribe = window.zvtContent.registerSynchronizer(async () => {
        // A loader may already have copied its callback list when the player
        // logs out or signs in again. Such a callback must not resume a battle.
        assertCurrent();
        await this.recoverPending();
        assertCurrent();
        await this.invoke("getState");
        assertCurrent();
        for (const synchronize of extraSynchronizers) {
          await synchronize({ transport: this });
          assertCurrent();
        }
      });
    }
    return session;
  }

  async resumeSession({ signal } = {}) {
    try { await this.enterOnline({ signal }); return true; }
    catch (error) {
      if (error?.code === "SESSION_REQUIRED") return false;
      throw error;
    }
  }

  loginNonce({ signal } = {}) { return this.request("/api/auth/nonce", { body: {}, authenticated: false, signal }); }

  async loginGoogle(values, { signal } = {}) {
    await this.request("/api/auth/google", { body: values, authenticated: false, signal });
    signal?.throwIfAborted();
    return this.enterOnline({ signal });
  }

  async beginGithubLogin(turnstileToken, { signal } = {}) {
    if (!this.providerAvailable("github")) throw new OnlineError("ยังไม่ได้เปิดการเข้าสู่ระบบด้วย GitHub", "AUTH_NOT_CONFIGURED", 503);
    const response = await this.request("/api/auth/github/start", { body: { turnstileToken }, authenticated: false, signal });
    signal?.throwIfAborted();
    let url;
    try { url = new URL(response.authorizationUrl); } catch { /* Reject malformed provider navigation. */ }
    if (!url || url.origin !== "https://github.com" || url.pathname !== "/login/oauth/authorize" || url.username || url.password)
      throw new OnlineError("ปลายทางเข้าสู่ระบบไม่ถูกต้อง กรุณาลองอีกครั้ง", "INVALID_RESPONSE");
    this.storage.setItem(PLAY_MODE_KEY, "online");
    return response;
  }

  async completeGithubLogin({ signal } = {}) {
    const result = await this.request("/api/auth/github/result", { authenticated: false, signal });
    if (!result.authenticated) {
      const error = new OnlineError(result.error?.message || "กรุณาเริ่มเข้าสู่ระบบด้วย GitHub อีกครั้ง",
        result.error?.code || "LOGIN_EXPIRED", result.error?.status || 401);
      error.details = result.error?.details;
      throw error;
    }
    return this.enterOnline({ signal });
  }

  invokeBattle(command, args) {
    if (!battleTransport) return Promise.reject(new OnlineError("การต่อสู้ออนไลน์ยังไม่เปิดระหว่างตรวจสอบระบบ กรุณาลองอีกครั้งเมื่อพร้อมให้บริการ", "BATTLE_VERIFICATION_UNAVAILABLE"));
    return Promise.resolve().then(() => battleTransport({ transport: this, command, args }));
  }

  serial(operation) {
    const guarded = () => this.acquireLock(this.session?.player?.id || "signed-out", operation);
    const pending = this.tail.then(guarded, guarded);
    this.tail = pending.catch(() => {});
    return pending;
  }

  requireSession() {
    if (this.mode !== "online" || !this.session?.player?.id) throw new OnlineError("กรุณาเข้าสู่บัญชีออนไลน์", "SESSION_REQUIRED", 401);
  }

  journalKey() { this.requireSession(); return PENDING_PREFIX + this.session.player.id; }

  async readPending() {
    const raw = await this.journal.getItem(this.journalKey());
    if (raw === null) return null;
    try {
      const pending = JSON.parse(raw);
      if (pending.playerId !== this.session.player.id || !pending.body?.idempotencyKey || !Array.isArray(pending.body.args)) throw Error();
      return pending;
    } catch { throw new OnlineError("รายการที่รอยืนยันอ่านไม่ได้ กรุณาติดต่อผู้ดูแลโดยไม่ล้างข้อมูลเบราว์เซอร์", "INVALID_PENDING_COMMAND"); }
  }

  acceptState(payload) {
    if (!payload?.state || !Number.isSafeInteger(payload.revision) || payload.revision < 0) throw new OnlineError("สถานะบัญชีที่ได้รับไม่สมบูรณ์", "INVALID_RESPONSE");
    if (payload.playerId && payload.playerId !== this.session?.player?.id) throw new OnlineError("บัญชีเปลี่ยนจากอีกหน้าต่าง กรุณาเปิดเกมใหม่", "ACCOUNT_CHANGED", 409);
    this.state = payload.state;
    this.state.playerData = { ...this.state.playerData, playerId: this.session.player.id };
    if (typeof this.state.playerData.name === "string") this.session.player.name = this.state.playerData.name;
    this.revision = payload.revision;
    this.onState(this.state);
    return this.state;
  }

  async fetchState() {
    this.requireSession();
    return this.acceptState(await this.request("/api/state"));
  }

  async sendPending(pending) {
    const key = this.journalKey();
    try {
      const payload = await this.request("/api/commands", { body: pending.body });
      this.acceptState(payload);
      await this.journal.removeItem(key);
      if (pending.body.command === "renamePlayer") return this.state;
      return payload.result && typeof payload.result === "object" && Object.hasOwn(payload.result, "state")
        ? { ...payload.result, state: this.state } : payload.result;
    } catch (error) {
      if (error.code === "REVISION_CONFLICT") {
        await this.journal.removeItem(key);
        await this.fetchState();
        throw new OnlineError("ข้อมูลเปลี่ยนจากอีกหน้าต่าง อัปเดตข้อมูลล่าสุดแล้ว กรุณาตรวจสอบและทำรายการใหม่", "REVISION_CONFLICT", 409);
      }
      if (error.code === "IDEMPOTENCY_CONFLICT") {
        await this.journal.removeItem(key);
        await this.fetchState();
        throw new OnlineError("รหัสรายการตรงกับคำสั่งอื่น อัปเดตบัญชีล่าสุดแล้ว กรุณาตรวจสอบก่อนทำรายการใหม่", "IDEMPOTENCY_CONFLICT", 409);
      }
      // A rejected validation/authz command cannot have committed. Network, 5xx,
      // quota and account/session errors retain the same key for recovery.
      if (DEFINITIVE_REJECTIONS.has(error.code)) await this.journal.removeItem(key);
      throw error;
    }
  }

  recoverPending() {
    return this.serial(async () => {
      const pending = await this.readPending();
      return pending ? this.sendPending(pending) : null;
    });
  }

  invoke(command, args = []) {
    try { this.requireSession(); } catch (error) { return Promise.reject(error); }
    if (command === "activateTeam") args = args.slice(0, 2);
    if (BACKUP_COMMANDS.has(command)) return Promise.reject(new OnlineError("เซฟเดิมไม่ใช้กับบัญชีออนไลน์ คุณส่งออกไฟล์เดิมได้จากหน้าเข้าสู่ระบบ", "LEGACY_ONLY"));
    if (BATTLE_COMMANDS.has(command)) return this.invokeBattle(command, args);
    if (RANK_COMMANDS.has(command)) return battleTransport ? this.invokeBattle(command, args)
      : Promise.reject(new OnlineError("อันดับออนไลน์ยังไม่เปิดจนกว่าผลการต่อสู้จะตรวจสอบได้", "LEADERBOARD_DISABLED"));
    if (command === "heartbeat") {
      this.buffer.playTime = Math.min(3600, this.buffer.playTime + Math.max(0, Math.min(30, Number(args[0]) || 0)));
      return Promise.resolve({ ok: true, buffered: true });
    }
    if (command === "killZombie") {
      if (this.buffer.kills.length < 512) this.buffer.kills.push(args.slice(0, 3));
      return Promise.resolve({ buffered: true, rewardMoney: 0, rewardDiamonds: 0, rewardExp: 0, blueprint: null, state: this.state });
    }
    return this.serial(async () => {
      if (command === "getState") {
        const pending = await this.readPending();
        if (pending) await this.sendPending(pending);
        return this.fetchState();
      }
      if (READ_COMMANDS.has(command)) {
        return (await this.request("/api/query", { body: { command, args } })).result;
      }
      const pending = await this.readPending();
      if (pending) {
        if (pending.body.command !== command || JSON.stringify(pending.body.args) !== JSON.stringify(args))
          throw new OnlineError("มีรายการก่อนหน้ารอยืนยัน กรุณากดลองรายการเดิมอีกครั้ง หรือกู้คืนรายการในเมนูบัญชี", "PENDING_TRANSACTION");
        return this.sendPending(pending);
      }
      if (this.revision === null) await this.fetchState();
      const next = { playerId: this.session.player.id,
        body: { command, args, expectedRevision: this.revision, idempotencyKey: this.makeId() } };
      // Writing the journal must succeed before sending anything to the server.
      await this.journal.setItem(this.journalKey(), JSON.stringify(next));
      return this.sendPending(next);
    });
  }

  async logout(allDevices = false) {
    await this.serial(() => this.request(allDevices ? "/api/auth/logout-all" : "/api/auth/logout", { body: {} }));
    this.detachContentSynchronizer();
    this.session = null;
    this.state = null;
    this.revision = null;
    // Keep the explicit online preference; next startup asks the user to sign in.
  }

  async exportAccount() {
    this.requireSession();
    return this.request("/api/account/export");
  }

  async deleteAccount() {
    this.requireSession();
    const id = this.session.player.id;
    await this.serial(() => this.request("/api/account/delete", { body: { confirmPlayerId: id } }));
    this.detachContentSynchronizer();
    await this.journal.removeItem(PENDING_PREFIX + id);
    this.session = null;
    this.state = null;
    this.revision = null;
  }
}

export const online = new OnlineTransport({
  onState: state => {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("tvz:online-state", { detail: state }));
  },
});
export function isOnlineMode() { return online.mode === "online" || online.mode === "pending"; }
export function currentOnlinePlayer() { return online.session?.player ?? null; }

export function exportLegacyData(storage = browserStorage) {
  const keys = ["tvz_local_player", "tvz_fullsave", "tvz_player", "tvz_before_econ_b", "tvz_before_survival_s2",
    "tvz_before_blueprints_v3", "tvz_before_independent_gacha", "tvz_before_saved_teams", "tvz_unreadable_player"];
  return { format: "zvt-legacy-export", version: 1, trust: "unverified-local", exportedAt: new Date().toISOString(),
    saves: Object.fromEntries(keys.map(key => [key, storage.getItem(key)]).filter(([, value]) => value !== null)) };
}
