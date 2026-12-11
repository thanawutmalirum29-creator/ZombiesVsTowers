import { online, isOnlineMode, currentOnlinePlayer, exportLegacyData, PLAY_MODE_KEY } from "../services/onlineTransport.js";
import { confirmGameAction } from "./dialogs.js";

const providerScripts = new Map();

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

function loadProviderScript(src) {
  if (!providerScripts.has(src)) providerScripts.set(src, new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.defer = true;
    script.onload = resolve;
    script.onerror = () => { providerScripts.delete(src); script.remove(); reject(Error("โหลดระบบเข้าสู่บัญชีไม่สำเร็จ กรุณาลองอีกครั้ง")); };
    document.head.append(script);
  }));
  return providerScripts.get(src);
}

function panel(title) {
  styles();
  document.getElementById("accountPage")?.remove();
  const overlay = node("div", undefined, "overlay account-overlay");
  overlay.id = "accountPage";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "accountTitle");
  overlay.style.display = "grid";
  const body = node("section", undefined, "panel account-panel");
  const heading = node("h2", title);
  heading.id = "accountTitle";
  const status = node("p", "", "account-status");
  status.setAttribute("role", "status");
  body.append(heading, status);
  overlay.append(body);
  const previous = document.activeElement;
  // Startup precedes the game's ordinary dialog manager.
  overlay.addEventListener("keydown", event => {
    if (event.key !== "Tab") return;
    const controls = [...overlay.querySelectorAll("button:not(:disabled),a[href],input,iframe")].filter(el => !el.hidden && el.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (!first) { event.preventDefault(); return; }
    if (event.shiftKey && (!overlay.contains(document.activeElement) || document.activeElement === first)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (!overlay.contains(document.activeElement) || document.activeElement === last)) { event.preventDefault(); first.focus(); }
  });
  document.body.append(overlay);
  function close() {
    overlay.remove();
    if (previous?.isConnected && !previous.closest("[inert]")) previous.focus({ preventScroll: true });
  }
  function error(problem) {
    status.replaceChildren(node("span", problem?.message || "ทำรายการไม่สำเร็จ กรุณาลองอีกครั้ง"));
    if (problem?.status === 401 || problem?.code === "ACCOUNT_CHANGED") {
      status.append(button("โหลดหน้าเข้าสู่บัญชีอีกครั้ง", () => location.reload(), "btn-secondary"));
    }
    if (["LOGIN_DENIED", "BETA_ACCESS_REQUIRED"].includes(problem?.code) && typeof problem.details?.googleSubject === "string") {
      const label = node("span", "บัญชีนี้ยังไม่อยู่ในกลุ่มทดสอบ รหัสสำหรับแจ้งเจ้าของเกม:");
      const value = node("code", problem.details.googleSubject, "account-player-id");
      const copy = button("คัดลอกรหัสบัญชี Google", () => navigator.clipboard?.writeText(problem.details.googleSubject).catch(() => {}), "btn-secondary");
      status.append(label, value, copy);
    }
  }
  return { overlay, body, status, close, error };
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

async function showGoogleControls(view, onSignedIn) {
  if (!online.available()) { view.error(Error("ระบบบัญชีออนไลน์ยังไม่พร้อมให้บริการ")); return; }
  view.status.textContent = "กำลังเตรียมเข้าสู่บัญชี…";
  const area = node("div", undefined, "account-providers");
  view.body.append(area);
  let widgetId;
  let ended = false;
  try {
    await Promise.all([
      loadProviderScript("https://accounts.google.com/gsi/client"),
      loadProviderScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"),
    ]);
    if (!view.overlay.isConnected) return;
    const challenge = await online.loginNonce();
    if (!view.overlay.isConnected) return;
    const turnstileArea = node("div");
    const googleArea = node("div", undefined, "account-google");
    googleArea.hidden = true;
    area.append(turnstileArea, googleArea);
    let turnstileToken = null;
    google.accounts.id.initialize({
      client_id: online.config.googleClientId,
      nonce: challenge.nonce,
      auto_select: false,
      callback: async response => {
        if (ended || !view.overlay.isConnected || !turnstileToken) return;
        ended = true;
        googleArea.hidden = true;
        view.status.textContent = "กำลังตรวจสอบบัญชี…";
        try {
          await online.loginGoogle({ credential: response.credential, nonce: challenge.nonce,
            csrfToken: challenge.csrfToken, turnstileToken });
          if (widgetId !== undefined) turnstile.remove(widgetId);
          onSignedIn();
        } catch (problem) {
          if (widgetId !== undefined) turnstile.remove(widgetId);
          area.remove();
          view.error(problem);
          view.body.append(button("ลองเข้าสู่ระบบอีกครั้ง", event => {
            event.currentTarget.remove();
            void showGoogleControls(view, onSignedIn);
          }));
        }
      },
    });
    google.accounts.id.renderButton(googleArea, { theme: "outline", size: "large", text: "signin_with", locale: "th", width: 250 });
    widgetId = turnstile.render(turnstileArea, {
      sitekey: online.config.turnstileSiteKey,
      action: "login",
      size: "flexible",
      callback: token => { turnstileToken = token; googleArea.hidden = false; view.status.textContent = "เลือกบัญชี Google เพื่อเริ่มต้นหรือเล่นต่อ"; },
      "expired-callback": () => { turnstileToken = null; googleArea.hidden = true; view.status.textContent = "กรุณายืนยันตัวตนอีกครั้ง"; },
      "error-callback": () => { turnstileToken = null; googleArea.hidden = true; view.error(Error("ตรวจสอบการเข้าสู่ระบบไม่สำเร็จ กรุณาลองอีกครั้ง")); },
    });
    view.status.textContent = "ยืนยันตัวตน แล้วเลือกบัญชี Google";
  } catch (problem) {
    if (widgetId !== undefined) globalThis.turnstile?.remove(widgetId);
    area.remove();
    view.error(problem);
    view.body.append(button("ลองโหลดระบบเข้าสู่บัญชีอีกครั้ง", event => { event.currentTarget.remove(); void showGoogleControls(view, onSignedIn); }));
  }
}

function welcome({ startup = false, problem } = {}) {
  return new Promise(resolve => {
    const view = panel("Zombies vs Towers");
    view.body.append(node("p", "บัญชีออนไลน์เก็บความคืบหน้าแยกจากเซฟในเครื่อง ใช้บัญชี Google เดิมเมื่อเปลี่ยนอุปกรณ์"));
    view.body.append(node("p", "ช่วงทดสอบนี้เปิดระบบบัญชีและจัดการคลัง การต่อสู้ออนไลน์และอันดับยังไม่เปิด", "account-note"));
    if (problem) view.error(problem);
    const finish = () => { view.close(); if (startup) resolve(); else location.reload(); };
    const signIn = button("เข้าสู่ระบบด้วย Google", event => {
      event.currentTarget.disabled = true;
      void showGoogleControls(view, finish);
    });
    signIn.disabled = !online.available();
    view.body.append(signIn);
    if (problem || !online.available()) view.body.append(button("ตรวจสอบการเชื่อมต่ออีกครั้ง", async event => {
      event.currentTarget.disabled = true;
      try {
        await online.loadConfig();
        signIn.disabled = !online.available();
        if (!online.available()) throw Error("ระบบบัญชีออนไลน์ยังไม่เปิดให้บริการ");
        const session = await online.readSession();
        if (session.authenticated) { await online.enterOnline(); finish(); }
        else view.status.textContent = "เชื่อมต่อได้แล้ว กรุณาเข้าสู่ระบบด้วย Google";
      } catch (error) { view.error(error); }
      finally { event.currentTarget.disabled = false; }
    }, "btn-secondary"));
    view.body.append(button("เล่นเซฟในเครื่อง", () => {
      if (startup) online.chooseLegacy();
      else online.storage.setItem(PLAY_MODE_KEY, "legacy");
      finish();
    }, "btn-secondary"));
    view.body.append(button("ส่งออกเซฟเดิม", () => {
      try { downloadLegacySave(); view.status.textContent = "เตรียมไฟล์เซฟเดิมแล้ว"; }
      catch (error) { view.error(error); }
    }, "account-text-button"));
    const legal = node("p", undefined, "account-legal");
    const privacy = node("a", "ความเป็นส่วนตัว"); privacy.href = "/privacy.html"; privacy.target = "_blank"; privacy.rel = "noopener";
    const terms = node("a", "เงื่อนไขการใช้งาน"); terms.href = "/terms.html"; terms.target = "_blank"; terms.rel = "noopener";
    legal.append(privacy, document.createTextNode(" · "), terms);
    view.body.append(legal);
    signIn.focus({ preventScroll: true });
  });
}

export async function initializeAccount({ signal } = {}) {
  const preference = online.preference();
  let failure;
  try { await online.loadConfig({ signal }); }
  catch (error) { signal?.throwIfAborted(); failure = error; }
  signal?.throwIfAborted();
  if (preference === "online") {
    try {
      if (failure) throw failure;
      await online.enterOnline({ signal });
      return;
    } catch (error) {
      signal?.throwIfAborted();
      return welcome({ startup: true, problem: error });
    }
  }
  if (!online.available() || preference === "legacy") return;
  return welcome({ startup: true });
}

export function attachAccountControl() {
  if ((!online.config?.onlineEnabled && !isOnlineMode()) || document.getElementById("openAccountBtn")) return;
  const target = document.querySelector("#profilePage .profile-links");
  if (!target) return;
  const control = button(isOnlineMode() ? "บัญชีออนไลน์" : "เข้าสู่บัญชีออนไลน์", openAccountPage, "profile-link");
  control.id = "openAccountBtn";
  target.append(control);
}

export function openAccountPage() {
  if (!isOnlineMode() || !currentOnlinePlayer()) { void welcome(); return; }
  const view = panel("บัญชีออนไลน์");
  const player = currentOnlinePlayer();
  view.body.append(node("p", player.name));
  view.body.append(node("p", "Player ID"), node("code", player.id, "account-player-id"));
  view.body.append(node("p", "เซฟในเครื่องยังอยู่เดิม และไม่มีการนำทรัพยากรจากเซฟเดิมเข้าสู่บัญชีนี้", "account-note"));
  const action = (label, handler) => button(label, async event => {
    event.currentTarget.disabled = true;
    try { await handler(); }
    catch (error) { view.error(error); }
    finally { event.currentTarget.disabled = false; }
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
    location.reload();
  }));
  view.body.append(action("ออกจากระบบ", async () => { await online.logout(); location.reload(); }));
  view.body.append(action("ออกจากระบบทุกอุปกรณ์", async () => {
    if (!await confirmGameAction({ title: "ออกจากระบบทุกอุปกรณ์?", description: "ทุกอุปกรณ์ต้องเข้าสู่บัญชี Google ใหม่ก่อนเล่นต่อ", confirmLabel: "ออกจากระบบทุกอุปกรณ์" })) return;
    await online.logout(true); location.reload();
  }));
  view.body.append(action("ลบข้อมูลบัญชี", async () => {
    if (!await confirmGameAction({ title: "ลบข้อมูลบัญชีนี้?", description: "ข้อมูลบัญชีออนไลน์และความคืบหน้าจะถูกลบ กรุณาดาวน์โหลดข้อมูลก่อน เซฟในเครื่องไม่ถูกลบ", confirmLabel: "ยืนยันลบบัญชี" })) return;
    await online.deleteAccount(); location.reload();
  }));
  view.body.append(button("ปิด", view.close, "account-text-button"));
}
