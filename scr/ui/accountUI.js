import { online, isOnlineMode, currentOnlinePlayer, exportLegacyData, PLAY_MODE_KEY, localRuntimeAllowed } from "../services/onlineTransport.js";
import { confirmGameAction, dialogHeader } from "./dialogs.js";
import { icon } from "./gameIcons.js";
import { signInWithGoogle, loadIdentityScript, waitForProvider } from "./googleLogin.js";
import { applyAccountCosmetics, createCheckout, priceLabel } from "../services/commerce.js";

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
  if (!document.getElementById("commerceStyles")) {
    const commerce = document.createElement("link"); commerce.id = "commerceStyles"; commerce.rel = "stylesheet";
    commerce.href = new URL("../../assets/commerce.css", import.meta.url).href; document.head.append(commerce);
  }
  if (document.getElementById("accountStyles")) return;
  const link = document.createElement("link");
  link.id = "accountStyles";
  link.rel = "stylesheet";
  link.href = new URL("../../assets/account.css", import.meta.url).href;
  document.head.append(link);
}

function panel(body, overlayClass) {
  styles();
  activePanel?.close();
  const overlay = node("div", undefined, "overlay account-overlay " + overlayClass);
  overlay.id = "accountPage";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "accountTitle");
  overlay.style.display = "grid";
  body.querySelector("h2").id = "accountTitle";
  const status = body.querySelector(".account-status");
  status.setAttribute("role", "status");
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
  activePanel = { overlay, status, close, error, onClose: callback => closed ? callback() : cleanups.push(callback) };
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
        <h2>เข้าสู่เกม</h2>
        <p class="login-intro">เข้าสู่บัญชีเพื่อเล่นออนไลน์ ความคืบหน้าจะบันทึกบนเซิร์ฟเวอร์ เซฟเดิมยังเก็บไว้และส่งออกได้</p>
        <button class="login-github account-github" type="button" aria-describedby="loginAvailability" disabled>เข้าสู่ระบบด้วย GitHub</button>
        <div class="login-divider">หรือ</div>
        <button class="login-google" type="button" aria-describedby="loginAvailability" disabled><img width="20" height="20" alt="">เข้าสู่ระบบด้วย Google</button>
        <div class="account-status" role="status"></div>
        <div class="login-provider" role="group" hidden></div>
        <p class="login-availability" id="loginAvailability"></p>
        <button class="login-reconnect" type="button" hidden>ตรวจสอบการเชื่อมต่ออีกครั้ง</button>
      </div>
    </div>
    <footer class="login-footer"><a href="/privacy.html" target="_blank" rel="noopener">ความเป็นส่วนตัว</a><a href="/terms.html" target="_blank" rel="noopener">เงื่อนไขการใช้งาน</a></footer>`;
  const view = panel(shell, "account-entry"), controller = new AbortController();
  const { signal } = controller;
  const google = shell.querySelector(".login-google"), github = shell.querySelector(".login-github");
  const provider = shell.querySelector(".login-provider"), availability = shell.querySelector(".login-availability"), reconnect = shell.querySelector(".login-reconnect");
  let attempt = null, settled = false, checkingAvailability = false;
  function updateAvailability(canRetry = false) {
    const googleEnabled = online.providerAvailable("google"), githubEnabled = online.providerAvailable("github");
    google.hidden = false; google.disabled = !googleEnabled || Boolean(attempt) || checkingAvailability;
    github.hidden = false; github.disabled = !githubEnabled || Boolean(attempt) || checkingAvailability;
    if (!google.querySelector("img").hasAttribute("src"))
      google.querySelector("img").src = new URL("../../assets/art/google-g.png", import.meta.url).href;
    shell.querySelector(".login-divider").hidden = false;
    availability.textContent = online.available() && (githubEnabled || googleEnabled)
      ? (githubEnabled && !googleEnabled ? "เข้าออนไลน์ด้วย GitHub · Google ยังไม่พร้อมให้บริการบนเว็บไซต์นี้ กดตรวจสอบการเชื่อมต่ออีกครั้งเพื่อลองใหม่" : "ใช้ผู้ให้บริการและบัญชีเดิมเมื่อเปลี่ยนอุปกรณ์")
        + " · " + (online.config.features?.battles ? "ช่วงทดสอบออนไลน์" : "การต่อสู้ออนไลน์และอันดับยังไม่เปิด")
        + " · ยังไม่เปิดเชื่อมหรือรวมบัญชี"
      : online.available() ? "ยังไม่มีผู้ให้บริการเข้าสู่ระบบพร้อมใช้งาน กรุณาตรวจสอบอีกครั้ง"
        : "ระบบบัญชีออนไลน์ยังไม่พร้อมให้บริการ กรุณาตรวจสอบอีกครั้ง";
    if (!online.config) availability.textContent = "ยังเชื่อมต่อระบบบัญชีไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง";
    if (checkingAvailability) availability.textContent = "กำลังตรวจสอบการเชื่อมต่อและสถานะ Google…";
    else if (attempt) availability.textContent = "กำลังดำเนินการเข้าสู่ระบบ กรุณาทำขั้นตอนด้านล่างให้เสร็จหรือกดยกเลิก";
    reconnect.hidden = Boolean(attempt) || (!canRetry && !checkingAvailability && online.available() && googleEnabled);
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
      // Keep the old startup blocked until the verified document takes over.
    }
    startupSignal?.addEventListener("abort", abortStartup, { once: true });
    if (startupSignal?.aborted) { abortStartup(); return; }
    async function startProvider(name) {
      if (attempt || checkingAvailability || signal.aborted || !online.providerAvailable(name)) return;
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
        if (current.signal.aborted) view.status.textContent = "ยกเลิกแล้ว เลือกบัญชีเพื่อเข้าสู่ระบบอีกครั้งได้";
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
      if (attempt || checkingAvailability || signal.aborted) return;
      checkingAvailability = true; reconnect.disabled = true; updateAvailability(true);
      let retryRequired = false;
      try {
        await online.loadConfig({ signal });
        if (online.available() && await online.resumeSession({ signal })) { finish(true); return; }
        signal.throwIfAborted(); updateAvailability();
        view.status.textContent = online.available() ? "เชื่อมต่อได้แล้ว เลือกวิธีเข้าสู่บัญชีเพื่อเล่นต่อ" : "ระบบบัญชีออนไลน์ยังไม่เปิดให้บริการ";
      } catch (error) {
        if (!signal.aborted && view.overlay.isConnected) {
          if (error?.code === "CONTENT_RELOAD_REQUIRED") navigateOnline();
          else { retryRequired = true; view.error(error); }
        }
      } finally {
        checkingAvailability = false;
        if (!signal.aborted) { reconnect.disabled = false; updateAvailability(retryRequired); }
      }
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
    queueMicrotask(() => {
      if (!signal.aborted && !view.overlay.inert)
        ([github, google, reconnect].find(control => !control.hidden && !control.disabled) || shell.querySelector(".login-backup")).focus({ preventScroll: true });
    });
  });
}

export async function initializeAccount({ signal } = {}) {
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
  if (!failure && localRuntimeAllowed() && online.config?.environment === "development" && online.config.onlineEnabled === false) {
    return;
  }
  // Public startup routes through the server before game initialization, even
  // with a remembered local preference or an old #legacy link.
  if (online.mode !== "online") online.mode = "pending";
  if (githubReturn || githubPending) {
    try {
      if (failure) throw failure;
      if (githubExpired) throw Object.assign(Error("คำขอเข้าสู่ระบบหมดอายุหรือไม่ตรงกับเบราว์เซอร์นี้ กรุณาเริ่มใหม่"), { code: "LOGIN_EXPIRED", status: 401 });
      if (!githubReturn) throw Object.assign(Error("ยังไม่ได้เข้าสู่ระบบด้วย GitHub กรุณาเลือกบัญชีเพื่อลองอีกครั้ง"), { code: "OAUTH_CANCELLED" });
      await online.completeGithubLogin({ signal });
      return;
    } catch (error) {
      signal?.throwIfAborted();
      if (error?.code === "CONTENT_RELOAD_REQUIRED") { reloadOnlineContent(); return new Promise(() => {}); }
      return welcome({ startup: true, problem: error, signal });
    }
  }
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
  const player = currentOnlinePlayer();
  if (!isOnlineMode() || !player) { void welcome(); return; }
  const shell = node("section", undefined, "account-panel");
  shell.innerHTML = `
    ${dialogHeader("บัญชีออนไลน์", "closeAccountBtn")}
    <div class="account-status"></div>
    <div class="account-scroll">
      <div class="account-columns">
        <section class="account-overview" aria-labelledby="accountPlayerName">
          <div class="account-card">
            <div class="account-portrait corner-frame">
              <span class="account-caption">ชื่อผู้เล่น</span>
              <h3 id="accountPlayerName"></h3>
              <p class="account-provider" hidden></p>
            </div>
            <div class="account-id">
              <span class="account-caption" lang="en">Player ID</span>
              <code class="account-player-id" dir="ltr"></code>
              <button type="button" data-account-action="copy" aria-label="คัดลอก Player ID" title="คัดลอก Player ID"><span class="account-copy-icon" aria-hidden="true"></span></button>
            </div>
          </div>
          <div class="account-access">
            <h3>${icon("shield")}สิทธิ์บัญชี</h3>
            <p id="accountBattleAccess">กำลังตรวจสิทธิ์การต่อสู้ออนไลน์…</p>
            <p>ยังไม่เปิดให้เชื่อมผู้ให้บริการเพิ่มหรือรวมบัญชี</p>
          </div>
        </section>
        <div class="account-controls">
          <section aria-labelledby="accountDataTitle">
            <h3 id="accountDataTitle">เซฟและข้อมูล</h3>
            <div class="account-data-actions">
              <button type="button" data-account-action="recover"><span class="account-action-icon">${icon("timer")}</span>กู้คืนรายการที่รอยืนยัน</button>
              <button type="button" data-account-action="export"><span class="account-action-icon" aria-hidden="true"><span class="login-download">↓</span></span>ดาวน์โหลดข้อมูลบัญชี</button>
              <button type="button" data-account-action="export-legacy" aria-describedby="accountSaveNote"><span class="account-action-icon">${icon("home")}</span>ส่งออกเซฟเดิม</button>
              <button type="button" data-account-action="store">ร้านของตกแต่ง</button>
            </div>
            <p id="accountSaveNote">ความคืบหน้าและทรัพยากรในเครื่องเก็บแยกจากบัญชีออนไลน์</p>
          </section>
          <section aria-labelledby="accountSessionTitle">
            <h3 id="accountSessionTitle">การเข้าสู่ระบบ</h3>
            <div class="account-session-actions">
              <button type="button" data-account-action="logout">ออกจากระบบ</button>
              <button type="button" data-account-action="logout-all">ออกจากระบบทุกอุปกรณ์</button>
            </div>
          </section>
        </div>
      </div>
      <footer class="account-delete">
        <p id="accountDeleteNote">การลบบัญชีจะลบความคืบหน้าออนไลน์อย่างถาวร</p>
        <button type="button" data-account-action="delete" aria-describedby="accountDeleteNote">ลบข้อมูลบัญชี</button>
      </footer>
    </div>`;
  const view = panel(shell, "account-manage");
  const close = shell.querySelector("#closeAccountBtn");
  close.onclick = view.close;
  queueMicrotask(() => { if (view.overlay.isConnected && !view.overlay.inert) close.focus({ preventScroll: true }); });

  const playerName = shell.querySelector("#accountPlayerName");
  const provider = shell.querySelector(".account-provider");
  const playerId = shell.querySelector(".account-player-id");
  function showPlayer({ name, id, providers }) {
    playerName.textContent = name;
    playerId.textContent = id;
    const names = (providers ?? []).map(value => value === "github" ? "GitHub" : value === "google" ? "Google" : value);
    provider.hidden = !names.length;
    provider.textContent = names.length ? "เข้าสู่ระบบด้วย " + names.join(", ") : "";
  }
  showPlayer(player);
  const cosmeticsCheck = new AbortController();
  view.onClose(() => cosmeticsCheck.abort());
  void online.request("/api/commerce/account", { signal: cosmeticsCheck.signal }).then(data => {
    if (view.overlay.isConnected && currentOnlinePlayer()?.id === player.id) applyAccountCosmetics(shell.querySelector(".account-card"), data);
  }).catch(() => { /* Optional cosmetic lookup cannot block account controls. */ });
  const battleNote = shell.querySelector("#accountBattleAccess");
  const sessionCheck = new AbortController();
  view.onClose(() => sessionCheck.abort());
  void online.readSession({ signal: sessionCheck.signal }).then(session => {
    if (!view.overlay.isConnected) return;
    if (!session.authenticated) { view.close(); void welcome({ problem: Object.assign(Error("หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่บัญชีเดิมอีกครั้ง"), { status: 401 }) }); }
    else {
      showPlayer(session.player);
      const access = session.battleAccess;
      battleNote.textContent = online.config?.environment === "staging" && access?.scope === "staging-canary-v1" && access.canStart === true
        ? "บัญชีนี้ได้รับสิทธิ์ทดสอบแคมเปญ Staging ชั่วคราว รางวัลบันทึกจริงเฉพาะบัญชี Staging ไม่มีอันดับและไม่มีการย้ายทรัพยากรไป Production การต่อสู้สำหรับผู้เล่นทั่วไปยังปิดอยู่"
        : online.config?.features?.battles ? "การต่อสู้ออนไลน์เปิดตามสิทธิ์บัญชี" : "การต่อสู้ออนไลน์และอันดับสำหรับผู้เล่นทั่วไปยังไม่เปิด";
    }
  }).catch(problem => {
    if (!view.overlay.isConnected) return;
    battleNote.textContent = "ยังตรวจสอบสิทธิ์การต่อสู้ไม่ได้";
    view.error(problem);
  });

  function bindAction(name, handler, confirmation) {
    const control = shell.querySelector(`[data-account-action="${name}"]`);
    control.onclick = async () => {
      if (confirmation) {
        control.focus({ preventScroll: true });
        if (!await confirmGameAction(confirmation)) return;
      }
      if (!view.overlay.isConnected) return;
      control.disabled = true;
      try { await handler(); }
      catch (error) { view.error(error); }
      finally { control.disabled = false; }
    };
  }
  bindAction("store", openCommercePage);
  bindAction("copy", async () => {
    try { await navigator.clipboard.writeText(playerId.textContent); }
    catch { throw Error("คัดลอก Player ID ไม่สำเร็จ กรุณาตรวจสอบสิทธิ์คลิปบอร์ดของเบราว์เซอร์"); }
    view.status.textContent = "คัดลอก Player ID แล้ว";
  });
  bindAction("recover", async () => {
    await online.recoverPending();
    await online.invoke("getState");
    view.status.textContent = "อัปเดตสถานะบัญชีล่าสุดแล้ว";
  });
  bindAction("export", async () => {
    downloadJson(await online.exportAccount(), "ZombiesVsTowers-account.json");
    view.status.textContent = "เตรียมไฟล์ข้อมูลบัญชีแล้ว";
  });
  bindAction("export-legacy", () => {
    downloadLegacySave();
    view.status.textContent = "เตรียมไฟล์เซฟเดิมแล้ว";
  });
  bindAction("logout", async () => { await online.logout(); location.reload(); });
  bindAction("logout-all", async () => {
    await online.logout(true); location.reload();
  }, { title: "ออกจากระบบทุกอุปกรณ์?", description: "ทุกอุปกรณ์ต้องเข้าสู่ผู้ให้บริการและบัญชีเดิมใหม่ก่อนเล่นต่อ", confirmLabel: "ออกจากระบบทุกอุปกรณ์" });
  bindAction("delete", async () => {
    await online.deleteAccount(); location.reload();
  }, { title: "ลบข้อมูลบัญชีนี้?", description: "ข้อมูลบัญชีออนไลน์และความคืบหน้าจะถูกลบ กรุณาดาวน์โหลดข้อมูลก่อน เซฟในเครื่องไม่ถูกลบ", confirmLabel: "ยืนยันลบบัญชี" });
}

export async function openCommercePage() {
  if (!isOnlineMode() || !currentOnlinePlayer()) return openAccountPage();
  const storePlayerId = currentOnlinePlayer().id;
  const requireStoreOwner = () => { if (currentOnlinePlayer()?.id !== storePlayerId) throw Object.assign(Error("บัญชีเปลี่ยนแล้ว กรุณาเปิดร้านใหม่"), { code: "ACCOUNT_CHANGED" }); };
  const shell = node("section", undefined, "panel commerce-store");
  const heading = node("header"), back = button("กลับบัญชี", () => { activePanel?.close(); openAccountPage(); }, "btn-secondary");
  heading.append(node("h2", "ร้านของตกแต่ง"), back);
  const note = node("p", "ของตกแต่งใช้กับการ์ดบัญชี ไม่มีผลต่อความแข็งแกร่ง รางวัล หรืออันดับ", "commerce-note");
  const grid = node("div", undefined, "commerce-grid");
  const status = node("p", "กำลังตรวจสินค้ากับบัญชี…", "account-status");
  shell.append(heading, note, grid, status);
  const view = panel(shell, "commerce-overlay"), controller = new AbortController();
  view.onClose(() => controller.abort());
  queueMicrotask(() => back.focus({ preventScroll: true }));
  async function refresh() {
    requireStoreOwner();
    const data = await online.request("/api/commerce/account", { signal: controller.signal });
    requireStoreOwner();
    if (!view.overlay.isConnected) return;
    grid.replaceChildren();
    status.textContent = data.checkoutReady ? "ชำระเงินผ่าน Stripe สิทธิ์เข้าบัญชีเมื่อเซิร์ฟเวอร์ตรวจสอบการชำระเงินแล้ว"
      : "กำลังเตรียมเปิดร้าน ยังไม่มีการเรียกเก็บเงิน ดูตัวอย่างของตกแต่งได้ที่นี่";
    const owned = new Set(data.entitlements.filter(item => item.status === "active").map(item => item.product_id));
    for (const product of data.products) {
      const item = node("article", undefined, "commerce-product");
      const preview = node("div", product.kind === "badge" ? "★ ผู้สนับสนุน" : currentOnlinePlayer()?.name || "Player", "commerce-preview");
      preview.dataset.preview = product.preview;
      item.append(preview, node("h3", product.name), node("p", product.description));
      const has = owned.has(product.id), selected = data.selected[product.kind] === product.id;
      item.append(node("p", has ? "มีในบัญชีแล้ว" : priceLabel(product.price), has ? "commerce-owned" : ""));
      const action = button(has ? (selected ? "ถอดของตกแต่ง" : "ใช้ของตกแต่งนี้") : product.available ? "ซื้อ " + priceLabel(product.price) : "เตรียมเปิดจำหน่าย", async () => {
        action.disabled = true;
        try {
          requireStoreOwner();
          if (has) {
            await online.request("/api/commerce/equip", { body: { slot: product.kind, productId: selected ? null : product.id }, signal: controller.signal });
            await refresh();
          } else {
            const approved = await confirmGameAction({ title: "ซื้อ" + product.name + "?", description: priceLabel(product.price) + " · ของตกแต่งสำหรับบัญชีนี้ ใช้ได้ถาวร ไม่มีผลต่อการต่อสู้", confirmLabel: "ไปชำระเงิน" });
            if (!approved || !view.overlay.isConnected) return;
            requireStoreOwner();
            const intent = await createCheckout(online, product.id);
            requireStoreOwner();
            if (!view.overlay.isConnected) return;
            if (intent.checkoutUrl && intent.playerId === storePlayerId) location.assign(intent.checkoutUrl);
            else { await refresh(); status.textContent = intent.status === "fulfilled" ? "สิทธิ์สินค้าบันทึกในบัญชีแล้ว" : "รายการเดิมสิ้นสุดแล้ว กรุณาตรวจบัญชีก่อนเริ่มรายการใหม่"; }
          }
        } catch (error) { if (!controller.signal.aborted) view.error(error); }
        finally { action.disabled = !has && !product.available; }
      });
      action.disabled = !has && !product.available;
      item.append(action); grid.append(item);
    }
  }
  try { await refresh(); } catch (error) { if (!controller.signal.aborted) view.error(error); }
}
