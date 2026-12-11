import { APP_BUILD, APP_VERSION, TRUSTED_WEB_ORIGINS } from "./trust.js";
import { ContentError, contentBytes, verifyEnvelope } from "./core.js";
import { ContentStore } from "./store.js";
import { ContentUpdater } from "./updater.js";

const PLAY_MODE_KEY = "tvz_play_mode";
const startup = new AbortController();
const synchronizers = new Set();
const gate = document.getElementById("contentGate");
const title = document.getElementById("contentTitle");
const message = document.getElementById("contentMessage");
const detail = document.getElementById("contentDetail");
const progress = document.getElementById("contentProgress");
const packList = document.getElementById("contentPacks");
const download = document.getElementById("contentDownload");
const retry = document.getElementById("contentRetry");
const cleanup = document.getElementById("contentCleanup");
const persist = document.getElementById("contentPersist");
const legacy = document.getElementById("contentLegacy");
const store = new ContentStore();
let managed = false, runtimeStarted = false, startupComplete = false, blocked = false, busy = false, recovery = null, reloadRequired = false;
let activeRelease = null, candidate = null, previousId = null;

function showGate(heading, body) {
  title.textContent = heading; message.textContent = body; gate.hidden = false;
  document.getElementById("appShell").inert = true;
  gate.setAttribute("aria-busy", String(busy));
}
function hideGate() { gate.hidden = true; gate.removeAttribute("aria-busy"); }
function details(status, release = activeRelease) {
  detail.textContent = [
    `เว็บแอป ${APP_VERSION} / build ${APP_BUILD}`,
    status?.apiVersion && `API ${status.apiVersion}`,
    (release?.manifest.version || status?.contentVersion) && `เนื้อหา ${release?.manifest.version || status.contentVersion}`,
    status?.rulesetVersion && `กติกา ${status.rulesetVersion}`,
  ].filter(Boolean).join(" · ");
}
function progressText(event) {
  if (event.phase === "downloading") {
    progress.max = Math.max(1, event.plan.downloadBytes);
    progress.value = Math.min(event.receivedBytes, progress.max);
    message.textContent = `ดาวน์โหลดและตรวจ SHA-256 ${contentBytes(event.receivedBytes)} / ${contentBytes(event.plan.downloadBytes)} · ${event.completedFiles}/${event.plan.missing.length} ไฟล์`;
  } else if (event.phase === "verifying") message.textContent = "ตรวจสอบไฟล์ทุกชุดก่อนเปิดใช้เวอร์ชันนี้…";
  else if (event.phase === "complete") message.textContent = "ตรวจครบแล้ว กำลังเปิดเกมและเชื่อมต่อบัญชีกับเซิร์ฟเวอร์…";
}
const updater = new ContentUpdater({ store, onProgress: progressText, onStatus: status => details(status, candidate || activeRelease) });

