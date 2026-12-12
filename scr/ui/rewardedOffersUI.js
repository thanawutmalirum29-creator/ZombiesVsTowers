import { openMenuDialog } from "./dialogs.js";
import { REWARDED_OFFERS, REWARDED_OFFER_POLICY, rewardOffer } from "../shared/rewardedOfferCatalog.js";
import { icon } from "./gameIcons.js";

function styles() {
  if (document.getElementById("rewardedOfferStyles")) return;
  const link = document.createElement("link");
  link.id = "rewardedOfferStyles"; link.rel = "stylesheet";
  link.href = new URL("../../assets/rewarded-offers.css", import.meta.url).href;
  document.head.append(link);
}

export function openRewardedOffers({ placementId = "return_to_base", loadBoost } = {}) {
  styles();
  const dialog = openMenuDialog("rewardedOffers", "รางวัลสมัครใจ", "rewarded-offers-panel");
  if (!dialog) return null;
  dialog.body.dataset.rewardPlacement = placementId;
  const intro = document.createElement("p");
  intro.className = "rewarded-intro";
  intro.textContent = "เลือกดูโฆษณาเพื่อรับสิทธิ์เสริมได้ในอนาคต เล่นเกมและรับรางวัลปกติได้โดยไม่ต้องดูโฆษณา";
  const readiness = document.createElement("p");
  readiness.className = "rewarded-readiness"; readiness.setAttribute("role", "status");
  readiness.textContent = "ยังไม่เปิดให้รับรางวัล · กำลังเตรียมโฆษณาและระบบยืนยันรางวัล";
  const owned = document.createElement("p"); owned.className = "rewarded-owned"; owned.hidden = true;
  if (typeof loadBoost === "function") {
    void Promise.resolve().then(loadBoost).then(data => {
      if (!dialog.body.isConnected || !data?.grant) return;
      const grant = data.grant, offer = rewardOffer(grant.offerId);
      if (!offer || !["ready", "reserved"].includes(grant.status) || grant.unitsPerSecond !== 360 ||
        !Number.isSafeInteger(grant.remainingUnits) || grant.remainingUnits < 0 || grant.remainingUnits > 108000 ||
        !Number.isSafeInteger(grant.remainingWaves) || grant.remainingWaves < 0 || grant.remainingWaves > 1) return;
      const duration = offer.activePlaySeconds ? `เหลือ ${Math.ceil(grant.remainingUnits / 360)} วินาทีในการต่อสู้`
        : `เหลือ ${grant.remainingWaves} เวฟ`;
      owned.textContent = `สิทธิ์ที่มี: ${offer.title} · ${duration} · ${grant.status === "reserved" ? "ใช้กับรอบฟาร์มที่กำลังเล่น" : "ใช้กับรอบฟาร์มถัดไปโดยอัตโนมัติ"}`;
      owned.hidden = false;
    }).catch(() => { /* An optional benefit read never blocks playing or closes the gate. */ });
  }
  const grid = document.createElement("div");
  grid.className = "rewarded-offer-grid"; grid.setAttribute("role", "radiogroup");
  grid.setAttribute("aria-label", "แผนรางวัลโฆษณา");
  const detail = document.createElement("p"); detail.className = "rewarded-detail";
  detail.id = "rewardedOfferDetail"; detail.setAttribute("aria-live", "polite");
  for (const [index, offer] of REWARDED_OFFERS.entries()) {
    const label = document.createElement("label"); label.className = "rewarded-offer-card";
    const input = document.createElement("input"); input.type = "radio"; input.name = "rewardedOffer";
    input.value = offer.id; input.checked = index === 0; input.setAttribute("aria-describedby", detail.id);
    const symbol = document.createElement("span"); symbol.className = "rewarded-offer-icon";
    symbol.setAttribute("aria-hidden", "true"); symbol.innerHTML = icon(offer.icon);
    const title = document.createElement("strong"); title.textContent = offer.title;
    const description = document.createElement("span"); description.textContent = offer.description;
    const state = document.createElement("small"); state.textContent = "เตรียมไว้ · ยังไม่เปิดใช้";
    input.onchange = () => { if (input.checked) detail.textContent = offer.detail; };
    if (input.checked) detail.textContent = offer.detail;
    label.append(input, symbol, title, description, state); grid.append(label);
  }
  const policy = document.createElement("ul"); policy.className = "rewarded-policy";
  for (const text of [
    `เมื่อเปิดบริการ: ไม่เกิน ${REWARDED_OFFER_POLICY.maximumViewsPerDay} ครั้งต่อวัน เว้นอย่างน้อย ${REWARDED_OFFER_POLICY.minimumIntervalSeconds / 60} นาที`,
    "ใช้บัฟได้ครั้งละ 1 อย่าง ไม่ทบระยะเวลา และไม่ใช้กับชาเลนจ์จัดอันดับ",
    "สิทธิ์ที่ยังใช้ไม่หมดเก็บไว้ได้ 24 ชั่วโมง และใช้กับรอบฟาร์มถัดไปโดยอัตโนมัติ",
    "จะแสดงสิทธิ์และระยะเวลาก่อนให้เลือกดูเสมอ การปิดหรือข้ามโฆษณาไม่หักรางวัลปกติ",
    "หากไม่มีโฆษณาหรือการยืนยันไม่สำเร็จ ให้กลับไปเล่นต่อได้ทันที",
  ]) {
    const item = document.createElement("li"); item.textContent = text; policy.append(item);
  }
  const closed = document.createElement("button"); closed.type = "button";
  closed.className = "primary-action rewarded-watch"; closed.disabled = true;
  closed.textContent = "รางวัลโฆษณายังไม่เปิด";
  const resume = document.createElement("button"); resume.type = "button";
  resume.className = "btn-secondary rewarded-resume"; resume.textContent = "เล่นต่อ"; resume.onclick = dialog.close;
  dialog.body.append(intro, readiness, owned, grid, detail, policy, closed, resume);
  return dialog;
}

export function mountRewardedOfferEntry(container, placementId, { canOpen = () => true, loadBoost } = {}) {
  if (!container) return null;
  const previous = container.querySelector(`[data-rewarded-offers="${placementId}"]`);
  if (previous) return previous;
  const button = document.createElement("button"); button.type = "button";
  button.className = "btn-secondary optional-ad-button rewarded-offer-entry";
  button.dataset.rewardedOffers = placementId;
  button.textContent = placementId === "wave_reward_bonus" ? "สิทธิ์เสริมสมัครใจ · ดูรายละเอียด" : "รางวัลสมัครใจ · เร็ว ๆ นี้";
  button.onclick = () => { if (canOpen()) openRewardedOffers({ placementId, loadBoost }); };
  container.append(button);
  return button;
}
