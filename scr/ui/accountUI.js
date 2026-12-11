import { online, isOnlineMode, currentOnlinePlayer, exportLegacyData, PLAY_MODE_KEY } from "../services/onlineTransport.js";
import { confirmGameAction } from "./dialogs.js";
import { signInWithGoogle, loadIdentityScript, waitForProvider } from "./googleLogin.js";

let activePanel;
const GITHUB_PENDING = "tvz_github_login_pending";

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function button(text, handler, className = "btn-primary") {
  const control = node("button", text, className);
  control.type = "button";
  control.onclick = handler;
  return control;
}

function styles() {
  if (document.getElementById("accountStyles")) return;
  const link = document.createElement("link");
  link.id = "accountStyles";
  link.rel = "stylesheet";
  link.href = new URL("../../assets/account.css", import.meta.url).href;
  document.head.append(link);
}

function panel(title, layout) {
  styles();
  activePanel?.close();
  const overlay = node("div", undefined, layout ? "overlay account-overlay account-entry" : "overlay account-overlay");
  overlay.id = "accountPage";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "accountTitle");
  overlay.style.display = "grid";
  const body = layout || node("section", undefined, "panel account-panel");
  const heading = body.querySelector("h2") || node("h2");
  heading.textContent = title;
  heading.id = "accountTitle";
  const status = body.querySelector(".account-status") || node("div", "", "account-status");
  status.setAttribute("role", "status");
  if (!layout) body.append(heading, status);
  overlay.append(body);
  const previous = document.activeElement;
  const cleanups = [];
  // Startup precedes the game's ordinary dialog manager.
  overlay.addEventListener("keydown", event => {
    if (event.key !== "Tab" || overlay.inert) return;
    event.stopPropagation();
    const controls = [...overlay.querySelectorAll("button:not(:disabled),a[href],input,iframe")].filter(el => !el.hidden && el.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (!first) { event.preventDefault(); return; }
    if (event.shiftKey && (!overlay.contains(document.activeElement) || document.activeElement === first)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (!overlay.contains(document.activeElement) || document.activeElement === last)) { event.preventDefault(); first.focus(); }
  });
  document.body.append(overlay);
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    for (const cleanup of cleanups.splice(0)) { try { cleanup(); } catch { /* The panel can always close. */ } }
    overlay.remove();
    if (activePanel?.overlay === overlay) activePanel = null;
    // Let the game's dialog observer clear the background's inert state first.
    queueMicrotask(() => {
      if (!activePanel && previous?.isConnected && !previous.closest("[inert]")) previous.focus({ preventScroll: true });
    });
  }
  function error(problem) {
    status.replaceChildren(node("span", problem?.message || "ทำรายการไม่สำเร็จ กรุณาลองอีกครั้ง"));
    if (problem?.status === 401 || problem?.code === "ACCOUNT_CHANGED") {
      status.append(button("โหลดหน้าเข้าสู่บัญชีอีกครั้ง", () => location.reload(), "btn-secondary"));
    }
    const identity = typeof problem?.details?.identity === "string" ? problem.details.identity
      : typeof problem?.details?.googleSubject === "string" ? "google:" + problem.details.googleSubject : null;
    if (["LOGIN_DENIED", "BETA_ACCESS_REQUIRED"].includes(problem?.code) && identity) {
      const label = node("span", "บัญชีนี้ยังไม่อยู่ในกลุ่มทดสอบ รหัสสำหรับแจ้งเจ้าของเกม:");
      const value = node("code", identity, "account-player-id");
      const copy = button("คัดลอกรหัสบัญชี", () => navigator.clipboard?.writeText(identity).catch(() => {}), "btn-secondary");
      status.append(label, value, copy);
    }
  }
  activePanel = { overlay, body, status, close, error, onClose: callback => closed ? callback() : cleanups.push(callback) };
  return activePanel;
}

