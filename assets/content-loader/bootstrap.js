import { APP_BUILD, APP_VERSION, TRUSTED_WEB_ORIGINS } from "./trust.js";
import { ContentError, contentBytes } from "./core.js";
import { ContentStore } from "./store.js";
import { ContentUpdater } from "./updater.js";
import { initializeBehindGate, prepareLobby } from "./scene.js";
import { nativeContext } from "./compatibility.js";
import { initSeasonalPage } from "./seasonal.js";

let tabStorage;
try { tabStorage = sessionStorage; } catch { /* Optional native-version UX context. */ }
const native = nativeContext({ href: location.href, referrer: document.referrer, storage: tabStorage,
  replaceURL: url => history.replaceState(null, "", url) });

const PLAY_MODE_KEY = "tvz_play_mode";
// Only the local development server injects this marker. Published documents
// always enter the online content gate, including old #legacy bookmarks.
const development = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
  && document.documentElement.dataset.zvtDevelopment === "true"
  && preference() !== "online" && location.hash !== "#alpha";
const startup = new AbortController();
const synchronizers = new Set();
const gate = document.getElementById("contentGate");
const stopSeasonalPage = initSeasonalPage();
startup.signal.addEventListener("abort", stopSeasonalPage, { once: true });
// Artwork starts independently of status/signature/version checks. The tiny
// preview is already in HTML, so a slow optional cover never delays an action.
const showStartupDetails = prepareCoverPresentation();
const shell = document.getElementById("appShell");
const info = document.getElementById("contentInfo");
const transfer = document.getElementById("contentTransfer");
const percent = document.getElementById("contentPercent");
const storageResult = document.getElementById("contentStorageResult");
const title = document.getElementById("contentTitle");
const message = document.getElementById("contentMessage");
const detail = document.getElementById("contentDetail");
const progress = document.getElementById("contentProgress");
const packList = document.getElementById("contentPacks");
const download = document.getElementById("contentDownload");
const retry = document.getElementById("contentRetry");
const cleanup = document.getElementById("contentCleanup");
const persist = document.getElementById("contentPersist");
const pauseDownload = document.createElement("button");
pauseDownload.id = "contentPause"; pauseDownload.type = "button"; pauseDownload.hidden = true; pauseDownload.textContent = "พักดาวน์โหลด";
const nativeUpdate = document.createElement("button");
nativeUpdate.id = "contentNativeUpdate"; nativeUpdate.type = "button"; nativeUpdate.hidden = true;
download.parentElement.append(pauseDownload, nativeUpdate);
const store = new ContentStore();
let downloadController = null, downloadPaused = false, nativeDownload = null;
let managed = false, runtimeStarted = false, startupComplete = false, blocked = false, busy = false, recovery = null, reloadRequired = false;
let activeRelease = null, candidate = null, previousId = null;

let launchPhase = null;
let launchFailed = false;
let focusBeforeGate = null;
let pauseRevision = 0;
let pendingDeploy = null;

