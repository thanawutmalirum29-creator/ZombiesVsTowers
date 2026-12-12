// Reviewed offer definitions, shared by the server and the signed game UI.
// This catalog describes the intended benefit; it is not an entitlement or
// evidence that anybody watched an advertisement. No current H5 callback can
// activate these offers against an online account.
export const REWARDED_OFFERS = Object.freeze([
  Object.freeze({ id: "speed_x3_5m", title: "ความเร็ว ×3", icon: "timer",
    description: "เร่งความเร็วการเล่นเป็น ×3 รวม 5 นาทีที่อยู่ในการต่อสู้",
    detail: "หยุดนับเวลาขณะอยู่ฐาน โหลดเกม หรือพักเกม ใช้ได้เฉพาะโหมดฟาร์มที่ไม่ส่งอันดับ",
    effect: "battle_speed", multiplier: 3, activePlaySeconds: 300, waves: 0,
    allowedModes: Object.freeze(["practice"]), rankEligible: false }),
  Object.freeze({ id: "attack_10_1wave", title: "กำลังยิง +10%", icon: "turret",
    description: "เพิ่มพลังโจมตีป้อม 10% สำหรับการต่อสู้ 1 เวฟ",
    detail: "เลือกใช้ก่อนเริ่มเวฟ ใช้ได้เฉพาะโหมดฟาร์มที่ไม่ส่งอันดับ",
    effect: "tower_damage", multiplier: 1.1, activePlaySeconds: 0, waves: 1,
    allowedModes: Object.freeze(["practice"]), rankEligible: false }),
  Object.freeze({ id: "shield_10_1wave", title: "เกราะเสริม +10%", icon: "shield",
    description: "เพิ่มพลังชีวิตป้อมเริ่มต้น 10% สำหรับการต่อสู้ 1 เวฟ",
    detail: "เลือกใช้ก่อนเริ่มเวฟ ใช้ได้เฉพาะโหมดฟาร์มที่ไม่ส่งอันดับ",
    effect: "tower_health", multiplier: 1.1, activePlaySeconds: 0, waves: 1,
    allowedModes: Object.freeze(["practice"]), rankEligible: false }),
]);

export const REWARDED_OFFER_POLICY = Object.freeze({
  schemaVersion: 1,
  maximumViewsPerDay: 3,
  minimumIntervalSeconds: 600,
  maximumActiveBoosts: 1,
  redemptionWindowSeconds: 86400,
  stackingAllowed: false,
  ordinaryRewardsRequireAd: false,
  rewardTransferable: false,
  cashValue: false,
  providerVerificationRequired: true,
  battleIntegrationReady: true,
});

export function rewardOffer(id) {
  return REWARDED_OFFERS.find(offer => offer.id === id) || null;
}

export function publicRewardedOffers() {
  return {
    ...REWARDED_OFFER_POLICY,
    available: false,
    reason: "server_verified_provider_required",
    verificationAdapter: null,
    requiresH5GamesAdsApproval: true,
    offers: REWARDED_OFFERS.map(offer => ({ ...offer, allowedModes: [...offer.allowedModes] })),
  };
}
