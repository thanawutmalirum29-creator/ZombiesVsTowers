import { createAdvertisementService, createMockAdProvider, createGoogleH5Provider } from "./advertisements.js";
import { online, isOnlineMode } from "./onlineTransport.js";
import { clientAnalytics } from "./clientAnalytics.js";
import { state } from "../core/state.js";
import { confirmGameAction } from "../ui/dialogs.js";
import { showToast } from "../ui/toast.js";
import { isAdvertisementMuted, setAdvertisementMuted } from "../systems/soundSystem.js";
import { mountRewardedOfferEntry } from "../ui/rewardedOffersUI.js";

let service, configuration;
const fighting = () => Boolean(!state.planning || state.waveStarting || state.waveCompleting || state.settlementError);

function getService() {
  const ads = online.config?.ads;
  if (!isOnlineMode() || !ads || ads.mode === "OFF") return null;
  const config = { ...ads, environment: online.config.environment };
  if (config.mode === "TEST" && !["development", "staging"].includes(config.environment)) return null;
  const key = JSON.stringify(config);
  if (service && key === configuration) return service;
  let provider;
  try {
    if (config.provider === "mock" && config.mode === "TEST") provider = createMockAdProvider({ environment: config.environment });
    else if (config.provider === "google-h5") provider = createGoogleH5Provider(config);
    else return null;
  } catch { return null; }
  service = createAdvertisementService({ config, provider, hooks: {
    isInBattle: fighting,
    capture: () => ({ field: state, modalOpen: state.modalOpen, muted: isAdvertisementMuted() }),
    pause: () => { state.modalOpen = true; setAdvertisementMuted(true); clientAnalytics.record("ad_impression"); },
    restore: snapshot => {
      if (state === snapshot.field) { state.modalOpen = snapshot.modalOpen; state.lastTime = performance.now(); }
      setAdvertisementMuted(snapshot.muted);
    },
  } });
  configuration = key;
  return service;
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
  const offers = isOnlineMode() ? mountRewardedOfferEntry(container, placementId, {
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
    const current = ads.getStatus(placementId);
    if (!current.available) { showToast(current.message); return; }
    const optedIn = await confirmGameAction({ title: current.testOnly ? "ทดสอบตำแหน่งโฆษณา?" : "ดูโฆษณาสนับสนุนเกม?",
      description: current.testOnly ? "เป็นการทดสอบเท่านั้น ไม่ได้รับเงิน เพชร หรือไอเทม รางวัลปกติที่รับไว้แล้วจะไม่เปลี่ยนแปลง"
        : "รับชมด้วยความสมัครใจ ไม่มีรางวัลเศรษฐกิจ หากไม่มีโฆษณาคุณกลับมาเล่นต่อได้ทันที", confirmLabel: "เลือกดูโฆษณา" });
    if (!optedIn || fighting()) return;
    button.disabled = true;
    clientAnalytics.record("ad_opt_in");
    const waiting = waitingOverlay();
    try {
      if (current.testOnly && current.type === "reward") await testClaim(placementId);
      const result = await ads.show(placementId, { optIn: true });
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