function prepareCoverPresentation() {
  const previewPanel = document.getElementById("contentPreview");
  const preview = document.getElementById("startupPreview");
  const panel = gate.querySelector(".content-loader-panel");
  const artwork = gate.querySelector(".content-loader-cover");
  const cover = artwork?.querySelector("img");
  // A cached document can briefly span a bootstrap deployment. Keep the old
  // gate usable if it does not yet contain the inline-preview markup.
  if (!previewPanel || !preview || !panel || !artwork || !cover) {
    if (panel) panel.hidden = false;
    gate.dataset.startupView = "details";
    gate.setAttribute("aria-labelledby", "contentTitle");
    gate.setAttribute("aria-describedby", "contentMessage");
    return () => {};
  }
  let previewReady = false, previewSettled = false, coverReady = false, generation = 0;
  let detailsRequested = false;
  let cancelCover = () => {};

  function presentArtwork() {
    // Only a decoded image may occupy the artwork area. If even the inline
    // image is unavailable, use a compact text card until an image is ready.
    artwork.hidden = !previewReady && !coverReady;
    if (previewReady) artwork.style.backgroundImage = `url("${preview.src}")`;
    cover.style.visibility = coverReady ? "visible" : "hidden";
    cover.style.opacity = coverReady ? "1" : "0";
    if (coverReady) delete gate.dataset.coverFallback;
    else gate.dataset.coverFallback = previewReady ? "preview" : "text";
  }
  function maybeReveal() {
    if (!detailsRequested || (!previewReady && !coverReady && !previewSettled)) return;
    panel.hidden = false;
    previewPanel.hidden = true;
    gate.dataset.startupView = "details";
    gate.setAttribute("aria-labelledby", "contentTitle");
    gate.setAttribute("aria-describedby", "contentMessage");
  }
  function decodePreview() {
    let finished = false;
    const finish = ready => {
      if (finished) return;
      finished = true; clearTimeout(timeout);
      preview.removeEventListener("load", loaded);
      preview.removeEventListener("error", failed);
      startup.signal.removeEventListener("abort", failed);
      previewReady = ready;
      previewSettled = true;
      gate.dataset.previewState = ready ? "ready" : "fallback";
      presentArtwork(); maybeReveal();
    };
    const failed = () => finish(false);
    const loaded = () => finish(preview.complete && preview.naturalWidth > 0);
    // This is a failure bound, never a minimum display duration. Version
    // checks continue while it guarantees a usable text-only fallback.
    const timeout = setTimeout(failed, 1500);
    startup.signal.addEventListener("abort", failed, { once: true });
    preview.addEventListener("error", failed, { once: true });
    if (typeof preview.decode === "function") preview.decode().then(loaded, failed);
    else if (preview.complete) loaded();
    else preview.addEventListener("load", loaded, { once: true });
  }
  function decodeCover() {
    cancelCover();
    const revision = ++generation;
    let finished = false;
    coverReady = false;
    gate.dataset.coverState = "loading";
    presentArtwork();
    const cleanup = () => {
      clearTimeout(timeout);
      cover.removeEventListener("load", loaded);
      cover.removeEventListener("error", failed);
    };
    const finish = ready => {
      if (finished || revision !== generation || startup.signal.aborted) return;
      finished = true; cleanup();
      coverReady = ready;
      gate.dataset.coverState = ready ? "ready" : "fallback";
      presentArtwork(); maybeReveal();
    };
    const failed = () => finish(false);
    const loaded = () => finish(cover.complete && cover.naturalWidth > 0);
    const timeout = setTimeout(failed, 8000);
    cancelCover = () => { finished = true; cleanup(); };
    cover.addEventListener("error", failed, { once: true });
    if (typeof cover.decode === "function") cover.decode().then(loaded, failed);
    else if (cover.complete) loaded();
    else cover.addEventListener("load", loaded, { once: true });
  }
  decodePreview(); decodeCover();
  // The date/season module changes only src. Ignore late decodes from a
  // previous season, and keep the inline fallback throughout the change.
  const observer = new MutationObserver(decodeCover);
  observer.observe(cover, { attributes: true, attributeFilter: ["src", "srcset"] });
  startup.signal.addEventListener("abort", () => { cancelCover(); observer.disconnect(); }, { once: true });
  return () => {
    detailsRequested = true;
    presentArtwork(); maybeReveal();
  };
}

