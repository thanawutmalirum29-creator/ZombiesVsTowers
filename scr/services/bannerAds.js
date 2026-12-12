import { BANNER_PLACEMENTS, AD_ID_PATTERNS } from "../shared/adControlPolicy.js";

const testingEnvironment = value => value === "development" || value === "staging";

export function displayConfiguration(ads = {}) {
  if (!ads || typeof ads !== "object" || Array.isArray(ads)) return { mode: "OFF" };
  const display = ads.display;
  if (ads.masterEnabled !== true || ads.emergencyDisabled === true || ads.effectiveFormats?.banner !== true ||
      !["TEST", "LIVE"].includes(ads.mode) || display?.mode !== ads.mode) return { mode: "OFF" };
  return display;
}

// The public server configuration is already an intersection of deployment and
// owner switches. Repeat the critical gates here before touching a provider.
export function bannerEligibility(config = {}, placementId, context = {}) {
  const closed = reason => ({ allowed: false, reason });
  if (!Object.hasOwn(BANNER_PLACEMENTS, placementId)) return closed("unknown_placement");
  if (!config || typeof config !== "object") return closed("off");
  if (config.mode !== "TEST" && config.mode !== "LIVE") return closed("off");
  if (config.enabled !== true || config.placements?.[placementId] !== true) return closed("disabled");
  if (!context.accountKey || !context.authenticated && !(config.mode === "TEST" && context.localDevelopment)) return closed("account_required");
  if (context.knownNative) return closed("native_ads_not_configured");
  if (context.battleActive || context.settling || context.transitioning) return closed("unsafe_game_state");
  if (context.hidden) return closed("hidden");
  if (context.offline) return closed("offline");
  if (config.environment !== context.environment) return closed("environment_mismatch");
  if (config.mode === "TEST") {
    if (!testingEnvironment(config.environment) || config.provider !== "mock") return closed("test_forbidden");
    return { allowed: true, provider: "mock" };
  }
  if (config.provider !== "google-display" || config.approved !== true || config.privacyReady !== true) return closed("not_approved");
  if (!AD_ID_PATTERNS.publisherId.test(config.publisherId || "") ||
      !AD_ID_PATTERNS.bannerAdUnit.test(config.adUnits?.[placementId] || "")) return closed("missing_unit");
  if (typeof context.origin !== "string" || !context.origin.startsWith("https://") ||
      !Array.isArray(config.approvedOrigins) || !config.approvedOrigins.includes(context.origin)) return closed("origin_not_approved");
  if (context.consent?.allowed !== true) return closed("consent_required");
  return { allowed: true, provider: "google-display" };
}

/** A single attempt per screen entry. Resize, render and observer events only
 * revoke an existing attempt; they never refresh or request another banner. */
export function createBannerAdController({ getConfig, getContext, providers, createSlot,
  layoutSafe, acquireSurface = () => null, refreshConfig = async () => {},
  clock = () => Date.now(), attemptStorage } = {}) {
  let current = null;
  let navigation = 0;
  let lastAttempt = null;
  const attempted = new WeakMap();

  function clear(reason = "navigation") {
    navigation++;
    const item = current;
    if (!item) return;
    current = null;
    item.reason = reason;
    item.abort.abort();
    try { item.providerHandle?.destroy?.(); } catch { /* Provider cleanup is optional. */ }
    item.slot?.remove();
    item.cleanup?.();
    item.lease?.release();
  }

  function permitted(item) {
    if (current !== item || item.abort.signal.aborted || !item.host.isConnected) return false;
    const context = getContext();
    return context.accountKey === item.accountKey && context.sessionIdentity === item.sessionIdentity &&
      bannerEligibility(getConfig(), item.placementId, context).allowed &&
      item.lease?.isActive() === true && layoutSafe(item.host, item.slot);
  }

  function revalidate() {
    if (current && !permitted(current)) clear("safety_changed");
  }

  async function show(host, placementId) {
    if (current?.host === host && current.placementId === placementId) {
      revalidate();
      return { status: current ? current.status : "suppressed", reason: "same_screen" };
    }
    clear();
    const epoch = navigation;
    let config = getConfig();
    const context = getContext();
    let eligibility = bannerEligibility(config, placementId, context);
    if (!eligibility.allowed) return { status: "suppressed", reason: eligibility.reason };
    if (!host?.isConnected) return { status: "suppressed", reason: "missing_surface" };
    const cadence = Math.max(config.mode === "LIVE" ? 600 : 0, Number(config.minimumIntervalSeconds) || 0) * 1000;
    if (config.mode === "LIVE") {
      try {
        const stored = Number(attemptStorage?.getItem("zvt_display_last_attempt"));
        if (stored > 0 && Number.isFinite(stored)) lastAttempt = Math.max(lastAttempt || 0, stored);
      } catch { /* An in-memory cooldown still applies if storage is blocked. */ }
    }
    if (lastAttempt !== null && clock() - lastAttempt < cadence) return { status: "suppressed", reason: "cooldown" };
    if (config.mode === "LIVE") {
      try { await refreshConfig(); } catch { return { status: "suppressed", reason: "policy_unavailable" }; }
      if (epoch !== navigation || context.accountKey !== getContext().accountKey ||
          context.sessionIdentity !== getContext().sessionIdentity) return { status: "suppressed", reason: "stale_screen" };
      config = getConfig();
      eligibility = bannerEligibility(config, placementId, getContext());
      if (!eligibility.allowed) return { status: "suppressed", reason: eligibility.reason };
      const updatedCadence = Math.max(config.mode === "LIVE" ? 600 : 0, Number(config.minimumIntervalSeconds) || 0) * 1000;
      if (lastAttempt !== null && clock() - lastAttempt < updatedCadence) return { status: "suppressed", reason: "cooldown" };
    }
    const provider = providers[eligibility.provider];
    if (!provider || provider.name !== eligibility.provider) return { status: "suppressed", reason: "missing_provider" };
    if (attempted.get(host)?.has(placementId)) return { status: "suppressed", reason: "already_requested" };
    const lease = acquireSurface("banner:" + placementId);
    if (!lease) return { status: "suppressed", reason: "another_ad_active" };
    const item = { host, placementId, accountKey: context.accountKey, sessionIdentity: context.sessionIdentity, lease,
      abort: new AbortController(), status: "loading" };
    current = item;
    try {
      const created = createSlot(host, placementId, Math.max(150, Number(config.minimumControlGap) || 150));
      item.slot = created.slot;
      item.cleanup = created.cleanup;
      if (!permitted(item)) {
        clear("unsafe_layout");
        return { status: "suppressed", reason: "unsafe_layout" };
      }
      if (!attempted.has(host)) attempted.set(host, new Set());
      attempted.get(host).add(placementId);
      lastAttempt = clock();
      if (config.mode === "LIVE") {
        try { attemptStorage?.setItem("zvt_display_last_attempt", String(lastAttempt)); } catch { /* Optional cadence persistence. */ }
      }
      item.providerHandle = await provider.mount({ slot: item.slot, placementId, config,
        signal: item.abort.signal, canRender: () => permitted(item) });
      // A late callback from a previous account/screen cannot resurrect a slot.
      if (!permitted(item)) {
        item.providerHandle?.destroy?.();
        if (current === item) clear("stale_callback");
        return { status: "suppressed", reason: "stale_callback" };
      }
      if (item.providerHandle?.status !== "filled") {
        const status = item.providerHandle?.status === "no-fill" ? "no-fill" : "error";
        clear(status);
        return { status };
      }
      item.status = "filled";
      item.slot.dataset.bannerStatus = "filled";
      return { status: "filled", placementId };
    } catch {
      if (current === item) clear("error");
      return { status: "error" };
    }
  }

  return { show, clear, revalidate,
    getState: () => current ? { placementId: current.placementId, status: current.status } : null };
}

