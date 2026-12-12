import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AD_PLACEMENTS, createAdvertisementService, createMockAdProvider, createGoogleH5Provider,
} from "../scr/services/advertisements.js";
import { advertisementConfig, rejectAdCallback } from "../server/advertisements.js";
import { publicRewardedOffers, rewardOffer } from "../scr/shared/rewardedOfferCatalog.js";

const testConfig = { environment: "staging", mode: "TEST", provider: "mock" };

test("LIVE ad attempts have a ten-minute minimum cooldown including no-fill without more provider requests", async () => {
  let clock = 0, calls = 0;
  const ads = createAdvertisementService({ clock: () => clock,
    config: { environment: "production", mode: "LIVE", provider: "google-h5", approved: true,
      publisherId: "ca-pub-1234567890123456", minimumIntervalSeconds: 1, placements: { return_to_base: true } },
    provider: { name: "google-h5", environment: "production", mode: "LIVE", async show() { calls++; return { status: "no-fill" }; } } });
  assert.equal((await ads.show("return_to_base", { optIn: true })).status, "no-fill");
  assert.equal((await ads.show("return_to_base", { optIn: true })).reason, "cooldown");
  clock = 599999;
  assert.equal(ads.getStatus("return_to_base").available, false);
  clock = 600000;
  assert.equal(ads.getStatus("return_to_base").available, true);
  assert.equal(calls, 1);
});

test("ads default OFF and all four placements are known; interstitial is opt-in disabled", async () => {
  let calls = 0;
  const ads = createAdvertisementService({ provider: { show() { calls++; } } });
  assert.equal(Object.keys(AD_PLACEMENTS).length, 4);
  for (const id of Object.keys(AD_PLACEMENTS)) {
    assert.equal(ads.getStatus(id).reason, "off");
    assert.equal((await ads.show(id, { optIn: true })).rewardGranted, false);
  }
  assert.equal(calls, 0);
  const testAds = createAdvertisementService({ config: testConfig, provider: createMockAdProvider({ environment: "staging" }) });
  assert.equal(testAds.getStatus("return_to_base").reason, "disabled");
  assert.equal(testAds.getStatus("__proto__").reason, "unknown_placement");
});

test("TEST and mock providers cannot be enabled for production accounts", async () => {
  assert.throws(() => createMockAdProvider({ environment: "production" }));
  assert.throws(() => createGoogleH5Provider({ mode: "TEST", publisherId: "ca-pub-0000000000000000" }));
  const ads = createAdvertisementService({
    config: { mode: "TEST", environment: "production" },
    provider: createMockAdProvider({ environment: "staging" }),
  });
  assert.equal((await ads.show("shop_free_reward", { optIn: true })).reason, "test_forbidden");
});

test("no ad is shown without voluntary opt-in or during combat", async () => {
  let calls = 0;
  const ads = createAdvertisementService({
    config: testConfig,
    provider: { name: "mock", mode: "TEST", environment: "staging", async show() { calls++; } },
  });
  assert.equal((await ads.show("daily_reward_bonus")).reason, "consent_required");
  assert.equal((await ads.show("wave_reward_bonus", { optIn: true, inBattle: true })).reason, "in_battle");
  assert.equal(calls, 0);
});

test("pause and exact prior sound/game state are restored after success, dismissal and provider exception", async () => {
  for (const outcome of ["viewed", "dismissed", "error"]) {
    const state = { paused: true, muted: false, volume: 0.35 };
    const previous = { ...state };
    let restores = 0;
    const ads = createAdvertisementService({
      config: testConfig, provider: createMockAdProvider({ environment: "staging", outcomes: [outcome] }),
      hooks: {
        capture: () => ({ ...state }),
        pause() { state.paused = true; state.muted = true; state.volume = 0; },
        restore(snapshot) { restores++; Object.assign(state, snapshot); },
      },
    });
    const result = await ads.show("daily_reward_bonus", { optIn: true });
    assert.equal(result.status, outcome);
    assert.equal(result.rewardGranted, false);
    assert.equal(result.providerVerified, false);
    assert.equal(result.evidence, "client-untrusted");
    assert.deepEqual(state, previous);
    assert.equal(restores, 1);
    assert.equal(ads.getStatus("daily_reward_bonus").busy, false);
  }
});

test("no fill returns immediately without pausing, muting, or granting rewards", async () => {
  let paused = 0;
  const ads = createAdvertisementService({
    config: testConfig, provider: createMockAdProvider({ environment: "staging", outcomes: ["no-fill"] }),
    hooks: { pause() { paused++; } },
  });
  assert.equal((await ads.show("shop_free_reward", { optIn: true })).status, "no-fill");
  assert.equal(paused, 0);
});

test("forged browser callback fields can never credit money or mark a provider verified", async () => {
  const ads = createAdvertisementService({
    config: testConfig,
    provider: {
      name: "mock", mode: "TEST", environment: "staging",
      async show() { return { status: "viewed", rewardGranted: true, providerVerified: true, money: 999999 }; },
    },
  });
  const result = await ads.show("shop_free_reward", { optIn: true });
  assert.equal(result.rewardGranted, false);
  assert.equal(result.providerVerified, false);
  assert.equal(Object.hasOwn(result, "money"), false);
});