function showGate(phase, heading, body) {
  if (gate.hidden) focusBeforeGate = document.activeElement;
  gate.dataset.phase = phase;
  gate.toggleAttribute("data-in-game", startupComplete);
  shell.inert = true;
  gate.hidden = false;
  title.textContent = heading;
  message.textContent = body;
  const startupMessage = document.getElementById("contentStartupMessage");
  if (startupMessage) startupMessage.textContent = heading;
  if (!["boot", "check"].includes(phase)) showStartupDetails();
  transfer.textContent = "";
  percent.textContent = "";
  progress.removeAttribute("value");
  progress.hidden = ["offer", "error", "paused"].includes(phase);
  for (const control of [download, retry, cleanup, persist, info, packList, pauseDownload, nativeUpdate]) control.hidden = true;
  info.open = false;
  storageResult.textContent = "";
  if (!gate.contains(document.activeElement) && gate.getClientRects().length) gate.focus({ preventScroll: true });
}
function revealScene() {
  if (blocked || !startupComplete || launchFailed) return;
  shell.removeAttribute("data-content-await");
  gate.hidden = true;
  shell.inert = false;
  if (pendingDeploy) {
    pendingDeploy.disabled = false;
    pendingDeploy.removeAttribute("aria-busy");
    pendingDeploy = null;
  }
  if (focusBeforeGate?.isConnected && !focusBeforeGate.closest("[inert]")) focusBeforeGate.focus({ preventScroll: true });
  focusBeforeGate = null;
}
function showLaunch() {
  if (blocked || launchFailed) return;
  if (launchPhase === "scene") showGate("scene", "กำลังเตรียมฉาก", "กำลังเตรียมภาพแผนที่และอุปกรณ์ประจำฐาน");
  else if (launchPhase === "account") showGate("account", "กำลังตรวจบัญชีผู้เล่น", "กำลังตรวจเซสชันและเรียกข้อมูลผู้เล่น");
  else showGate("boot", "กำลังเปิดเกม", "กำลังโหลดส่วนแสดงผลของเกม");
}
function details(status, release = activeRelease) {
  detail.textContent = [
    `เว็บ ${APP_VERSION} (build ${APP_BUILD})`,
    native.platform === "android" && (native.versionCode ? `Android ${native.versionCode}` : "ไม่ทราบรุ่น Android"),
    status?.apiVersion && `API ${status.apiVersion}`,
    (release?.manifest.version || status?.contentVersion) && `เนื้อหา ${release?.manifest.version || status.contentVersion}`,
    status?.rulesetVersion && `กติกา ${status.rulesetVersion}`,
  ].filter(Boolean).join(" · ");
}
function progressText(event) {
  if (event.phase === "downloading" && event.plan.downloadBytes > 0) {
    if (gate.dataset.phase !== "download") {
      showGate("download", "กำลังดาวน์โหลดข้อมูลเกม", "ดาวน์โหลดเฉพาะไฟล์ใหม่หรือไฟล์ที่เปลี่ยนแปลง");
    }
    pauseDownload.hidden = false;
    progress.max = event.plan.downloadBytes;
    progress.value = Math.min(event.receivedBytes, progress.max);
    percent.textContent = Math.floor(100 * progress.value / progress.max) + "%";
    transfer.textContent = `${contentBytes(progress.value)} / ${contentBytes(progress.max)}`;
  } else if (event.phase === "verifying") {
    showGate("verify", "กำลังตรวจไฟล์เกม", "กำลังตรวจความครบถ้วนของชุดข้อมูลก่อนเปิดใช้งาน");
  } else if (event.phase === "complete") {
    showGate("verify", "กำลังเปิดชุดข้อมูล", "ตรวจไฟล์ครบแล้ว กำลังเปิดใช้ชุดข้อมูลที่ตรงกับเซิร์ฟเวอร์");
  }
}
const updater = new ContentUpdater({ store, native, requireNativePolicy: true, onProgress: progressText, onStatus: status => details(status, candidate || activeRelease) });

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
function checkCapabilities() {
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  if ((!local && !TRUSTED_WEB_ORIGINS.includes(location.origin)) || !isSecureContext) {
    throw new ContentError("UNTRUSTED_ORIGIN", "เปิด Online Alpha จากเว็บไซต์ HTTPS ที่กำหนดไว้ในแอปเท่านั้น");
  }
  if (!navigator.serviceWorker || !crypto.subtle || !globalThis.indexedDB || !globalThis.caches || !navigator.locks) {
    throw new ContentError("BROWSER_UNSUPPORTED", "กรุณาอัปเดตเบราว์เซอร์เพื่อใช้ระบบตรวจสอบชุดข้อมูลเกม");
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
  // Verified scene preloads are separate from CSS. In particular, an icon or
  // manifest link can never be replaced through data-content-href activation.
  for (const link of document.querySelectorAll('link[rel="preload"][as="image"][data-scene-icon][data-content-href], link[rel="preload"][as="font"][data-content-href]')) {
    link.href = link.dataset.contentHref; link.removeAttribute("data-content-href");
  }
  for (const link of document.querySelectorAll('link[rel="stylesheet"][data-content-href]')) {
    styles.push(new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new ContentError("STYLE_UNAVAILABLE", "โหลดหน้าตาเกมไม่ครบ กรุณาลองใหม่")), 20000);
      link.addEventListener("load", () => { clearTimeout(timeout); resolve(); }, { once: true });
      link.addEventListener("error", () => { clearTimeout(timeout); reject(new ContentError("STYLE_UNAVAILABLE", "โหลดหน้าตาเกมไม่ครบ กรุณาลองใหม่")); }, { once: true });
    }));
    link.href = link.dataset.contentHref; link.removeAttribute("data-content-href");
  }
  await Promise.all(styles); startup.signal.throwIfAborted();
}
async function launch() {
  launchPhase = "boot"; showLaunch();
  await activateLinks();
  const { init } = await import("/scr/main.js");
  startup.signal.throwIfAborted(); runtimeStarted = true;
  launchPhase = "account"; showLaunch();
  await initializeBehindGate(init, startup.signal);
  startup.signal.throwIfAborted();
  shell.inert = true;
  const deploy = document.getElementById("deployBtn");
  if (deploy && !deploy.disabled) {
    pendingDeploy = deploy;
    deploy.disabled = true;
    deploy.setAttribute("aria-busy", "true");
  }
  launchPhase = "scene"; showLaunch();
  await prepareLobby(startup.signal);
  startup.signal.throwIfAborted();
  startupComplete = true;
  revealScene();
  // The explicit local harness can keep its heap through BFCache. Public
  // returns re-enter verified startup and account/battle recovery.
  if (development) window.removeEventListener("beforeunload", abortDepartingStartup);
}
function blockNetwork(error) {
  if (!managed || startup.signal.aborted || launchFailed) return;
  pauseRevision++;
  const firstPause = !blocked;
  blocked = true;
  if (firstPause) window.dispatchEvent(new CustomEvent("zvt:content-network-blocked", { detail: { code: error?.code || "NETWORK_REQUIRED" } }));
  reloadRequired ||= ["CACHE_INCOMPLETE", "INVALID_SIGNATURE", "UNLISTED_CONTENT", "VERSION_MISMATCH", "BOOTSTRAP_UPDATE_REQUIRED"].includes(error?.code);
  showGate("paused", reloadRequired ? "ต้องตรวจไฟล์เกมอีกครั้ง" : "การเชื่อมต่อหยุดชั่วคราว",
    error?.message || "กรุณาตรวจการเชื่อมต่ออินเทอร์เน็ต แล้วลองซิงก์กับเซิร์ฟเวอร์อีกครั้ง");
  retry.hidden = false;
  retry.textContent = reloadRequired ? "โหลดใหม่และตรวจไฟล์" : "เชื่อมต่ออีกครั้ง";
}
async function ensureOnlineReady() {
  if (!managed || !activeRelease) throw new ContentError("CONTENT_RELOAD_REQUIRED", "เปิด Online Alpha ผ่านตัวตรวจชุดเนื้อหาก่อนเล่น");
  try { return await updater.status({ signal: startup.signal, manifest: activeRelease.manifest }); }
  catch (error) { blockNetwork(error); throw error; }
}
async function recover() {
  if (reloadRequired || launchFailed || !managed) return;
  if (recovery) return recovery;
  const revision = pauseRevision;
  recovery = (async () => {
    retry.disabled = true; showGate("reconnect", "กำลังเชื่อมต่อใหม่", "กำลังตรวจการเชื่อมต่อกับเซิร์ฟเวอร์");
    try {
      await ensureOnlineReady();
      // Authentication may still be waiting for a popup callback. Do not reload it.
      message.textContent = "กำลังซิงก์ข้อมูลบัญชีและสถานะการรบ";
      for (const synchronize of [...synchronizers]) await synchronize();
      startup.signal.throwIfAborted();
      if (reloadRequired || launchFailed || pauseRevision !== revision) return;
      if (!navigator.onLine) throw new ContentError("NETWORK_REQUIRED", "การเชื่อมต่อขาดหาย กรุณาต่ออินเทอร์เน็ตแล้วลองอีกครั้ง");
      blocked = false;
      if (startupComplete) revealScene();
      else showLaunch();
      window.dispatchEvent(new CustomEvent("zvt:content-network-ready"));
    } catch (error) { blockNetwork(error); }
    finally { retry.disabled = false; recovery = null; }
  })();
  return recovery;
}
Object.defineProperty(window, "zvtContent", { configurable: false, writable: false, value: Object.freeze({
  ensureOnlineReady, requestOnline, reportNetworkFailure: blockNetwork,
  registerSynchronizer(callback) {
    if (typeof callback !== "function") throw new TypeError("A content synchronizer must be a function.");
    synchronizers.add(callback); return () => synchronizers.delete(callback);
  },
  get managed() { return managed; },
  get development() { return development; },
  get version() { return activeRelease?.manifest.version || null; },
}) });

