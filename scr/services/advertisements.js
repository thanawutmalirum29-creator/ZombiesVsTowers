/**
 * Optional advertisements. This module never credits a wallet or changes a save.
 * Browser callbacks are telemetry, never proof of a provider-verified reward.
 * Production starts OFF; neither supported provider has H5 reward SSV.
 */
export const AD_PLACEMENTS = Object.freeze({
  daily_reward_bonus: Object.freeze({ type: "reward", enabled: true, label: "โบนัสรางวัลรายวัน" }),
  wave_reward_bonus: Object.freeze({ type: "reward", enabled: true, label: "โบนัสหลังจบเวฟ" }),
  shop_free_reward: Object.freeze({ type: "reward", enabled: true, label: "รางวัลสมัครใจในร้านค้า" }),
  return_to_base: Object.freeze({ type: "browse", enabled: false, label: "กลับฐาน" }),
});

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
    publisherId: String(value.publisherId || ""),
    provider: String(value.provider || ""),
    // A server-provided display hint only. Enforcement belongs in the backend.
    remainingViews: Number.isInteger(value.remainingViews) ? value.remainingViews : null,
    dailyLimit: Number.isInteger(value.dailyLimit) ? Math.max(0, Math.min(3, value.dailyLimit)) : 3,
    minimumIntervalMs: Math.max(600, Math.min(3600, Number(value.minimumIntervalSeconds) || 600)) * 1000,
    placements: Object.fromEntries(Object.entries(AD_PLACEMENTS).map(([id, placement]) => [
      id, typeof value.placements?.[id] === "boolean" ? value.placements[id] : placement.enabled,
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
export function createAdvertisementService({ config: initialConfig, provider, hooks = {}, clock = () => Date.now() } = {}) {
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

  function getStatus(placementId, { inBattle: suppliedBattle = false } = {}) {
    const placement = Object.hasOwn(AD_PLACEMENTS, placementId) ? AD_PLACEMENTS[placementId] : null;
    let reason;
    if (!placement) reason = "unknown_placement";
    else if (config.mode === "OFF") reason = "off";
    else if (config.mode === "TEST" && !TEST_ENVIRONMENTS.has(config.environment)) reason = "test_forbidden";
    else if (!config.placements[placementId]) reason = "disabled";
    else if (busy) reason = "busy";
    else if (inBattle(suppliedBattle)) reason = "in_battle";
    else if (!provider || typeof provider.show !== "function") reason = "unavailable";
    else if (provider.environment !== config.environment || provider.mode !== config.mode ||
      (config.provider && config.provider !== provider.name) ||
      (provider.name === "mock" && (config.mode !== "TEST" || !TEST_ENVIRONMENTS.has(config.environment)))) reason = "provider_mismatch";
    else if (config.mode === "LIVE" && (!config.approved || !PUBLISHER_ID.test(config.publisherId))) reason = "not_approved";
    // No supported H5 provider can certify a rewarded impression server-side.
    // Do not offer a promised reward and then withhold it after the user watches.
    else if (config.mode === "LIVE" && placement.type === "reward") reason = "verification_unavailable";
    else if (config.remainingViews !== null && config.remainingViews <= 0) reason = "server_limit";
    else if (config.mode === "LIVE" && clock() - lastAttempt < config.minimumIntervalMs) reason = "cooldown";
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
    busy = true;
    if (config.mode === "LIVE") lastAttempt = clock();
    notify({ type: "state", busy: true, placementId });
    let started = false, snapshot, closed = false;
    let result = { status: "error", reason: "error" };
    try {
      result = await provider.show({
        placementId,
        type: AD_PLACEMENTS[placementId].type,
        optIn: true,
        canShow: () => !closed && !inBattle(suppliedBattle),
        onStart: () => {
          if (closed || inBattle(suppliedBattle)) throw Error("Ad cannot start during battle");
          if (started) return;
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
 * TEST always adds data-adbreak-test="on". LIVE additionally requires explicit
 * provider approval and is only usable for non-rewarded placements in this release.
 */
export function createGoogleH5Provider({
  environment = "production", mode = "OFF", publisherId = "", approved = false,
  document: doc = globalThis.document, window: browser = globalThis.window,
  loadTimeoutMs = 10000, placementTimeoutMs = 120000,
} = {}) {
  if (!["TEST", "LIVE"].includes(mode)) throw Error("An explicit TEST or LIVE mode is required");
  if (mode === "TEST" && !TEST_ENVIRONMENTS.has(environment)) throw Error("Google test ads require staging or development");
  if (!PUBLISHER_ID.test(publisherId)) throw Error("A valid AdSense publisher ID is required");
  if (mode === "LIVE" && approved !== true) throw Error("Live H5 ads require provider approval");
  let loading;
  async function load() {
    if (!doc?.head || !browser) throw Error("Advertisements require a browser");
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      // Never reuse an unknown/test/live global script with another mode.
      if (doc.querySelector('script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]')) {
        reject(Error("An advertisement provider is already loaded"));
        return;
      }
      const script = doc.createElement("script");
      script.async = true;
      script.crossOrigin = "anonymous";
      script.dataset.zvtAdProvider = "google-h5";
      if (mode === "TEST") script.dataset.adbreakTest = "on";
      script.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(publisherId);
      const timer = setTimeout(() => { script.remove(); reject(Error("Advertisement script timed out")); }, loadTimeoutMs);
      script.onload = () => { clearTimeout(timer); resolve(); };
      script.onerror = () => { clearTimeout(timer); script.remove(); reject(Error("Advertisement script unavailable")); };
      browser.adsbygoogle = browser.adsbygoogle || [];
      doc.head.appendChild(script);
    });
    try { await loading; } catch (error) { loading = null; throw error; }
  }
  return Object.freeze({
    name: "google-h5", environment, mode, supportsVerifiedRewards: false,
    async show({ placementId, type, onStart, canShow, optIn }) {
      if (optIn !== true || canShow?.() === false || (mode === "LIVE" && type === "reward")) return { status: "unavailable" };
      await load();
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
