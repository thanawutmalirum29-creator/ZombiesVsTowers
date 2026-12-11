import { test } from "node:test";
import assert from "node:assert/strict";
import { createClientAnalytics } from "../scr/services/clientAnalytics.js";

test("client analytics batches only bounded untrusted counters at most once per minute", async () => {
  let now = 0;
  const sent = [];
  const analytics = createClientAnalytics({ now: () => now, send: async body => sent.push(body) });
  analytics.setVisible(true);
  analytics.record("base_opened");
  for (let i = 0; i < 100; i++) analytics.record("wave_preview");
  assert.equal(analytics.record("money", 999999), false);
  now = 60000;
  await analytics.flush();
  assert.deepEqual(sent[0].events, [{ name: "base_opened", count: 1 }, { name: "wave_preview", count: 20 }, { name: "session_seconds", count: 60 }]);
  analytics.record("ad_opportunity");
  now = 61000;
  assert.equal(await analytics.flush({ keepalive: true }), false);
  assert.equal(sent.length, 1);
  now = 120000;
  assert.equal(await analytics.flush(), true);
  assert.equal(sent.length, 2);
  assert.ok(sent.every(batch => batch.events.length <= 20));
});

test("hidden time does not count as play time and fractional seconds accumulate", async () => {
  let now = 0;
  const sent = [];
  const analytics = createClientAnalytics({ now: () => now, send: async body => sent.push(body) });
  analytics.setVisible(true);
  now = 1500;
  analytics.setVisible(false);
  now = 3600000;
  analytics.setVisible(true);
  now += 500;
  analytics.setVisible(false);
  await analytics.flush();
  assert.deepEqual(sent[0].events, [{ name: "session_seconds", count: 2 }]);
});

test("lost analytics batches do not replay or block later economy operations", async () => {
  let now = 0, calls = 0;
  const analytics = createClientAnalytics({ now: () => now, send: async () => { calls++; throw Error("network lost"); } });
  analytics.record("tutorial_started");
  assert.equal(await analytics.flush(), false);
  assert.deepEqual(analytics.snapshot(), []);
  analytics.record("tutorial_completed");
  assert.equal(await analytics.flush(), false);
  assert.equal(calls, 1);
  now = 60000;
  await analytics.flush();
  assert.equal(calls, 2);
});

test("disabled analytics never records or sends and rejects invalid count inputs", async () => {
  let enabled = false, calls = 0;
  const analytics = createClientAnalytics({ enabled: () => enabled, send: async () => calls++ });
  assert.equal(analytics.record("base_opened"), false);
  await analytics.flush();
  assert.equal(calls, 0);
  enabled = true;
  for (const count of [0, -1, .5, Infinity, NaN]) assert.equal(analytics.record("base_opened", count), false);
  assert.deepEqual(analytics.snapshot(), []);
});
