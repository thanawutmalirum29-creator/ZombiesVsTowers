/**
 * Optional advertisements. This module never credits a wallet or changes a save.
 * Browser callbacks are telemetry, never proof of a provider-verified reward.
 * Production starts OFF; no trusted H5 reward verifier is configured.
 */
import { H5_PLACEMENTS } from '../shared/adControlPolicy.js';
import { loadGoogleAdSdk } from './adSdk.js';
import { acquireAdSurface } from './adSurface.js';
export const AD_PLACEMENTS = H5_PLACEMENTS;

const TEST_ENVIRONMENTS = new Set(["development", "staging"]);
const PUBLISHER_ID = /^ca-pub-\d{16}$/;
const MESSAGES = Object.freeze({
  off: "ปิดโฆษณาอยู่",
  test_forbidden: "บัญชีจริงไม่รองรับโฆษณาทดสอบ",
  unknown_placement: "ไม่พบตำแหน่งโฆษณานี้",
  disabled: "ตำแหน่งโฆษณานี้ยังไม่เปิด",
  in_battle: "กลับฐานหรือจบการต่อสู้ก่อน",
  busy: "กำลังดำเนินการโฆษณาก่อนหน้า",
  not_approved: "ยังไม่ได้รับอนุมัติให้แสดงโฆษณาจริง",
  unavailable: "ไม่มีโฆษณาพร้อมแสดง เล่นต่อได้ทันที",
  verification_unavailable: "รางวัลโฆษณายังไม่เปิดให้ใช้กับบัญชีจริง",
  provider_mismatch: "การตั้งค่าโฆษณาไม่ตรงกับสภาพแวดล้อม",
  server_limit: "รับชมครบจำนวนที่เซิร์ฟเวอร์กำหนดแล้ว",
  cooldown: "พักโฆษณาสักครู่ เล่นเกมต่อได้ตามปกติ",
  consent_required: "เลือกดูโฆษณาด้วยตนเองก่อน",
  privacy_required: "ตัวเลือกความเป็นส่วนตัวและโฆษณายังไม่พร้อม",
  origin_not_approved: "เว็บไซต์นี้ยังไม่เปิดโฆษณา",
  policy_changed: "การตั้งค่าโฆษณาเปลี่ยนแล้ว เล่นต่อได้ตามปกติ",
  ready: "พร้อมทดสอบโฆษณา ไม่มีรางวัลในบัญชีจริง",
  live_ready: "พร้อมแสดงโฆษณา",
  error: "โฆษณาไม่พร้อม กรุณาเล่นต่อได้เลย",
});

function normalizeConfig(value = {}) {
  const environment = ["production", "staging", "development"].includes(value.environment)
    ? value.environment : "production";
  const mode = ["OFF", "TEST", "LIVE"].includes(value.mode) ? value.mode : "OFF";
  return Object.freeze({
    environment,
    mode,
    approved: value.approved === true,
    privacyReady: value.privacyReady === true,
    origin: value.origin || globalThis.location?.origin || '',
    approvedOrigins: Array.isArray(value.approvedOrigins) ? [...value.approvedOrigins] : [],
    consent: value.consent || {},
    publisherId: String(value.publisherId || ""),
    provider: String(value.provider || ""),
    // A server-provided display hint only. Enforcement belongs in the backend.
    remainingViews: Number.isInteger(value.remainingViews) ? value.remainingViews : null,
    dailyLimit: Number.isInteger(value.dailyLimit) ? Math.max(0, Math.min(3, value.dailyLimit)) : 3,
    minimumIntervalMs: Math.max(600, Math.min(86400, Number(value.minimumIntervalSeconds) || 600)) * 1000,
    placements: Object.fromEntries(Object.entries(AD_PLACEMENTS).map(([id, placement]) => [
      id, value.placements?.[id] === true,
    ])),
  });
}

/**
 * UI integration: use getStatus() before showing a button; show() requires an
 * explicit optIn. hooks capture/pause/restore must be synchronous so a provider
 * cannot display over a running game or unmuted audio. capture() returns a copy
 * of the exact previous pause/audio state; restore(snapshot) restores that state.
 * Disable starting a battle while the service publishes busy:true.
 */
