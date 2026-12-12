import { state } from "../core/state.js";
import { online } from "../services/onlineTransport.js";
import { BANNER_PLACEMENTS } from "../shared/adControlPolicy.js";
import { displayConfiguration, bannerEligibility, createBannerAdController, createMockBannerProvider, createGoogleDisplayProvider } from "../services/bannerAds.js";
import { loadGoogleAdSdk } from "../services/adSdk.js";
import { acquireAdSurface, subscribeAdSurface } from "../services/adSurface.js";
import { getAdConsent, knownNativeAdContext } from "../services/adConsent.js";
import { refreshAdConfiguration } from "../services/adConfigRefresh.js";

let controller, stylesheet, cleanupListeners, screenSequence = 0;
const configuration = () => displayConfiguration(online.config?.ads);
const localDevelopment = () => ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) && window.zvtContent?.development === true;
const context = () => ({
  environment: online.config?.environment,
  origin: location.origin,
  authenticated: online.mode === "online" && Boolean(online.session?.player?.id),
  localDevelopment: localDevelopment(),
  accountKey: online.session?.player?.id || (localDevelopment() ? "local-development" : null),
  sessionIdentity: online.session,
  battleActive: !state.planning || state.waveStarting || Boolean(state.autoPlay),
  settling: state.waveCompleting || Boolean(state.settlementError),
  transitioning: state.battleLoading,
  hidden: document.hidden,
  offline: navigator.onLine === false,
  knownNative: knownNativeAdContext(),
  consent: getAdConsent(configuration()),
});

function styles() {
  if (stylesheet) return stylesheet;
  stylesheet = new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.id = "bannerAdStyles"; link.rel = "stylesheet";
    link.href = new URL("../../assets/banner-ads.css", import.meta.url).href;
    link.onload = resolve;
    link.onerror = () => { stylesheet = null; link.remove(); reject(Error("Banner styles unavailable")); };
    document.head.append(link);
  });
  return stylesheet;
}

function initialSceneReady() {
  const shell = document.getElementById("appShell");
  if (!shell?.hasAttribute("data-content-await")) return Promise.resolve(true);
  // Bootstrap prepares lobby artwork after main.init returns. This one initial
  // transition may finish later than a frame; do not race its protected gate.
  return new Promise(resolve => {
    const observer = new MutationObserver(() => {
      if (!shell.hasAttribute("data-content-await") && !shell.inert) finish(true);
    });
    const leave = () => finish(false);
    const timer = setTimeout(leave, 30000);
    function finish(ready) {
      observer.disconnect(); clearTimeout(timer); window.removeEventListener("pagehide", leave); resolve(ready);
    }
    observer.observe(shell, { attributes: true, attributeFilter: ["data-content-await", "inert"] });
    window.addEventListener("pagehide", leave, { once: true });
  });
}

function visible(element) {
  if (!element?.isConnected || element.closest("[hidden], [inert]")) return false;
  for (let item = element; item; item = item.parentElement) {
    const css = getComputedStyle(item);
    if (css.display === "none" || css.visibility === "hidden") return false;
  }
  return element.getBoundingClientRect().width > 0;
}

// Clip controls to scroll containers. A button scrolled out of a menu cannot
// receive an accidental click; its sticky close control is still checked.
function clippedRect(element) {
  if (!visible(element)) return null;
  const source = element.getBoundingClientRect();
  const rect = { left: Math.max(0, source.left), right: Math.min(innerWidth, source.right),
    top: Math.max(0, source.top), bottom: Math.min(innerHeight, source.bottom) };
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    const bounds = parent.getBoundingClientRect();
    if (/(hidden|clip|auto|scroll)/.test(style.overflowX)) {
      rect.left = Math.max(rect.left, bounds.left); rect.right = Math.min(rect.right, bounds.right);
    }
    if (/(hidden|clip|auto|scroll)/.test(style.overflowY)) {
      rect.top = Math.max(rect.top, bounds.top); rect.bottom = Math.min(rect.bottom, bounds.bottom);
    }
  }
  return rect.left < rect.right && rect.top < rect.bottom ? rect : null;
}

export function bannerLayoutSafe(host, slot) {
  if (innerHeight < 480 || innerWidth < 320 || !visible(host) || !visible(slot)) return false;
  const frame = slot.querySelector(".zvt-banner-frame"), box = frame?.getBoundingClientRect();
  if (!box || box.width < 280 || box.left < -1 || box.right > innerWidth + 1) return false;
  const modal = host.closest('[role="dialog"]');
  if (state.inBattle && (!modal || !modal.classList.contains("zvt-banner-shield"))) return false;
  const visibleBox = clippedRect(frame);
  if (!visibleBox) return true; // A safe inline unit may be below the fold.
  const gap = Math.max(150, Number(slot.dataset.controlGap) || 150);
  for (const control of document.querySelectorAll('button, a[href], input, textarea, select, summary, [role="button"]')) {
    if (slot.contains(control)) return false;
    const rect = clippedRect(control);
    if (!rect) continue;
    const dx = Math.max(0, rect.left - visibleBox.right, visibleBox.left - rect.right);
    const dy = Math.max(0, rect.top - visibleBox.bottom, visibleBox.top - rect.bottom);
    if (Math.hypot(dx, dy) + 1 < gap) return false;
  }
  return true;
}

