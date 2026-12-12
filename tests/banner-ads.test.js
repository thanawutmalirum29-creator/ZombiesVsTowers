import assert from "node:assert/strict";
import { test } from "node:test";
import { BANNER_PLACEMENTS } from "../scr/shared/adControlPolicy.js";
import { displayConfiguration, bannerEligibility, createBannerAdController, createMockBannerProvider } from "../scr/services/bannerAds.js";

const ids = Object.keys(BANNER_PLACEMENTS);
const testConfig = () => ({ mode: "TEST", enabled: true, environment: "staging", provider: "mock",
  placements: Object.fromEntries(ids.map(id => [id, true])), minimumIntervalSeconds: 0 });
const liveConfig = () => ({ ...testConfig(), mode: "LIVE", environment: "production", provider: "google-display",
  approved: true, privacyReady: true, publisherId: "ca-pub-1234567890123456",
  adUnits: Object.fromEntries(ids.map(id => [id, "1234567890"])), approvedOrigins: ["https://game.example"], minimumIntervalSeconds: 600 });
const context = () => ({ environment: "staging", origin: "https://game.example", accountKey: "synthetic-player",
  authenticated: true, consent: { allowed: true } });

function fixture({ config = testConfig(), player = context(), mount, safe = true, refresh } = {}) {
  const counts = { provider: 0, slots: 0, removed: 0, destroy: 0, release: 0, refresh: 0 };
  let now = 1000000;
  const controller = createBannerAdController({ getConfig: () => config, getContext: () => player,
    providers: Object.fromEntries(["mock", "google-display"].map(name => [name, { name, async mount(args) {
      counts.provider++; return mount ? mount(args) : { status: "filled", destroy() { counts.destroy++; } };
    } }])),
    createSlot() { counts.slots++; return { slot: { dataset: {}, remove() { counts.removed++; } } }; },
    layoutSafe: () => safe, acquireSurface() { let active = true; return {
      isActive: () => active, release() { if (active) counts.release++; active = false; },
    }; },
    async refreshConfig() { counts.refresh++; if (refresh) await refresh(config); },
    clock: () => now,
  });
  return { controller, config, player, counts, advance: value => { now += value; }, host: () => ({ isConnected: true }) };
}

test("nested Display settings cannot override master, emergency, format or deployment mode gates", () => {
  const ads = { mode: "TEST", masterEnabled: true, emergencyDisabled: false, effectiveFormats: { banner: true }, display: testConfig() };
  assert.equal(displayConfiguration(ads), ads.display);
  for (const patch of [{ mode: "OFF" }, { mode: "LIVE" }, { masterEnabled: false }, { emergencyDisabled: true },
    { effectiveFormats: { banner: false } }, { display: { ...ads.display, mode: "LIVE" } }])
    assert.deepEqual(displayConfiguration({ ...ads, ...patch }), { mode: "OFF" });
  assert.deepEqual(displayConfiguration(), { mode: "OFF" });
  for (const malformed of [null, [], "LIVE", false]) assert.deepEqual(displayConfiguration(malformed), { mode: "OFF" });
});

test("all seven banner placements are independently OFF unless explicitly enabled", async () => {
  assert.equal(ids.length, 7);
  for (const id of ids) {
    const off = fixture({ config: { ...testConfig(), mode: "OFF" } });
    assert.equal((await off.controller.show(off.host(), id)).reason, "off");
    assert.deepEqual(off.counts, { provider: 0, slots: 0, removed: 0, destroy: 0, release: 0, refresh: 0 });
    const config = testConfig();
    config.placements = Object.fromEntries(ids.map(candidate => [candidate, candidate === id]));
    for (const other of ids) assert.equal(bannerEligibility(config, other, context()).allowed, other === id);
  }
  for (const unknown of ["__proto__", "constructor", "banner_fake"]) assert.equal(bannerEligibility(testConfig(), unknown, context()).reason, "unknown_placement");
});

test("mock configuration cannot run in production, and a mismatched environment fails closed", () => {
  const config = { ...testConfig(), environment: "production" };
  assert.equal(bannerEligibility(config, ids[0], { ...context(), environment: "production" }).reason, "test_forbidden");
  assert.equal(bannerEligibility(config, ids[0], context()).reason, "environment_mismatch");
  assert.throws(() => createMockBannerProvider({ environment: "production" }), /development or staging/);
});

test("LIVE requires real-shaped IDs, explicit approval, exact origin and current consent", () => {
  const config = liveConfig(), player = { ...context(), environment: "production" };
  assert.equal(bannerEligibility(config, ids[0], player).allowed, true);
  for (const patch of [{ approved: false }, { privacyReady: false }, { provider: "google-h5" },
    { publisherId: "pub-1234567890123456" }, { adUnits: {} }, { approvedOrigins: ["*"] },
    { approvedOrigins: ["https://game.example.attacker.invalid"] }]) {
    assert.equal(bannerEligibility({ ...config, ...patch }, ids[0], player).allowed, false);
  }
  assert.equal(bannerEligibility(config, ids[0], { ...player, consent: { allowed: false } }).reason, "consent_required");
});