function reloadOnlineContent() {
  online.storage.setItem(PLAY_MODE_KEY, "online");
  if (window.zvtContent?.requestOnline) window.zvtContent.requestOnline();
  else location.assign("/#alpha");
}

function downloadJson(data, filename) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadLegacySave() {
  downloadJson(exportLegacyData(), "ZombiesVsTowers-legacy-save.json");
}

async function signInWithGithub(host, status, signal) {
  if (!online.providerAvailable("github")) throw Error("ยังไม่ได้เปิดการเข้าสู่ระบบด้วย GitHub");
  status.textContent = "กำลังตรวจสอบบัญชีเดิม…";
  if (await online.resumeSession({ signal })) return null;
  status.textContent = "ยืนยันว่าเป็นผู้เล่นจริง แล้วดำเนินการด้วย GitHub";
  await loadIdentityScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", { signal });
  signal.throwIfAborted();
  const challenge = node("div"), proceed = button("ดำเนินการด้วย GitHub", () => {}, "account-github");
  proceed.disabled = true; host.append(challenge, proceed);
  let widget, token = null;
  try {
    const proof = await waitForProvider(signal, Math.floor(online.serverNow()) + 300000, (resolve, reject) => {
      proceed.onclick = () => { if (token && !signal.aborted) { proceed.disabled = true; resolve(token); } };
      widget = globalThis.turnstile.render(challenge, {
        sitekey: online.config.turnstileSiteKey, action: "login", appearance: "interaction-only",
        size: host.clientWidth < 300 ? "compact" : "flexible", retry: "never", "refresh-expired": "manual", "refresh-timeout": "manual",
        callback: value => { if (!signal.aborted) { token = value; proceed.disabled = false; status.textContent = "พร้อมเข้าสู่ GitHub เพื่อเลือกบัญชีของคุณ"; } },
        "expired-callback": () => reject(Error("การยืนยันหมดอายุ กรุณาเริ่มเข้าสู่ GitHub อีกครั้ง")),
        "timeout-callback": () => reject(Error("หมดเวลายืนยันผู้เล่น กรุณาเริ่มเข้าสู่ GitHub อีกครั้ง")),
        "error-callback": () => { reject(Error("ยืนยันผู้เล่นไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่")); return true; },
      });
    });
    signal.throwIfAborted();
    status.textContent = "กำลังเตรียมหน้าเข้าสู่ระบบ GitHub…";
    return await online.beginGithubLogin(proof, { signal });
  } finally {
    if (widget !== undefined) { try { globalThis.turnstile?.remove(widget); } catch { /* Closing must finish. */ } }
    host.replaceChildren();
  }
}