async function showFailure(error) {
  if (startup.signal.aborted) return;
  busy = false; retry.disabled = false;
  launchFailed = launchPhase !== null;
  if (["NATIVE_UPDATE_REQUIRED", "NATIVE_VERSION_UNKNOWN"].includes(error?.code)) {
    showGate("error", "ต้องตรวจอัปเดตตัวแอป Android", error.message);
    nativeDownload = error.compatibility?.download || null;
    retry.hidden = false; retry.textContent = "ตรวจรุ่นอีกครั้ง";
    info.hidden = false; details(null, candidate);
    if (nativeDownload) {
      nativeUpdate.hidden = false;
      nativeUpdate.textContent = native.channel === "play" || nativeDownload.url.startsWith("https://play.google.com/") ? "เปิด Google Play เพื่ออัปเดต" : "เปิดดาวน์โหลดแอป Android ที่ยืนยันแล้ว";
      detail.textContent += ` · รุ่นที่ต้องมี ${error.compatibility.minimumVersionCode} · รุ่นเผยแพร่ ${nativeDownload.versionName}`;
    } else message.textContent += " ยังไม่มีลิงก์อัปเดตที่ยืนยันสำหรับช่องทางติดตั้งนี้ กรุณาเปิดแอปใหม่เพื่อตรวจรุ่นหรือตรวจช่องทางเผยแพร่ของเจ้าของเกม";
    return;
  }
  if (error?.code === "BOOTSTRAP_UPDATE_REQUIRED") {
    reloadRequired = true;
    showGate("error", "อัปเดตตัวเปิดเว็บเกม", error.message);
    retry.hidden = false; retry.textContent = "โหลดตัวเปิดเว็บล่าสุด";
    try { await (await navigator.serviceWorker?.getRegistration())?.update(); } catch { /* A retry remains explicit. */ }
    return;
  }
  showGate("error", error?.code === "SCENE_UNAVAILABLE" ? "ยังเตรียมฉากไม่สำเร็จ" : "ยังเปิดเกมไม่ได้", error?.message || "การเตรียมเนื้อหาไม่สำเร็จ กรุณาลองใหม่");
  retry.hidden = false;
  info.hidden = cleanup.hidden = false;
  retry.textContent = launchFailed ? "โหลดใหม่และตรวจอีกครั้ง" : "ตรวจอีกครั้ง";
  // Incomplete downloads never changed the active pointer. A failed new runtime can
  // restore the previous complete signed release, without lowering replay protection.
  if (managed && activeRelease && previousId && previousId !== activeRelease.id && error?.code !== "NETWORK_REQUIRED") {
    try {
      const result = await workerMessage("ZVT_CONTENT_ROLLBACK", { failedVersion: activeRelease.id });
      if (result.rolledBack) {
        message.textContent += ` คืนชุดที่ตรวจครบแล้ว ${result.version} ไว้ในเครื่องแล้ว Online จะยังต้องตรงกับเซิร์ฟเวอร์`;
      }
    } catch { /* The existing release is retained; an incomplete rollback is never activated. */ }
  }
}
async function install() {
  if (busy || !candidate) return;
  busy = true; downloadPaused = false; downloadController = new AbortController();
  const abortDownload = () => downloadController?.abort(startup.signal.reason);
  startup.signal.addEventListener("abort", abortDownload, { once: true });
  if (startup.signal.aborted) abortDownload();
  showGate("verify", "กำลังเตรียมชุดข้อมูล", "กำลังตรวจไฟล์เกมที่มีอยู่");
  try {
    previousId = (await store.state()).active;
    await updater.install(candidate, { signal: downloadController.signal });
    await workerMessage("ZVT_CONTENT_PIN", { version: candidate.id, mode: "online" });
    activeRelease = candidate; managed = true; busy = false;
    await launch();
  } catch (error) {
    if (downloadPaused && !startup.signal.aborted) {
      showGate("offer", "พักดาวน์โหลดแล้ว", "ไฟล์ที่ตรวจแล้วและส่วนที่ดาวน์โหลดต่อได้ยังเก็บอยู่ ชุดเกมเดิมและข้อมูลผู้เล่นไม่ถูกเปลี่ยน");
      retry.hidden = false; retry.textContent = "ตรวจและดาวน์โหลดต่อ";
    } else await showFailure(error);
  } finally {
    startup.signal.removeEventListener("abort", abortDownload);
    downloadController = null; busy = false; cleanup.disabled = false;
  }
}
async function prepare() {
  if (busy) return;
  busy = true;
  showGate("check", "กำลังตรวจข้อมูลเกม", "กำลังตรวจเวอร์ชันและลายเซ็นชุดข้อมูลจากเซิร์ฟเวอร์");
  try {
    checkCapabilities();
    const status = await updater.status({ signal: startup.signal });
    candidate = await updater.release(status, { signal: startup.signal });
    await updater.compatibility(candidate, { signal: startup.signal });
    await workerReady();
    const plan = await updater.plan(candidate);
    if (!plan.missing.length) {
      busy = false;
      await install();
      return;
    }
    const estimate = await store.estimate();
    const offer = `${plan.resumedBytes ? "ดาวน์โหลดต่ออีก" : "ดาวน์โหลดเพิ่ม"} ${contentBytes(plan.downloadBytes)}`;
    showGate("offer", "อัปเดตข้อมูลเกม", offer + (plan.downloadBytes >= 20 * 1024 * 1024 ? " · แนะนำให้ใช้ Wi-Fi" : ""));
    const names = { audio: "เสียง", fonts: "แบบอักษร", runtime: "ระบบเกม", styles: "หน้าตาเกม",
      "tower-art": "ภาพป้อม", "world-art": "แผนที่และอุปกรณ์", "zombie-art": "ภาพซอมบี้" };
    packList.replaceChildren();
    for (const pack of candidate.manifest.packs) {
      const remaining = pack.files.reduce((bytes, file) => bytes + (plan.remainingByUrl.get(file.url) || 0), 0);
      const row = document.createElement("li");
      const label = document.createElement("span"), size = document.createElement("span");
      label.textContent = names[pack.id] || pack.id;
      size.textContent = remaining ? contentBytes(remaining) : "พร้อมแล้ว";
      row.append(label, size); packList.append(row);
    }
    details(status, candidate);
    if (Number.isFinite(estimate.quota)) {
      const free = Math.max(0, estimate.quota - (estimate.usage || 0));
      detail.textContent += ` · ว่างประมาณ ${free >= 1024 ** 3 ? (free / 1024 ** 3).toFixed(1) + " GB" : contentBytes(free)}`;
    }
    download.querySelector("span").textContent = plan.resumedBytes ? "ดาวน์โหลดต่อ" : "เริ่มดาวน์โหลด";
    download.hidden = info.hidden = packList.hidden = cleanup.hidden = false;
    persist.hidden = !navigator.storage?.persist;
  } catch (error) { await showFailure(error); }
  finally { busy = false; }
}
async function launchDevelopment() {
  try {
    if (navigator.serviceWorker?.controller) await workerMessage("ZVT_CONTENT_UNPIN");
    await launch();
  } catch (error) { await showFailure(error); }
}

