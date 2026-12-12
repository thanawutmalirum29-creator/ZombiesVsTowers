import { createAdvertisementService, createMockAdProvider, createGoogleH5Provider } from "./advertisements.js";
import { online, isOnlineMode } from "./onlineTransport.js";
import { clientAnalytics } from "./clientAnalytics.js";
import { state } from "../core/state.js";
import { confirmGameAction } from "../ui/dialogs.js";
import { showToast } from "../ui/toast.js";
import { isAdvertisementMuted, setAdvertisementMuted } from "../systems/soundSystem.js";
import { mountRewardedOfferEntry } from "../ui/rewardedOffersUI.js";
import { getAdConsent, resetAdConsent, knownNativeAdContext } from './adConsent.js';
import { refreshAdConfiguration } from './adConfigRefresh.js';
import { releaseBannerAdSurface, releaseAllAdSurfaces } from './adSurface.js';

let service, configuration, serviceSession, pausedSnapshot;
const attemptLedger = new Map(); // Survives a config/session refresh even when browser storage is blocked.
const fighting = () => Boolean(!state.planning || state.waveStarting || state.waveCompleting || state.settlementError || state.autoPlay);

function getService() {
  const ads = online.config?.ads;
  if (!isOnlineMode() || !ads || ads.mode === "OFF" || knownNativeAdContext()) return null;
  const config = { ...ads, environment: online.config.environment };
  if (config.mode === "TEST" && !["development", "staging"].includes(config.environment)) return null;
  const key = JSON.stringify(config);
  if (service && key === configuration && serviceSession === online.session) return service;
  const session = online.session;
  let provider;
  try {
    if (config.provider === "mock" && config.mode === "TEST") provider = createMockAdProvider({ environment: config.environment });
    else if (config.provider === "google-h5" && config.mode === 'LIVE') provider = createGoogleH5Provider(config);
    else return null;
  } catch { return null; }
  let attemptStorage;
  try { attemptStorage = sessionStorage; } catch { /* Optional cadence persistence. */ }
  service = createAdvertisementService({ config, provider, attemptStorage, attemptLedger, hooks: {
    isInBattle: fighting,
    getConsent: () => getAdConsent(online.config?.ads),
    isAllowed: () => isOnlineMode() && online.session === session && !document.hidden && navigator.onLine !== false &&
      JSON.stringify({ ...online.config?.ads, environment: online.config?.environment }) === key,
    capture: () => (pausedSnapshot = { field: state, session, modalOpen: state.modalOpen, muted: isAdvertisementMuted() }),
    pause: () => { state.modalOpen = true; setAdvertisementMuted(true); clientAnalytics.record("ad_impression"); },
    restore: snapshot => {
      if (pausedSnapshot !== snapshot) return;
      pausedSnapshot = null;
      if (online.session !== snapshot.session) return;
      if (state === snapshot.field) { state.modalOpen = snapshot.modalOpen; state.lastTime = performance.now(); }
      setAdvertisementMuted(snapshot.muted);
    },
  } });
  configuration = key;
  serviceSession = session;
  return service;
}

// Account/config changes invalidate pending callbacks; no event causes a request.
if (typeof window !== 'undefined') {
  window.addEventListener('tvz:online-state', () => {
    if (serviceSession && online.session !== serviceSession) {
      // Release our old audio ownership synchronously at the account boundary.
      // A later provider callback must not restore state into the new account.
      if (pausedSnapshot) { setAdvertisementMuted(pausedSnapshot.muted); pausedSnapshot = null; }
      releaseAllAdSurfaces(); resetAdConsent(); service = null; configuration = null; serviceSession = null;
    }
  });
  window.addEventListener('pagehide', () => { releaseAllAdSurfaces(); resetAdConsent(); });
}

async function testClaim(placementId) {
  return online.serial(async () => {
    const key = "tvz_online_ad_pending:" + online.session.player.id + ":" + placementId;
    let idempotencyKey = await online.journal.getItem(key);
    if (!idempotencyKey) {
      idempotencyKey = crypto.randomUUID();
      await online.journal.setItem(key, idempotencyKey);
    }
    const claim = await online.request("/api/ads/claims", { body: { placementId, idempotencyKey } });
    await online.journal.removeItem(key);
    if (claim.placementId !== placementId || claim.rewardGranted || claim.reward?.amount !== 0 || claim.reward?.economicValue !== false)
      throw Error("โฆษณาทดสอบต้องไม่มีรางวัลเศรษฐกิจ");
    if (!Number.isFinite(claim.expiresAt) || claim.expiresAt <= online.serverNow()) throw Error("การทดสอบหมดอายุ กรุณาเลือกใหม่");
    return claim;
  });
}

