import { online, isOnlineMode } from "./onlineTransport.js";

const EVENTS = new Set(["tutorial_started", "tutorial_completed", "session_seconds", "base_opened", "wave_preview",
  "ad_opportunity", "ad_opt_in", "ad_no_fill", "ad_impression", "ad_completed", "ad_error"]);

// Best-effort, explicitly untrusted counters. These never grant resources,
// validate battles, or claim that a provider paid for an impression.
export function createClientAnalytics({ send, enabled = () => true, now = () => performance.now() } = {}) {
  const counts = new Map();
  let lastAttempt = -Infinity;
  let visibleSince = null;
  let remainderSeconds = 0;
  let sending = false;
  const cap = name => name === "session_seconds" ? 300 : 20;

  function record(name, count = 1) {
    if (!enabled() || !EVENTS.has(name) || !Number.isSafeInteger(count) || count <= 0) return false;
    counts.set(name, Math.min(cap(name), (counts.get(name) || 0) + Math.floor(count)));
    return true;
  }
  function accountVisibleTime() {
    if (visibleSince === null) return;
    const stamp = now();
    const elapsed = Math.max(0, (stamp - visibleSince) / 1000) + remainderSeconds;
    visibleSince = stamp;
    const seconds = Math.floor(elapsed);
    remainderSeconds = elapsed - seconds;
    if (seconds) record("session_seconds", seconds);
  }
  function setVisible(visible) {
    accountVisibleTime();
    visibleSince = visible ? now() : null;
  }
  async function flush({ keepalive = false } = {}) {
    if (!enabled() || sending || now() - lastAttempt < 60000) return false;
    accountVisibleTime();
    const events = [...counts].slice(0, 20).filter(([, count]) => count > 0).map(([name, count]) => ({ name, count }));
    if (!events.length) return false;
    lastAttempt = now();
    sending = true;
    counts.clear();
    // Do not replay an unknown telemetry outcome: it could double-count. A lost
    // batch is allowed and is separate from the durable economy journal.
    try { await send({ events }, { keepalive }); return true; }
    catch { return false; }
    finally { sending = false; }
  }
  return { record, setVisible, flush, snapshot: () => [...counts].map(([name, count]) => ({ name, count })) };
}

export const clientAnalytics = createClientAnalytics({
  enabled: () => isOnlineMode() && Boolean(online.session?.player?.id),
  send: (body, options) => online.request("/api/analytics", { body, ...options }),
});

let started = false;
export function startClientAnalytics() {
  if (started || !isOnlineMode() || !online.session?.player?.id) return;
  started = true;
  clientAnalytics.setVisible(!document.hidden);
  clientAnalytics.record("base_opened");
  const timer = setInterval(() => { if (!document.hidden) void clientAnalytics.flush(); }, 60000);
  document.addEventListener("visibilitychange", () => {
    clientAnalytics.setVisible(!document.hidden);
    if (document.hidden) void clientAnalytics.flush({ keepalive: true });
  });
  window.addEventListener("pagehide", () => {
    clientAnalytics.setVisible(false);
    clearInterval(timer);
    void clientAnalytics.flush({ keepalive: true });
  }, { once: true });
}
