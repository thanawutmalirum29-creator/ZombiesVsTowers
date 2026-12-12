import { test, expect } from "@playwright/test";

test("planned opt-in offers show durations and a closed gate without requesting ads or crediting an account", async ({ page }) => {
  const adRequests = [], accountWrites = [];
  page.on("request", request => {
    if (/googlesyndication|doubleclick|googleadservices/.test(request.url())) adRequests.push(request.url());
    if (/\/api\//.test(request.url()) && request.method() !== "GET") accountWrites.push(request.url());
  });
  await page.goto("/privacy.html");
  await page.evaluate(async () => {
    const { openRewardedOffers } = await import("/scr/ui/rewardedOffersUI.js");
    openRewardedOffers({ placementId: "wave_reward_bonus" });
  });
  const panel = page.locator("#rewardedOffers");
  await expect(panel.getByText("ความเร็ว ×3", { exact: true })).toBeVisible();
  await expect(panel.getByText("เร่งความเร็วการเล่นเป็น ×3 รวม 5 นาทีที่อยู่ในการต่อสู้", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "รางวัลโฆษณายังไม่เปิด", exact: true })).toBeDisabled();
  await expect(panel.getByRole("status")).toContainText("ยังไม่เปิดให้รับรางวัล");
  await panel.getByLabel("กำลังยิง +10%").check();
  await expect(panel.locator("#rewardedOfferDetail")).toContainText("ไม่ส่งอันดับ");
  await expect(panel.locator("input[value='attack_10_1wave']")).toBeChecked();
  const overflow = await panel.evaluate(element => element.scrollWidth > element.clientWidth + 1);
  expect(overflow).toBe(false);
  await panel.getByRole("button", { name: "เล่นต่อ", exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect(adRequests).toEqual([]);
  expect(accountWrites).toEqual([]);
});