function preference() { try { return localStorage.getItem(PLAY_MODE_KEY); } catch { return null; } }
function setPreference(value) {
  try { localStorage.setItem(PLAY_MODE_KEY, value); }
  catch { throw new ContentError("STORAGE_BLOCKED", "อนุญาตให้เว็บไซต์เก็บข้อมูลก่อนเลือกโหมดเกม"); }
}
function requestOnline() {
  setPreference("online");
  const url = new URL(location.href); url.hash = "alpha";
  // Preserve the short-lived auth result marker until accountUI consumes it.
  history.replaceState(null, "", url); location.reload();
}
function chooseLegacy() {
  setPreference("legacy");
  const url = new URL(location.href); url.hash = ""; url.searchParams.delete("auth");
  history.replaceState(null, "", url); location.reload();
}
function checkCapabilities() {
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  if ((!local && !TRUSTED_WEB_ORIGINS.includes(location.origin)) || !isSecureContext) {
    throw new ContentError("UNTRUSTED_ORIGIN", "เปิด Online Alpha จากเว็บไซต์ HTTPS ที่กำหนดไว้ในแอปเท่านั้น");
  }
  if (!navigator.serviceWorker || !crypto.subtle || !globalThis.indexedDB || !globalThis.caches || !navigator.locks) {
    throw new ContentError("BROWSER_UNSUPPORTED", "อัปเดตเบราว์เซอร์เพื่อใช้การตรวจลายเซ็นและการอัปเดต Online Alpha หรือเลือก Legacy");
  }
}
async function workerReady() {
  checkCapabilities();
  const registration = await navigator.serviceWorker.register("/sw.js", { type: "module", scope: "/", updateViaCache: "none" });
  if (navigator.serviceWorker.controller) return registration;
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new ContentError("WORKER_UNAVAILABLE", "เปิดระบบเก็บเนื้อหาไม่ได้ กรุณาลองใหม่")), 25000);
    const check = () => { if (navigator.serviceWorker.controller) finish(); };
    const cancelled = () => finish(startup.signal.reason || new Error("Page closed."));
    function finish(error) {
      clearTimeout(timeout); navigator.serviceWorker.removeEventListener("controllerchange", check);
      startup.signal.removeEventListener("abort", cancelled); error ? reject(error) : resolve();
    }
    navigator.serviceWorker.addEventListener("controllerchange", check);
    startup.signal.addEventListener("abort", cancelled, { once: true }); check();
  });
  return registration;
}
async function workerMessage(type, data = {}) {
  const worker = navigator.serviceWorker?.controller;
  if (!worker) throw new ContentError("WORKER_UNAVAILABLE", "ระบบตรวจชุดเนื้อหายังไม่พร้อม");
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => { channel.port1.close(); reject(new ContentError("WORKER_TIMEOUT", "ตรวจชุดเนื้อหาใช้เวลานานเกินไป กรุณาลองใหม่")); }, 30000);
    channel.port1.onmessage = event => {
      clearTimeout(timeout); channel.port1.close();
      event.data?.ok ? resolve(event.data) : reject(new ContentError(event.data?.code || "CONTENT_ERROR", event.data?.message || "ตรวจชุดเนื้อหาไม่สำเร็จ"));
    };
    worker.postMessage({ type, ...data }, [channel.port2]);
  });
}
async function activateLinks() {
  const styles = [];
  for (const link of document.querySelectorAll("link[data-content-href]")) {
    if (link.rel === "stylesheet") styles.push(new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new ContentError("STYLE_UNAVAILABLE", "โหลดหน้าตาเกมไม่ครบ กรุณาลองใหม่")), 20000);
      link.addEventListener("load", () => { clearTimeout(timeout); resolve(); }, { once: true });
      link.addEventListener("error", () => { clearTimeout(timeout); reject(new ContentError("STYLE_UNAVAILABLE", "โหลดหน้าตาเกมไม่ครบ กรุณาลองใหม่")); }, { once: true });
    }));
    link.href = link.dataset.contentHref; link.removeAttribute("data-content-href");
  }
  await Promise.all(styles); startup.signal.throwIfAborted();
  document.getElementById("appShell").removeAttribute("data-content-await");
}
async function launch() {
  await activateLinks();
  const { init } = await import("/scr/main.js");
  startup.signal.throwIfAborted(); runtimeStarted = true;
  hideGate();
  const entry = document.getElementById("contentAlphaEntry");
  entry.hidden = managed; entry.addEventListener("click", () => { try { requestOnline(); } catch (error) { showFailure(error); } });
  await init({ signal: startup.signal });
  startup.signal.throwIfAborted(); startupComplete = true;
  // A completed Legacy document can keep its heap/audio through BFCache. Online
  // returns must re-enter the verified startup and account/battle recovery path.
  if (!managed) window.removeEventListener("beforeunload", abortDepartingStartup);
}
function blockNetwork(error) {
  if (!managed || startup.signal.aborted) return;
  if (!blocked) window.dispatchEvent(new CustomEvent("zvt:content-network-blocked", { detail: { code: error?.code || "NETWORK_REQUIRED" } }));
  blocked = true; busy = false;
  reloadRequired ||= ["CACHE_INCOMPLETE", "INVALID_SIGNATURE", "UNLISTED_CONTENT", "VERSION_MISMATCH"].includes(error?.code);
  showGate("พัก Online Alpha", error?.message || "ขาดการเชื่อมต่อ ต้องติดต่อเซิร์ฟเวอร์และซิงก์ข้อมูลก่อนเล่นต่อ");
  progress.hidden = true; packList.hidden = true; download.hidden = true;
  retry.hidden = false; retry.textContent = reloadRequired ? "โหลดใหม่และตรวจชุดเนื้อหา" : "เชื่อมต่อและซิงก์ใหม่"; cleanup.hidden = false;
}
async function ensureOnlineReady() {
  if (!managed || !activeRelease) throw new ContentError("CONTENT_RELOAD_REQUIRED", "เปิด Online Alpha ผ่านตัวตรวจชุดเนื้อหาก่อนเล่น");
  try { return await updater.status({ signal: startup.signal, manifest: activeRelease.manifest }); }
  catch (error) { blockNetwork(error); throw error; }
}
async function recover() {
  if (reloadRequired) return;
  if (!managed || !runtimeStarted) return prepare();
  if (recovery) return recovery;
  recovery = (async () => {
    busy = true; retry.disabled = true; showGate("กำลังเชื่อมต่อใหม่", "ตรวจเวอร์ชันและกู้คืนข้อมูลบัญชีกับการรบจากเซิร์ฟเวอร์…");
    try {
      await ensureOnlineReady();
      // Authentication may still be waiting for a popup callback. Do not reload it.
      for (const synchronize of [...synchronizers]) await synchronize();
      startup.signal.throwIfAborted(); blocked = false; hideGate();
      window.dispatchEvent(new CustomEvent("zvt:content-network-ready"));
    } catch (error) { blockNetwork(error); }
    finally { busy = false; retry.disabled = false; recovery = null; }
  })();
  return recovery;
}
Object.defineProperty(window, "zvtContent", { configurable: false, writable: false, value: Object.freeze({
  ensureOnlineReady, requestOnline, chooseLegacy, reportNetworkFailure: blockNetwork,
  registerSynchronizer(callback) {
    if (typeof callback !== "function") throw new TypeError("A content synchronizer must be a function.");
    synchronizers.add(callback); return () => synchronizers.delete(callback);
  },
  get managed() { return managed; },
  get version() { return activeRelease?.manifest.version || null; },
}) });