download.addEventListener("click", install);
pauseDownload.addEventListener("click", () => {
  if (!downloadController || !busy) return;
  downloadPaused = true; pauseDownload.disabled = true;
  downloadController.abort(new ContentError("DOWNLOAD_PAUSED", "พักดาวน์โหลดตามคำขอ"));
  pauseDownload.disabled = false;
});
nativeUpdate.addEventListener("click", () => {
  if (!nativeDownload) return;
  // This URL came from a hash-checked file inside the signed release and passed
  // the fixed repository/Play allowlist. Android/browser owns user confirmation.
  const link = document.createElement("a"); link.href = nativeDownload.url;
  link.target = "_blank"; link.rel = "noopener noreferrer"; document.body.append(link); link.click(); link.remove();
});
retry.addEventListener("click", () => {
  if (reloadRequired || launchFailed || (runtimeStarted && !blocked) || development) location.reload();
  else if (managed) recover();
  else prepare();
});
cleanup.addEventListener("click", async () => {
  if (busy) return;
  cleanup.disabled = true;
  try {
    await workerReady(); await workerMessage("ZVT_CONTENT_CLEANUP");
    storageResult.textContent = "ล้างไฟล์เก่าที่ไม่ได้ใช้แล้ว ข้อมูลผู้เล่นยังอยู่ครบ";
  } catch (error) { storageResult.textContent = error.message; }
  finally { cleanup.disabled = false; }
});
persist.addEventListener("click", async () => {
  persist.disabled = true;
  try { storageResult.textContent = await navigator.storage.persist() ? "เบราว์เซอร์อนุญาตให้เก็บไฟล์เกมแล้ว" : "เบราว์เซอร์อาจลบไฟล์เมื่อพื้นที่เต็ม เกมจะโหลดไฟล์ที่ขาดให้ใหม่"; }
  catch (error) { storageResult.textContent = error.message; }
  finally { persist.disabled = false; }
});
gate.addEventListener("keydown", event => {
  if (event.key !== "Tab" || !gate.getClientRects().length) return;
  event.stopPropagation();
  const controls = [...gate.querySelectorAll("button:not(:disabled),summary,a[href]")].filter(el => el.getClientRects().length);
  const first = controls[0], last = controls.at(-1);
  if (!first || (event.shiftKey && (document.activeElement === first || !controls.includes(document.activeElement)))) {
    event.preventDefault(); (last || gate).focus();
  } else if (!event.shiftKey && (document.activeElement === last || !controls.includes(document.activeElement))) {
    event.preventDefault(); first.focus();
  }
});
window.addEventListener("offline", () => blockNetwork(new ContentError("NETWORK_REQUIRED", "อินเทอร์เน็ตขาดการเชื่อมต่อ การรบพักไว้จนซิงก์เซิร์ฟเวอร์สำเร็จ")));
window.addEventListener("online", () => { if (blocked) recover(); });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && managed && runtimeStarted && !recovery && !startup.signal.aborted && !launchFailed) {
    blockNetwork(new ContentError("RESUMING", "ตรวจเซิร์ฟเวอร์และซิงก์ข้อมูลก่อนกลับเข้าเกม…")); recover();
  }
});
navigator.serviceWorker?.addEventListener("message", event => {
  if (event.data?.type === "ZVT_CONTENT_INVALID" && managed) blockNetwork(new ContentError("CACHE_INCOMPLETE", "ชุดเนื้อหาในเครื่องไม่ครบ กรุณาโหลดใหม่เพื่อตรวจและดาวน์โหลดไฟล์ที่ขาด"));
});
function abortDepartingStartup() {
  if (development && startupComplete) return;
  if (managed) blockNetwork(new ContentError("RESUMING", "ตรวจเซิร์ฟเวอร์และซิงก์ข้อมูลก่อนกลับเข้าเกม…"));
  startup.abort();
}
window.addEventListener("beforeunload", abortDepartingStartup);
window.addEventListener("pagehide", abortDepartingStartup);
window.addEventListener("pageshow", event => { if (event.persisted && startup.signal.aborted) location.reload(); });

if (development) launchDevelopment();
else prepare();