function createSlot(host, placementId, gap) {
  const slot = document.createElement("aside");
  slot.className = "zvt-banner-space";
  slot.dataset.bannerPlacement = placementId;
  slot.dataset.bannerStatus = "loading";
  slot.dataset.controlGap = String(gap);
  slot.style.setProperty("--banner-control-gap", gap + "px");
  slot.setAttribute("aria-label", "โฆษณา · " + BANNER_PLACEMENTS[placementId].label);
  const frame = document.createElement("div"); frame.className = "zvt-banner-frame";
  const label = document.createElement("small"); label.className = "zvt-banner-label"; label.textContent = "โฆษณา";
  slot.append(label, frame);
  host.classList.add("zvt-banner-host");
  const modal = host.closest('[role="dialog"]');
  if (modal) modal.classList.add("zvt-banner-shield");
  host.append(slot);
  const observer = new MutationObserver(syncBannerSafety);
  const sizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(syncBannerSafety) : null;
  sizeObserver?.observe(frame); // May only revoke a slot; never requests/refreshes.
  // Observe screen visibility and removal, not the simulation or every counter.
  for (let item = host; item; item = item.parentElement)
    observer.observe(item, { attributes: true, attributeFilter: ["hidden", "inert", "style", "class"], childList: true });
  return { slot, cleanup() {
    observer.disconnect(); sizeObserver?.disconnect(); host.classList.remove("zvt-banner-host"); modal?.classList.remove("zvt-banner-shield");
  } };
}

function runtime() {
  if (controller) return controller;
  const providers = { "google-display": createGoogleDisplayProvider({ document, window, loadSdk: loadGoogleAdSdk }) };
  if (["development", "staging"].includes(online.config?.environment))
    providers.mock = createMockBannerProvider({ document, environment: online.config.environment });
  let attemptStorage;
  try { attemptStorage = sessionStorage; } catch { /* Optional cooldown persistence. */ }
  controller = createBannerAdController({ getConfig: configuration, getContext: context,
    providers, createSlot, layoutSafe: bannerLayoutSafe, acquireSurface: acquireAdSurface,
    refreshConfig: refreshAdConfiguration, attemptStorage });
  return controller;
}

export function initializeBannerAds({ signal } = {}) {
  if (cleanupListeners) return;
  const events = [[window, "resize"], [window, "offline"], [window, "tvz:online-state"], [window, "storage"],
    [window, "zvt:ad-policy"], [window, "zvt:ad-consent"],
    [document, "visibilitychange"], [document, "scroll"]];
  for (const [target, event] of events) target.addEventListener(event, syncBannerSafety, { passive: true, capture: event === "scroll" });
  const leave = () => clearBannerAds("page_closed");
  window.addEventListener("pagehide", leave);
  const unsubscribe = subscribeAdSurface(syncBannerSafety);
  cleanupListeners = () => {
    clearBannerAds("shutdown");
    for (const [target, event] of events) target.removeEventListener(event, syncBannerSafety, { capture: event === "scroll" });
    window.removeEventListener("pagehide", leave); unsubscribe?.(); cleanupListeners = null; controller = null;
  };
  signal?.addEventListener("abort", cleanupListeners, { once: true });
}

export async function mountBannerPlacement(host, placementId) {
  const sequence = ++screenSequence, initial = context();
  // An OFF configuration creates no slot, style request, SDK, timer or API call.
  if (!bannerEligibility(configuration(), placementId, context()).allowed) {
    clearBannerAds("disabled_surface");
    return { status: "suppressed" };
  }
  try {
    if (!await initialSceneReady()) return { status: "suppressed", reason: "scene_unavailable" };
    await styles();
    // The trusted content gate and dialog stack finish their current transition
    // before geometry is measured. This is one frame per explicit screen entry.
    await new Promise(resolve => requestAnimationFrame(resolve));
    const now = context();
    if (sequence !== screenSequence || initial.accountKey !== now.accountKey || initial.sessionIdentity !== now.sessionIdentity)
      return { status: "suppressed", reason: "stale_screen" };
    return await runtime().show(host, placementId);
  } catch { clearBannerAds("unavailable"); return { status: "error" }; }
}

export function clearBannerAds(reason) { screenSequence++; controller?.clear(reason); }
export function syncBannerSafety() { controller?.revalidate(); }