function welcome({ startup = false, problem, signal: startupSignal } = {}) {
  const shell = node("section", undefined, "login-shell");
  shell.innerHTML = `
    <header class="login-bar">
      <div class="login-brand" aria-label="Deadgrid Arcade">
        <span class="brand-mark"><i class="ico i-skull" aria-hidden="true"></i></span>
        <span class="wordmark-type">DEADGRID<small>ARCADE</small></span>
      </div>
      <button class="login-backup" type="button"><span class="login-download" aria-hidden="true">↓</span>ส่งออกเซฟเดิม</button>
    </header>
    <div class="login-card">
      <div class="login-poster">
        <div class="login-poster-title" lang="en" aria-label="Zombies vs Towers"><span>ZOMBIES</span><span><em>VS</em> TOWERS</span></div>
        <span class="login-location"><i class="ico i-pin" aria-hidden="true"></i>ฐานป่าสน</span>
      </div>
      <div class="login-options">
        <span class="login-emblem" aria-hidden="true"><i class="ico i-shield"></i></span>
        <h2></h2>
        <p class="login-intro">เลือกวิธีเล่นต่อ ความคืบหน้าในเครื่องและบัญชีออนไลน์จะแยกกัน</p>
        <button class="login-local" type="button"><i class="ico i-play" aria-hidden="true"></i>เล่นเซฟในเครื่อง<i class="ico i-arrow" aria-hidden="true"></i></button>
        <div class="login-divider">หรือ</div>
        <button class="login-google" type="button" aria-describedby="loginAvailability" hidden><img width="20" height="20" alt="">เข้าสู่ระบบด้วย Google</button>
        <button class="login-github account-github" type="button" aria-describedby="loginAvailability" hidden>เข้าสู่ระบบด้วย GitHub</button>
        <div class="account-status" role="status"></div>
        <div class="login-provider" role="group" hidden></div>
        <p class="login-availability" id="loginAvailability"></p>
        <button class="login-reconnect" type="button" hidden>ตรวจสอบการเชื่อมต่ออีกครั้ง</button>
      </div>
    </div>
    <footer class="login-footer"><a href="/privacy.html" target="_blank" rel="noopener">ความเป็นส่วนตัว</a><a href="/terms.html" target="_blank" rel="noopener">เงื่อนไขการใช้งาน</a></footer>`;
  const view = panel("เข้าสู่เกม", shell), controller = new AbortController();
  const { signal } = controller;
  const local = shell.querySelector(".login-local"), google = shell.querySelector(".login-google"), github = shell.querySelector(".login-github");
  const provider = shell.querySelector(".login-provider"), availability = shell.querySelector(".login-availability"), reconnect = shell.querySelector(".login-reconnect");
  let attempt = null, settled = false;
  function updateAvailability(canRetry = false) {
    const googleEnabled = online.providerAvailable("google"), githubEnabled = online.providerAvailable("github");
    google.hidden = !googleEnabled || Boolean(attempt); google.disabled = !googleEnabled;
    github.hidden = !githubEnabled || Boolean(attempt); github.disabled = !githubEnabled;
    if (googleEnabled && !google.querySelector("img").hasAttribute("src"))
      google.querySelector("img").src = new URL("../../assets/art/google-g.png", import.meta.url).href;
    shell.querySelector(".login-divider").hidden = !googleEnabled && !githubEnabled;
    availability.textContent = online.available()
      ? (githubEnabled && !googleEnabled ? "เข้าออนไลน์ด้วย GitHub · Google ยังไม่เปิดให้บริการ" : "ใช้ผู้ให้บริการและบัญชีเดิมเมื่อเปลี่ยนอุปกรณ์")
        + " · " + (online.config.features?.battles ? "ช่วงทดสอบออนไลน์" : "การต่อสู้ออนไลน์และอันดับยังไม่เปิด")
        + " · ยังไม่เปิดเชื่อมหรือรวมบัญชี"
      : "ระบบบัญชีออนไลน์ยังไม่เปิด เล่นเซฟในเครื่องได้ทันที";
    if (!online.config) availability.textContent = "ยังเชื่อมต่อระบบบัญชีไม่ได้ ลองอีกครั้งหรือเล่นเซฟในเครื่อง";
    reconnect.hidden = Boolean(attempt) || (!canRetry && (online.available() || online.config?.onlineEnabled === false));
  }
  view.onClose(() => controller.abort());
  updateAvailability(Boolean(problem && problem.code !== "SESSION_REQUIRED"));
  if (problem?.code === "SESSION_REQUIRED") view.status.textContent = "เซสชันเดิมหมดอายุ เลือกบัญชีเพื่อเล่นต่อ";
  else if (problem) view.error(problem);

  return new Promise((resolve, reject) => {
    const detachStartup = () => startupSignal?.removeEventListener("abort", abortStartup);
    const abortStartup = () => {
      if (settled) return;
      settled = true; detachStartup(); controller.abort(startupSignal.reason); view.close(); reject(startupSignal.reason);
    };
    function finish(reload = false) {
      if (settled) return;
      settled = true; detachStartup(); controller.abort(); view.close(); resolve();
      if (reload && !startup) location.reload();
    }
    function navigateOnline() {
      settled = true; detachStartup(); controller.abort(); view.close(); reloadOnlineContent();
      // The old startup must not continue into Legacy state during navigation.
    }
    startupSignal?.addEventListener("abort", abortStartup, { once: true });
    if (startupSignal?.aborted) { abortStartup(); return; }
    local.onclick = () => {
      try {
        if (startup) online.chooseLegacy(); else online.storage.setItem(PLAY_MODE_KEY, "legacy");
        finish(!window.zvtContent?.chooseLegacy);
        if (window.zvtContent?.chooseLegacy) window.zvtContent.chooseLegacy();
      } catch (error) { if (!signal.aborted) view.error(error); }
    };
    async function startProvider(name) {
      if (attempt || signal.aborted || !online.providerAvailable(name)) return;
      const current = new AbortController(); attempt = current;
      const cancel = () => current.abort(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
      const host = node("div", undefined, "account-providers"); host.tabIndex = -1;
      const change = button("ยกเลิกการเข้าสู่ระบบ", () => current.abort(), "login-reconnect");
      provider.replaceChildren(host, change); provider.hidden = false; updateAvailability();
      try {
        const result = name === "google" ? await signInWithGoogle(host, view.status, current.signal)
          : await signInWithGithub(host, view.status, current.signal);
        current.signal.throwIfAborted();
        if (name === "github" && result) {
          try { sessionStorage.setItem(GITHUB_PENDING, "true"); } catch { /* No credential is stored. */ }
          settled = true; detachStartup(); controller.abort(); view.close(); location.assign(result.authorizationUrl);
        } else finish(true);
      } catch (error) {
        if (signal.aborted || !view.overlay.isConnected) return;
        if (current.signal.aborted) view.status.textContent = "ยกเลิกแล้ว เลือกวิธีเล่นต่อได้";
        else if (error?.code === "CONTENT_RELOAD_REQUIRED") { navigateOnline(); return; }
        else view.error(error);
      } finally {
        current.abort(); signal.removeEventListener("abort", cancel);
        if (attempt === current) {
          attempt = null;
          if (!signal.aborted && view.overlay.isConnected) {
            provider.replaceChildren(); provider.hidden = true; updateAvailability();
            (name === "google" ? google : github).focus({ preventScroll: true });
          }
        }
      }
    }
    google.onclick = () => { void startProvider("google"); };
    github.onclick = () => { void startProvider("github"); };
    reconnect.onclick = async () => {
      reconnect.disabled = true; google.disabled = github.disabled = true;
      let retryRequired = false;
      try {
        await online.loadConfig({ signal });
        if (online.available() && online.preference() === "online" && await online.resumeSession({ signal })) { finish(true); return; }
        signal.throwIfAborted(); updateAvailability();
        view.status.textContent = online.available() ? "เชื่อมต่อได้แล้ว เลือกวิธีเข้าสู่บัญชีเพื่อเล่นต่อ" : "ระบบบัญชีออนไลน์ยังไม่เปิดให้บริการ";
      } catch (error) {
        if (!signal.aborted && view.overlay.isConnected) {
          if (error?.code === "CONTENT_RELOAD_REQUIRED") navigateOnline();
          else { retryRequired = true; view.error(error); }
        }
      } finally { if (!signal.aborted) { reconnect.disabled = false; updateAvailability(retryRequired); } }
    };
    shell.querySelector(".login-backup").onclick = () => {
      try { downloadLegacySave(); view.status.textContent = "เตรียมไฟล์เซฟเดิมแล้ว"; } catch (error) { view.error(error); }
    };
    if (!startup) {
      const close = button("×", () => finish(), "login-close"); close.setAttribute("aria-label", "ปิด");
      shell.querySelector(".login-bar").append(close);
      view.overlay.addEventListener("keydown", event => {
        if (event.key === "Escape" && !view.overlay.inert) { event.preventDefault(); event.stopPropagation(); finish(); }
      });
    }
    // The regular dialog manager records the opener in its mutation observer.
    queueMicrotask(() => { if (!signal.aborted && !view.overlay.inert) local.focus({ preventScroll: true }); });
  });
}

export async function initializeAccount({ signal } = {}) {
  const preference = online.preference();
  const address = new URL(location.href);
  const githubReturn = address.searchParams.get("auth") === "github";
  const githubExpired = githubReturn && address.searchParams.get("result") === "expired";
  let githubPending = false;
  try { githubPending = sessionStorage.getItem(GITHUB_PENDING) === "true"; sessionStorage.removeItem(GITHUB_PENDING); } catch { /* Optional navigation marker only. */ }
  if (githubReturn) {
    address.searchParams.delete("auth"); address.searchParams.delete("result");
    history.replaceState(history.state, "", address.pathname + address.search + address.hash);
  }
  let failure;
  try { await online.loadConfig({ signal }); }
  catch (error) { signal?.throwIfAborted(); failure = error; }
  signal?.throwIfAborted();
  if (githubReturn || githubPending) {
    try {
      if (failure) throw failure;
      if (githubExpired) throw Object.assign(Error("คำขอเข้าสู่ระบบหมดอายุหรือไม่ตรงกับเบราว์เซอร์นี้ กรุณาเริ่มใหม่"), { code: "LOGIN_EXPIRED", status: 401 });
      if (!githubReturn) throw Object.assign(Error("ยังไม่ได้เข้าสู่ระบบด้วย GitHub คุณสามารถลองใหม่หรือเลือกเซฟในเครื่อง"), { code: "OAUTH_CANCELLED" });
      await online.completeGithubLogin({ signal });
      return;
    } catch (error) {
      signal?.throwIfAborted();
      if (error?.code === "CONTENT_RELOAD_REQUIRED") { reloadOnlineContent(); return new Promise(() => {}); }
      return welcome({ startup: true, problem: error, signal });
    }
  }
  if (preference === "online") {
    try {
      if (failure) throw failure;
      await online.enterOnline({ signal });
      return;
    } catch (error) {
      signal?.throwIfAborted();
      if (error?.code === "CONTENT_RELOAD_REQUIRED") { reloadOnlineContent(); return new Promise(() => {}); }
      return welcome({ startup: true, problem: error, signal });
    }
  }
  if (!online.available() || preference === "legacy") return;
  return welcome({ startup: true, signal });
}

export function attachAccountControl() {
  if (document.getElementById("openAccountBtn")) return;
  const back = document.getElementById("closeProfileBtn");
  if (!back) return;
  const control = button(isOnlineMode() ? "บัญชีออนไลน์" : "บัญชีผู้เล่น", openAccountPage, "back-button");
  control.id = "openAccountBtn"; control.setAttribute("aria-haspopup", "dialog");
  back.before(control);
}

export function openAccountPage(event) {
  if (document.getElementById("accountPage")) return;
  event?.currentTarget?.focus({ preventScroll: true });
  if (!isOnlineMode() || !currentOnlinePlayer()) { void welcome(); return; }
  const view = panel("บัญชีออนไลน์");
  const sessionCheck = new AbortController();
  view.onClose(() => sessionCheck.abort());
  const player = currentOnlinePlayer();
  const playerName = node("p", player.name);
  view.body.append(playerName);
  view.body.append(node("p", "Player ID"), node("code", player.id, "account-player-id"));
  view.body.append(node("p", "เซฟในเครื่องยังอยู่เดิม และไม่มีการนำทรัพยากรจากเซฟเดิมเข้าสู่บัญชีนี้", "account-note"));
  if (player.providers?.length) view.body.append(node("p", "บัญชีที่ใช้เข้าสู่ระบบ: " + player.providers.map(value => value === "github" ? "GitHub" : "Google").join(", "), "account-note"));
  view.body.append(node("p", "รุ่นนี้ยังไม่เปิดเชื่อมผู้ให้บริการเพิ่มหรือรวมบัญชี", "account-note"));
  const battleNote = node("p", "กำลังตรวจสิทธิ์การต่อสู้ออนไลน์…", "account-note");
  battleNote.id = "accountBattleAccess";
  view.body.append(battleNote);
  void online.readSession({ signal: sessionCheck.signal }).then(session => {
    if (!view.overlay.isConnected) return;
    if (!session.authenticated) { view.close(); void welcome({ problem: Object.assign(Error("หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่บัญชีเดิมอีกครั้ง"), { status: 401 }) }); }
    else {
      playerName.textContent = session.player.name;
      const access = session.battleAccess;
      battleNote.textContent = online.config?.environment === "staging" && access?.scope === "staging-canary-v1" && access.canStart === true
        ? "บัญชีนี้ได้รับสิทธิ์ทดสอบแคมเปญ Staging ชั่วคราว รางวัลบันทึกจริงเฉพาะบัญชี Staging ไม่มีอันดับและไม่มีการย้ายทรัพยากรไป Production การต่อสู้สำหรับผู้เล่นทั่วไปยังปิดอยู่"
        : online.config?.features?.battles ? "การต่อสู้ออนไลน์เปิดตามสิทธิ์บัญชี" : "การต่อสู้ออนไลน์และอันดับสำหรับผู้เล่นทั่วไปยังไม่เปิด";
    }
  }).catch(problem => { if (view.overlay.isConnected) view.error(problem); });
  const action = (label, handler) => button(label, async event => {
    const control = event.currentTarget;
    control.disabled = true;
    try { await handler(); }
    catch (error) { view.error(error); }
    finally { control.disabled = false; }
  }, "btn-secondary");
  view.body.append(action("กู้คืนรายการที่รอยืนยัน", async () => {
    await online.recoverPending();
    await online.invoke("getState");
    view.status.textContent = "อัปเดตสถานะบัญชีล่าสุดแล้ว";
  }));
  view.body.append(action("ดาวน์โหลดข้อมูลบัญชี", async () => downloadJson(await online.exportAccount(), "ZombiesVsTowers-account.json")));
  view.body.append(action("กลับไปเล่นเซฟในเครื่อง", async () => {
    if (!await confirmGameAction({ title: "กลับไปเล่นเซฟในเครื่อง?", description: "เกมจะโหลดใหม่และเปิดเซฟเดิม ความคืบหน้าบัญชีออนไลน์ยังอยู่บนเซิร์ฟเวอร์", confirmLabel: "เปิดเซฟในเครื่อง" })) return;
    // Keep the current runtime online until navigation ends: pagehide must not
    // accidentally flush an online play-time delta into the legacy campaign.
    online.storage.setItem(PLAY_MODE_KEY, "legacy");
    if (window.zvtContent?.chooseLegacy) window.zvtContent.chooseLegacy(); else location.reload();
  }));
  view.body.append(action("ออกจากระบบ", async () => { await online.logout(); location.reload(); }));
  view.body.append(action("ออกจากระบบทุกอุปกรณ์", async () => {
    if (!await confirmGameAction({ title: "ออกจากระบบทุกอุปกรณ์?", description: "ทุกอุปกรณ์ต้องเข้าสู่ผู้ให้บริการและบัญชีเดิมใหม่ก่อนเล่นต่อ", confirmLabel: "ออกจากระบบทุกอุปกรณ์" })) return;
    await online.logout(true); location.reload();
  }));
  view.body.append(action("ลบข้อมูลบัญชี", async () => {
    if (!await confirmGameAction({ title: "ลบข้อมูลบัญชีนี้?", description: "ข้อมูลบัญชีออนไลน์และความคืบหน้าจะถูกลบ กรุณาดาวน์โหลดข้อมูลก่อน เซฟในเครื่องไม่ถูกลบ", confirmLabel: "ยืนยันลบบัญชี" })) return;
    await online.deleteAccount(); location.reload();
  }));
  view.body.append(button("ปิด", view.close, "account-text-button"));
}