export function createAdvertisementService({ config: initialConfig, provider, hooks = {}, clock = () => Date.now(), attemptStorage,
  attemptLedger = new Map() } = {}) {
  let config = normalizeConfig(initialConfig);
  let busy = false;
  let lastAttempt = -Infinity;
  const subscribers = new Set();
  const notify = event => {
    for (const listener of subscribers) {
      try { listener(Object.freeze(event)); } catch { /* Analytics/UI cannot break gameplay. */ }
    }
  };
  const inBattle = supplied => Boolean(supplied || hooks.isInBattle?.());
  const storageKey = () => 'zvt_h5_last_attempt:' + config.environment;
  const permission = () => hooks.isAllowed?.() !== false;
  function lastAttemptTime() {
    const remembered = attemptLedger.get(storageKey());
    if (Number.isFinite(remembered)) lastAttempt = Math.max(lastAttempt, remembered);
    if (config.mode === 'LIVE') { try {
      const saved = Number(attemptStorage?.getItem(storageKey()));
      if (Number.isFinite(saved) && saved > 0) lastAttempt = Math.max(lastAttempt, saved);
    } catch { /* Session storage is optional; memory cadence remains. */ } }
    return lastAttempt;
  }

  function getStatus(placementId, { inBattle: suppliedBattle = false } = {}) {
    const placement = Object.hasOwn(AD_PLACEMENTS, placementId) ? AD_PLACEMENTS[placementId] : null;
    let reason;
    if (!placement) reason = "unknown_placement";
    else if (config.mode === "OFF") reason = "off";
    else if (config.mode === "TEST" && !TEST_ENVIRONMENTS.has(config.environment)) reason = "test_forbidden";
    else if (!config.placements[placementId]) reason = "disabled";
    else if (busy) reason = "busy";
    else if (inBattle(suppliedBattle)) reason = "in_battle";
    else if (!permission()) reason = 'policy_changed';
    else if (!provider || typeof provider.show !== "function") reason = "unavailable";
    else if (provider.environment !== config.environment || provider.mode !== config.mode ||
      (config.provider && config.provider !== provider.name) ||
      (provider.name === "mock" && (config.mode !== "TEST" || !TEST_ENVIRONMENTS.has(config.environment)))) reason = "provider_mismatch";
    else if (config.mode === 'TEST' && provider.name !== 'mock') reason = 'provider_mismatch';
    else if (config.mode === "LIVE" && (!config.approved || !PUBLISHER_ID.test(config.publisherId))) reason = "not_approved";
    // No trusted provider verifier is configured for this release.
    // Do not offer a promised reward and then withhold it after the user watches.
    else if (config.mode === "LIVE" && placement.type === "reward") reason = "verification_unavailable";
    else if (config.mode === 'LIVE' && !config.approvedOrigins.includes(config.origin)) reason = 'origin_not_approved';
    else if (config.mode === 'LIVE' && (!config.privacyReady || hooks.getConsent?.(config)?.allowed !== true)) reason = 'privacy_required';
    else if (placement.type === 'reward' && (config.dailyLimit === 0 || (config.remainingViews !== null && config.remainingViews <= 0))) reason = "server_limit";
    else if (clock() - lastAttemptTime() < config.minimumIntervalMs) reason = "cooldown";
    else reason = config.mode === "TEST" ? "ready" : "live_ready";
    return Object.freeze({
      available: reason === "ready" || reason === "live_ready", reason, message: MESSAGES[reason],
      placementId, label: placement?.label || "", type: placement?.type || null,
      mode: config.mode, environment: config.environment, busy,
      testOnly: config.mode === "TEST", requiresOptIn: true,
      dailyLimit: config.dailyLimit, economyRewardsEnabled: false,
      rewardPreview: config.mode === "TEST" ? "ทดสอบเท่านั้น ไม่มีเงิน เพชร หรือไอเทมเข้าบัญชีจริง" : null,
    });
  }

  async function show(placementId, { optIn = false, inBattle: suppliedBattle = false } = {}) {
    const status = getStatus(placementId, { inBattle: suppliedBattle });
    const base = {
      placementId, mode: config.mode, providerVerified: false, rewardGranted: false,
      evidence: "client-untrusted", testOnly: config.mode === "TEST",
    };
    if (!status.available) return Object.freeze({ ...base, status: "unavailable", reason: status.reason });
    if (optIn !== true) return Object.freeze({ ...base, status: "unavailable", reason: "consent_required" });
    const lease = acquireAdSurface('h5:' + placementId);
    if (!lease) return Object.freeze({ ...base, status: 'unavailable', reason: 'busy' });
    busy = true;
    lastAttempt = clock();
    attemptLedger.set(storageKey(), lastAttempt);
    if (config.mode === 'LIVE') { try { attemptStorage?.setItem(storageKey(), String(lastAttempt)); } catch { /* Optional persistence. */ } }
    notify({ type: "state", busy: true, placementId });
    let started = false, snapshot, closed = false;
    let result = { status: "error", reason: "error" };
    try {
      result = await provider.show({
        placementId,
        type: AD_PLACEMENTS[placementId].type,
        optIn: true,
        canShow: () => !closed && lease.isActive() && permission() && !inBattle(suppliedBattle) &&
          (config.mode !== 'LIVE' || hooks.getConsent?.(config)?.allowed === true),
        onStart: () => {
          if (closed || !lease.isActive() || !permission() || inBattle(suppliedBattle)) throw Error("Ad cannot start in this state");
          if (started) return;
          if (!lease.pinUntilRelease()) throw Error('Advertisement surface was revoked');
          snapshot = hooks.capture?.();
          started = true;
          const paused = hooks.pause?.();
          if (paused && typeof paused.then === "function") throw Error("Ad pause hook must be synchronous");
        },
      });
      const allowedStatuses = ["viewed", "dismissed", "no-fill", "error", "unavailable"];
      result = { status: allowedStatuses.includes(result?.status) ? result.status : "error" };
    } catch {
      result = { status: "error", reason: "error" };
    } finally {
      closed = true;
      if (started) {
        try { hooks.restore?.(snapshot); } catch { result = { status: "error", reason: "restore_failed" }; }
      }
      busy = false;
      lease.release();
      notify({ type: "state", busy: false, placementId });
    }
    // Ignore any reward/verified fields supplied by a browser provider.
    const outcome = Object.freeze({ ...base, ...result });
    notify({ type: "opportunity-result", ...outcome });
    return outcome;
  }

  return Object.freeze({
    getStatus, show,
    subscribe(listener) {
      if (typeof listener !== "function") throw TypeError("Expected a listener");
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    updateConfig(nextConfig) {
      if (busy) throw Error("Cannot change advertisement configuration while active");
      config = normalizeConfig(nextConfig);
      notify({ type: "configuration", mode: config.mode, busy: false });
    },
  });
}

/** Isolated UI test provider: never renders, requests, clicks, or rewards a real ad. */
export function createMockAdProvider({ environment, outcomes = ["viewed", "no-fill"] } = {}) {
  if (!TEST_ENVIRONMENTS.has(environment)) throw Error("Mock ads require development or staging");
  let cursor = 0;
  const sequence = Array.isArray(outcomes) && outcomes.length ? [...outcomes] : ["no-fill"];
  return Object.freeze({
    name: "mock", environment, mode: "TEST", supportsVerifiedRewards: false,
    async show({ onStart, canShow, optIn }) {
      if (optIn !== true || canShow?.() === false) return { status: "unavailable" };
      const status = sequence[cursor++ % sequence.length];
      if (status === "no-fill") return { status };
      if (!["viewed", "dismissed", "error"].includes(status)) return { status: "error" };
      onStart?.();
      if (status === "error") throw Error("Simulated provider error");
      return { status };
    },
  });
}

/**
 * Official H5 adapter. Creating it does not load Google's script or request ads.
 * Only reviewed LIVE non-rewarded placements use this adapter. TEST is always
 * the local Mock provider and never loads a Google SDK.
 */
export function createGoogleH5Provider({
  environment = "production", mode = "OFF", publisherId = "", approved = false, privacyReady = false,
  origin = globalThis.location?.origin, approvedOrigins = [],
  document: doc = globalThis.document, window: browser = globalThis.window,
  loadTimeoutMs = 10000, placementTimeoutMs = 120000,
} = {}) {
  if (mode !== 'LIVE') throw Error('Google H5 requires reviewed LIVE configuration; use Mock for tests');
  if (!PUBLISHER_ID.test(publisherId)) throw Error("A valid AdSense publisher ID is required");
  if (approved !== true || privacyReady !== true || !approvedOrigins.includes(origin)) throw Error('Live H5 requires provider, website and privacy approval');
  return Object.freeze({
    name: "google-h5", environment, mode, supportsVerifiedRewards: false,
    async show({ placementId, type, onStart, canShow, optIn }) {
      if (optIn !== true || canShow?.() === false || !['next', 'browse'].includes(type) || browser?.navigator?.onLine === false) return { status: "unavailable" };
      await loadGoogleAdSdk({ document: doc, window: browser, environment, mode, publisherId, approved, privacyReady,
        origin, approvedOrigins, canLoad: () => canShow?.() === true, loadTimeoutMs });
      if (canShow?.() === false) return { status: "unavailable" };
      return new Promise(resolve => {
        let settled = false, viewed = false;
        const finish = status => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ status });
        };
        const timer = setTimeout(() => finish("error"), placementTimeoutMs);
        const request = {
          type, name: placementId,
          beforeAd() {
            if (settled || canShow?.() === false) throw Error("Advertisement no longer permitted");
            // The watchdog only bounds waiting for inventory. The API cannot
            // cancel an ad that is already visible, so never resume the game
            // underneath it merely because a local timeout elapsed.
            clearTimeout(timer);
            try { onStart?.(); } catch (error) { finish("error"); throw error; }
          },
          beforeReward(showAd) {
            if (!settled && canShow?.() !== false) {
              try { showAd(); } catch { finish("error"); }
            } else finish("unavailable");
          },
          adViewed() { if (!settled) viewed = true; },
          adDismissed() { viewed = false; },
          // Google calls afterAd when the ad has closed, including dismissal.
          // No-fill uses adBreakDone because no before/after callbacks run.
          afterAd() { finish(type === "reward" ? (viewed ? "viewed" : "dismissed") : "viewed"); },
          adBreakDone(info) {
            if (info?.breakStatus === "viewed" && (viewed || type !== "reward")) finish("viewed");
            else if (info?.breakStatus === "dismissed") finish("dismissed");
            else if (["noAdPreloaded", "frequencyCapped", "notReady", "ignored", "other"].includes(info?.breakStatus)) finish("no-fill");
            else finish("error");
          },
        };
        try { browser.adsbygoogle.push(request); } catch { finish("error"); }
      });
    },
  });
}