function waitingOverlay() {
  const overlay = document.createElement("div");
  overlay.className = "overlay";
  overlay.id = "advertisementWaiting";
  overlay.style.display = "grid";
  const panel = document.createElement("div"); panel.className = "panel menu-panel";
  const heading = document.createElement("h2"); heading.textContent = "กำลังเปิดโฆษณา";
  const detail = document.createElement("p"); detail.textContent = "หากไม่มีโฆษณา เกมจะกลับมาทันที";
  panel.append(heading, detail); overlay.append(panel); document.body.append(overlay);
  return overlay;
}

export function mountAdPlacement(container, placementId) {
  const ads = getService();
  if (!container) return null;
  // Offer details stay visible while advertisements are closed, without
  // loading an ad SDK or promising a reward that cannot yet be verified.
  const offers = isOnlineMode() && placementId !== 'after_battle' ? mountRewardedOfferEntry(container, placementId, {
    canOpen: () => !fighting(),
    loadBoost: async () => {
      const playerId = online.session?.player?.id;
      if (!playerId) return null;
      const result = await online.request("/api/ads/boost");
      return online.session?.player?.id === playerId ? result : null;
    },
  }) : null;
  if (!ads) return offers;
  const previous = container.querySelector(`[data-ad-placement="${placementId}"]`);
  if (previous) return previous;
  const status = ads.getStatus(placementId);
  if (!status.available) return offers;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn-secondary optional-ad-button";
  button.dataset.adPlacement = placementId;
  button.textContent = status.testOnly ? "ทดสอบโฆษณา · ไม่มีรางวัล" : "ดูโฆษณาสนับสนุนเกม";
  button.title = status.rewardPreview || "ดูได้ตามสมัครใจ";
  button.onclick = async () => {
    if (button.disabled || fighting()) return;
    const currentService = getService();
    if (!currentService) { showToast('โฆษณายังไม่เปิด เล่นต่อได้ตามปกติ'); return; }
    const current = currentService.getStatus(placementId);
    if (!current.available) { showToast(current.message); return; }
    const promptSession = online.session;
    const optedIn = await confirmGameAction({ title: current.testOnly ? "ทดสอบตำแหน่งโฆษณา?" : "ดูโฆษณาสนับสนุนเกม?",
      description: current.testOnly ? "เป็นการทดสอบเท่านั้น ไม่ได้รับเงิน เพชร หรือไอเทม รางวัลปกติที่รับไว้แล้วจะไม่เปลี่ยนแปลง"
        : "รับชมด้วยความสมัครใจ ไม่มีรางวัลเศรษฐกิจ หากไม่มีโฆษณาคุณกลับมาเล่นต่อได้ทันที", confirmLabel: "เลือกดูโฆษณา" });
    if (!optedIn || fighting() || online.session !== promptSession) return;
    button.disabled = true;
    clientAnalytics.record("ad_opt_in");
    const waiting = waitingOverlay();
    try {
      const session = promptSession;
      if (!current.testOnly) await refreshAdConfiguration();
      if (online.session !== session || fighting()) return;
      const freshService = getService();
      if (!freshService?.getStatus(placementId).available) { showToast('โฆษณายังไม่พร้อม เล่นต่อได้ตามปกติ'); return; }
      // H5 replaces an optional banner, but never another active H5 placement.
      releaseBannerAdSurface();
      if (current.testOnly && current.type === "reward") await testClaim(placementId);
      if (online.session !== session || fighting()) return;
      const result = await freshService.show(placementId, { optIn: true });
      if (result.status === "viewed") {
        clientAnalytics.record("ad_completed");
        showToast(current.testOnly ? "ทดสอบสำเร็จ · ไม่มีรางวัลเข้าบัญชี" : "ขอบคุณที่สนับสนุนเกม");
      } else if (result.status === "no-fill" || result.status === "unavailable") {
        clientAnalytics.record("ad_no_fill"); showToast("ไม่มีโฆษณาพร้อมแสดง เล่นต่อได้ทันที");
      } else if (result.status === "error") {
        clientAnalytics.record("ad_error"); showToast("โฆษณาไม่พร้อม เล่นต่อได้ทันที");
      }
    } catch (error) {
      clientAnalytics.record("ad_error");
      showToast(error.message || "โฆษณาไม่พร้อม เล่นต่อได้ทันที");
    } finally {
      waiting.remove();
      button.disabled = false;
    }
  };
  container.append(button);
  clientAnalytics.record("ad_opportunity");
  return button;
}