test("LIVE H5 rewarded economy stays closed even with provider approval", async () => {
  const config = {
    environment: "production", mode: "LIVE", provider: "google-h5", approved: true,
    publisherId: "ca-pub-1234567890123456", placements: { return_to_base: true },
  };
  const ads = createAdvertisementService({
    config, provider: { name: "google-h5", mode: "LIVE", environment: "production", show() { throw Error("must not show reward"); } },
  });
  for (const id of ["daily_reward_bonus", "wave_reward_bonus", "shop_free_reward"]) {
    assert.equal(ads.getStatus(id).reason, "verification_unavailable");
    assert.equal((await ads.show(id, { optIn: true })).rewardGranted, false);
  }
  assert.equal(ads.getStatus("return_to_base").available, true);
});

test("concurrent requests are blocked and a late provider callback cannot re-pause the game", async () => {
  let release, lateStart, pauses = 0, restores = 0;
  const ads = createAdvertisementService({
    config: testConfig,
    provider: {
      name: "mock", environment: "staging", mode: "TEST",
      show({ onStart }) { lateStart = onStart; onStart(); return new Promise(resolve => { release = resolve; }); },
    },
    hooks: { pause() { pauses++; }, restore() { restores++; } },
  });
  const first = ads.show("shop_free_reward", { optIn: true });
  assert.equal((await ads.show("shop_free_reward", { optIn: true })).reason, "busy");
  assert.throws(() => ads.updateConfig(testConfig));
  release({ status: "viewed" });
  await first;
  assert.throws(lateStart);
  assert.equal(pauses, 1);
  assert.equal(restores, 1);
});

test("official test adapter injects only test mode and handles no-fill without real ad requests", async () => {
  let inserted;
  const requests = [];
  const fakeWindow = { adsbygoogle: { push(request) { requests.push(request); request.adBreakDone({ breakStatus: "noAdPreloaded" }); } } };
  const fakeDocument = {
    querySelector: () => null,
    createElement: () => ({ dataset: {}, remove() {} }),
    head: { appendChild(script) { inserted = script; queueMicrotask(() => script.onload()); } },
  };
  const provider = createGoogleH5Provider({
    environment: "staging", mode: "TEST", publisherId: "ca-pub-1234567890123456",
    document: fakeDocument, window: fakeWindow,
  });
  assert.equal(inserted, undefined); // Construction itself never requests a script.
  const ads = createAdvertisementService({ config: { ...testConfig, provider: "google-h5" }, provider });
  assert.equal((await ads.show("shop_free_reward", { optIn: true })).status, "no-fill");
  assert.equal(inserted.dataset.adbreakTest, "on");
  assert.equal(requests[0].name, "shop_free_reward");
  assert.equal(requests.length, 1);
});

test("provider environments must match and server remaining-view hint hides exhausted placements", () => {
  const mismatch = createAdvertisementService({ config: testConfig, provider: createMockAdProvider({ environment: "development" }) });
  assert.equal(mismatch.getStatus("shop_free_reward").reason, "provider_mismatch");
  const exhausted = createAdvertisementService({ config: { ...testConfig, remainingViews: 0 }, provider: createMockAdProvider({ environment: "staging" }) });
  assert.equal(exhausted.getStatus("shop_free_reward").reason, "server_limit");
});

test("server approval alone cannot turn a planned speed or combat reward into an active benefit", () => {
  const config = advertisementConfig({ environment: "production", adsMode: "LIVE", adsProvider: "google-h5",
    publisherId: "ca-pub-7010717484217313", adsApproved: true, adsPrivacyReady: true },
    { adsMode: "LIVE", placements: { wave_reward_bonus: true, shop_free_reward: true, return_to_base: true } });
  assert.equal(config.rewardedOffers.available, false);
  assert.equal(config.rewardedOffers.battleIntegrationReady, true);
  assert.equal(config.rewardVerificationAvailable, false);
  assert.equal(config.placements.wave_reward_bonus, false);
  assert.equal(config.placements.return_to_base, true);
  assert.throws(rejectAdCallback, { code: "UNVERIFIED_AD_CALLBACK" });
  assert.deepEqual(config.rewardedOffers.offers.map(offer => offer.id), ["speed_x3_5m", "attack_10_1wave", "shield_10_1wave"]);
  assert.ok(config.rewardedOffers.offers.every(offer => offer.rankEligible === false &&
    !offer.allowedModes.includes("challenge") && !offer.allowedModes.includes("campaign")));
});

test("reading or changing a public offer copy cannot issue an entitlement or change the server catalog", () => {
  const preview = publicRewardedOffers();
  preview.available = true;
  preview.offers[0].allowedModes.push("challenge");
  preview.offers[0].multiplier = 999;
  const current = publicRewardedOffers();
  assert.equal(current.available, false);
  assert.deepEqual(current.offers[0].allowedModes, ["practice"]);
  assert.equal(current.offers[0].multiplier, 3);
  assert.equal(current.offers[0].activePlaySeconds, 300);
  assert.equal(rewardOffer("__proto__"), null);
  assert.equal(current.maximumActiveBoosts, 1);
  assert.equal(current.stackingAllowed, false);
});