async function showFailure(error) {
  if (startup.signal.aborted) return;
  busy = false; retry.disabled = false;
  showGate("ยังเปิดเกมไม่ได้", error?.message || "การเตรียมเนื้อหาไม่สำเร็จ กรุณาลองใหม่");
  progress.hidden = true; download.hidden = true; retry.hidden = false; cleanup.hidden = false;
  retry.textContent = runtimeStarted ? "โหลดใหม่และตรวจอีกครั้ง" : "ตรวจอีกครั้ง";
  // Incomplete downloads never changed the active pointer. A failed new runtime can
  // restore the previous complete signed release, without lowering replay protection.
  if (managed && activeRelease && previousId && previousId !== activeRelease.id && error?.code !== "NETWORK_REQUIRED") {
    try {
      const result = await workerMessage("ZVT_CONTENT_ROLLBACK", { failedVersion: activeRelease.id });
      if (result.rolledBack) message.textContent += ` คืนชุดที่ตรวจครบแล้ว ${result.version} ไว้ในเครื่องแล้ว Online จะยังต้องตรงกับเซิร์ฟเวอร์`;
    } catch { /* The existing release is retained; an incomplete rollback is never activated. */ }
  }
}
async function install() {
  if (busy || !candidate) return;
  busy = true; download.hidden = true; retry.hidden = true; progress.hidden = false; cleanup.disabled = true;
  showGate("กำลังเตรียม Online Alpha", "ดาวน์โหลดเฉพาะไฟล์ที่ขาดหรือเปลี่ยนแปลง…");
  try {
    previousId = (await store.state()).active;
    await updater.install(candidate, { signal: startup.signal });
    await workerMessage("ZVT_CONTENT_PIN", { version: candidate.id, mode: "online" });
    activeRelease = candidate; managed = true; busy = false;
    await launch();
  } catch (error) { await showFailure(error); }
  finally { busy = false; cleanup.disabled = false; }
}
async function prepare() {
  if (busy) return;
  busy = true; retry.hidden = true; download.hidden = true; progress.hidden = false; progress.removeAttribute("value");
  showGate("ตรวจ Online Alpha", "ติดต่อเซิร์ฟเวอร์และตรวจลายเซ็นรายการเนื้อหา…");
  try {
    checkCapabilities();
    const status = await updater.status({ signal: startup.signal });
    candidate = await updater.release(status, { signal: startup.signal });
    await workerReady();
    const plan = await updater.plan(candidate);
    const missingHashes = new Set(plan.missing.map(file => file.sha256));
    packList.replaceChildren(); packList.hidden = false;
    for (const pack of candidate.manifest.packs) {
      const missing = pack.files.filter(file => missingHashes.has(file.sha256));
      const row = document.createElement("li");
      row.textContent = `${pack.id}: ${missing.length ? `${missing.length} ไฟล์ที่ขาดหรือเปลี่ยน` : "พร้อมแล้ว"} · ${contentBytes(pack.bytes)}`;
      packList.append(row);
    }
    details(status, candidate); progress.hidden = true;
    const estimate = await store.estimate();
    message.textContent = `ดาวน์โหลดเพิ่ม ${contentBytes(plan.downloadBytes)} จากเนื้อหาทั้งหมด ${contentBytes(plan.totalBytes)} · ใช้ไฟล์เดิม ${plan.reusedFiles}/${plan.totalFiles}`
      + (plan.resumedBytes ? ` · ดาวน์โหลดต่อจาก ${contentBytes(plan.resumedBytes)}` : "")
      + (Number.isFinite(estimate.quota) ? ` · พื้นที่ว่างประมาณ ${contentBytes(Math.max(0, estimate.quota - (estimate.usage || 0)))}` : "");
    download.textContent = `ดาวน์โหลด ${contentBytes(plan.downloadBytes)} และเปิด Online Alpha`;
    download.hidden = false; cleanup.hidden = false; persist.hidden = !navigator.storage?.persist;
    busy = false; gate.setAttribute("aria-busy", "false");
    if (plan.missing.length === 0) await install();
  } catch (error) { await showFailure(error); }
  finally { busy = false; }
}
async function launchLegacy() {
  try {
    // A complete cached release may run Legacy offline. It cannot send online rewards.
    if (navigator.serviceWorker?.controller && globalThis.indexedDB && globalThis.caches) {
      try {
        const cached = await store.active();
        if (cached?.state === "complete") {
          const release = await verifyEnvelope(cached.envelope);
          await workerMessage("ZVT_CONTENT_PIN", { version: release.id, mode: "legacy" });
          activeRelease = release;
        } else await workerMessage("ZVT_CONTENT_UNPIN");
      } catch (error) {
        await workerMessage("ZVT_CONTENT_UNPIN").catch(() => {});
        if (navigator.onLine === false) throw error;
        // Explicit Legacy can use ordinary HTTPS game assets when its optional
        // offline cache was evicted. It never relaxes the Online content gate.
        activeRelease = null;
      }
    }
    await launch();
  } catch (error) { await showFailure(error); }
}