export function createMockBannerProvider({ document, environment, outcomes = [] } = {}) {
  if (!testingEnvironment(environment)) throw new TypeError("Mock banners require development or staging");
  const queue = [...outcomes];
  return {
    name: "mock",
    async mount({ slot, config, signal, canRender }) {
      if (config.environment !== environment || config.mode !== "TEST" || signal.aborted || !canRender()) return { status: "no-fill" };
      const status = queue.shift() || "filled";
      if (status === "error") throw Error("Mock banner failure");
      if (status !== "filled") return { status: "no-fill" };
      const mock = document.createElement("div");
      mock.className = "zvt-banner-mock";
      mock.setAttribute("role", "img");
      mock.setAttribute("aria-label", "พื้นที่โฆษณาจำลอง · ไม่ใช่โฆษณาจริง");
      const label = document.createElement("strong");
      label.textContent = "พื้นที่โฆษณาจำลอง · ไม่ใช่โฆษณาจริง";
      const note = document.createElement("span");
      note.textContent = "ทดสอบการจัดวางเท่านั้น · ไม่มีการคลิกหรือรับรางวัล";
      mock.append(label, note);
      slot.querySelector(".zvt-banner-frame").append(mock);
      return { status: "filled", destroy: () => mock.remove() };
    },
  };
}

/** Display units are independent of H5 placements. The shared loader controls
 * SDK ownership; no SDK is fetched from this module or when the gates are OFF. */
export function createGoogleDisplayProvider({ document, window, loadSdk } = {}) {
  return {
    name: "google-display",
    async mount({ slot, placementId, config, signal, canRender }) {
      if (signal.aborted || !canRender()) return { status: "no-fill" };
      await loadSdk({ document, window, environment: config.environment, mode: "LIVE",
        publisherId: config.publisherId, approved: config.approved, privacyReady: config.privacyReady,
        origin: window.location.origin, approvedOrigins: config.approvedOrigins,
        canLoad: () => !signal.aborted && canRender() });
      if (signal.aborted || !canRender()) return { status: "no-fill" };
      const unit = document.createElement("ins");
      unit.className = "adsbygoogle zvt-banner-google";
      unit.dataset.adClient = config.publisherId;
      unit.dataset.adSlot = config.adUnits[placementId];
      unit.dataset.adFormat = "horizontal";
      unit.dataset.fullWidthResponsive = "true";
      slot.querySelector(".zvt-banner-frame").append(unit);
      let observer, timer;
      const destroy = () => { observer?.disconnect(); window.clearTimeout(timer); unit.remove(); };
      return new Promise(resolve => {
        let finished = false;
        const finish = status => {
          if (finished) return;
          finished = true;
          observer?.disconnect(); window.clearTimeout(timer);
          signal.removeEventListener("abort", cancel);
          if (status !== "filled") unit.remove();
          resolve({ status, destroy });
        };
        const cancel = () => finish("no-fill");
        const inspect = () => {
          if (signal.aborted || !canRender()) return finish("no-fill");
          if (unit.dataset.adStatus === "filled") finish("filled");
          else if (unit.dataset.adStatus === "unfilled") finish("no-fill");
        };
        observer = new window.MutationObserver(inspect);
        observer.observe(unit, { attributes: true, attributeFilter: ["data-ad-status"] });
        signal.addEventListener("abort", cancel, { once: true });
        timer = window.setTimeout(() => finish("no-fill"), 10000);
        try {
          if (!canRender() || typeof window.adsbygoogle?.push !== "function") return finish("error");
          window.adsbygoogle.push({});
          inspect();
        } catch { finish("error"); }
      });
    },
  };
}