test("combat, settlement, transition, hidden document and missing account suppress all providers", async () => {
  for (const patch of [{ battleActive: true }, { settling: true }, { transitioning: true }, { hidden: true },
    { accountKey: null }, { authenticated: false }, { knownNative: true }, { offline: true }]) {
    const f = fixture({ player: { ...context(), ...patch } });
    assert.equal((await f.controller.show(f.host(), ids[0])).status, "suppressed");
    assert.equal(f.counts.provider, 0);
  }
});

test("one provider surface is retained; repeat renders do not refresh and navigation removes it", async () => {
  const f = fixture(), first = f.host();
  assert.equal((await f.controller.show(first, ids[0])).status, "filled");
  assert.equal((await f.controller.show(first, ids[0])).reason, "same_screen");
  assert.equal(f.counts.provider, 1);
  assert.equal((await f.controller.show(f.host(), ids[1])).status, "filled");
  assert.equal(f.counts.removed, 1);
  assert.equal(f.counts.release, 1);
  assert.equal(f.counts.destroy, 1);
  f.controller.clear();
  assert.equal(f.controller.getState(), null);
  assert.equal(f.counts.release, 2);
});

test("unsafe geometry, no-fill and provider errors collapse the slot and release ownership", async () => {
  for (const options of [{ safe: false }, { mount: async () => ({ status: "no-fill" }) },
    { mount: async () => { throw Error("Provider offline"); } }]) {
    const f = fixture(options);
    const result = await f.controller.show(f.host(), ids[0]);
    assert.notEqual(result.status, "filled");
    assert.equal(f.counts.slots, 1);
    assert.equal(f.counts.removed, 1);
    assert.equal(f.counts.release, 1);
    assert.equal(f.controller.getState(), null);
  }
});

test("removed screens, account switches and same-account session replacement cannot receive late callbacks", async () => {
  for (const change of ["screen", "account", "session"]) {
    let finish, destroyed = 0;
    const f = fixture({ mount: () => new Promise(resolve => { finish = resolve; }) });
    const pending = f.controller.show(f.host(), ids[0]);
    if (change === "account") { f.player.accountKey = "another-synthetic-player"; f.controller.revalidate(); }
    else if (change === "session") { f.player.sessionIdentity = {}; f.controller.revalidate(); }
    else f.controller.clear();
    finish({ status: "filled", destroy() { destroyed++; } });
    assert.equal((await pending).reason, "stale_callback");
    assert.equal(destroyed, 1);
    assert.equal(f.controller.getState(), null);
    assert.equal(f.counts.release, 1);
  }
});

test("privacy revocation during load destroys the result and cannot credit a reward", async () => {
  let finish;
  const f = fixture({ config: liveConfig(), player: { ...context(), environment: "production" },
    mount: () => new Promise(resolve => { finish = resolve; }) });
  const pending = f.controller.show(f.host(), ids[0]);
  await Promise.resolve(); await Promise.resolve();
  f.player.consent = { allowed: false };
  finish({ status: "filled", rewardGranted: true });
  assert.equal((await pending).status, "suppressed");
  assert.equal(f.controller.getState(), null);
});

test("LIVE rechecks server kill switches before SDK requests, but OFF and TEST do not fetch policy", async () => {
  const f = fixture({ config: liveConfig(), player: { ...context(), environment: "production" },
    refresh(config) { config.enabled = false; } });
  assert.equal((await f.controller.show(f.host(), ids[0])).reason, "disabled");
  assert.equal(f.counts.refresh, 1);
  assert.equal(f.counts.provider, 0);
  const mock = fixture(); await mock.controller.show(mock.host(), ids[0]);
  assert.equal(mock.counts.refresh, 0);
});

test("LIVE banner attempts including no-fill share at least a ten-minute cooldown across screens", async () => {
  const f = fixture({ config: { ...liveConfig(), minimumIntervalSeconds: 0 },
    player: { ...context(), environment: "production" }, mount: async () => ({ status: "no-fill" }) });
  await f.controller.show(f.host(), ids[0]);
  f.advance(599999);
  assert.equal((await f.controller.show(f.host(), ids[1])).reason, "cooldown");
  assert.equal(f.counts.provider, 1);
  assert.equal(f.counts.refresh, 1);
  f.advance(1);
  assert.equal((await f.controller.show(f.host(), ids[1])).status, "no-fill");
  assert.equal(f.counts.provider, 2);
  assert.equal(f.counts.refresh, 2);
});