download.addEventListener("click", install);
legacy.addEventListener("click", () => { try { chooseLegacy(); } catch (error) { showFailure(error); } });
retry.addEventListener("click", () => {
  if (reloadRequired || (runtimeStarted && !blocked) || (preference() !== "online" && location.hash !== "#alpha")) location.reload();
  else if (managed) recover();
  else prepare();
});
cleanup.addEventListener("click", async () => {
  if (busy) return;
  cleanup.disabled = true;
  try {
    await workerReady(); const result = await workerMessage("ZVT_CONTENT_CLEANUP");
    message.textContent = `ล้างไฟล์เก่าที่ไม่ได้ใช้ ${result.removedBlobs} ไฟล์แล้ว ชุดปัจจุบัน ชุดก่อนหน้า และข้อมูลผู้เล่นยังเก็บอยู่`;
  } catch (error) { message.textContent = error.message; }
  finally { cleanup.disabled = false; }
});
persist.addEventListener("click", async () => {
  persist.disabled = true;
  try { message.textContent = await navigator.storage.persist() ? "เบราว์เซอร์อนุญาตให้เก็บชุดเนื้อหาต่อเนื่องแล้ว" : "เบราว์เซอร์ยังอาจคืนพื้นที่เมื่อจำเป็น เกมจะตรวจและดาวน์โหลดไฟล์ที่หายใหม่"; }
  finally { persist.disabled = false; }
});
gate.addEventListener("keydown", event => {
  if (event.key !== "Tab" || gate.hidden) return;
  const buttons = [...gate.querySelectorAll("button")].filter(button => !button.hidden && !button.disabled);
  const first = buttons[0], last = buttons.at(-1);
  if (event.shiftKey && (document.activeElement === first || !gate.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && (document.activeElement === last || !gate.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
});
window.addEventListener("offline", () => blockNetwork(new ContentError("NETWORK_REQUIRED", "อินเทอร์เน็ตขาดการเชื่อมต่อ การรบพักไว้จนซิงก์เซิร์ฟเวอร์สำเร็จ")));
window.addEventListener("online", () => { if (blocked) recover(); });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && managed && runtimeStarted && !startup.signal.aborted) {
    blockNetwork(new ContentError("RESUMING", "ตรวจเซิร์ฟเวอร์และซิงก์ข้อมูลก่อนกลับเข้าเกม…")); recover();
  }
});
navigator.serviceWorker?.addEventListener("message", event => {
  if (event.data?.type === "ZVT_CONTENT_INVALID" && managed) blockNetwork(new ContentError("CACHE_INCOMPLETE", "ชุดเนื้อหาในเครื่องไม่ครบ กรุณาโหลดใหม่เพื่อตรวจและดาวน์โหลดไฟล์ที่ขาด"));
});
function abortDepartingStartup() {
  if (!managed && startupComplete) return;
  if (managed) blockNetwork(new ContentError("RESUMING", "ตรวจเซิร์ฟเวอร์และซิงก์ข้อมูลก่อนกลับเข้าเกม…"));
  startup.abort();
}
window.addEventListener("beforeunload", abortDepartingStartup);
window.addEventListener("pagehide", abortDepartingStartup);
window.addEventListener("pageshow", event => { if (event.persisted && startup.signal.aborted) location.reload(); });

if (preference() === "online" || location.hash === "#alpha") prepare();
else launchLegacy();
