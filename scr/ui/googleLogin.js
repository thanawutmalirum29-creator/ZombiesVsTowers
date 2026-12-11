import { online } from "../services/onlineTransport.js";

const scripts = new Map();

function abortable(promise, signal) {
  signal?.throwIfAborted();
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

// Shared by the two explicit provider choices; importing this module loads no
// SDK. A cancelled caller cannot initialize a provider after its script loads.
export function loadIdentityScript(src, { signal } = {}) {
  signal?.throwIfAborted();
  if (!scripts.has(src)) {
    const loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      function failed() {
        clearTimeout(timeout);
        script.onload = script.onerror = null;
        script.remove();
        scripts.delete(src);
        reject(Error("โหลดบริการเข้าสู่ระบบไม่สำเร็จ ตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง"));
      }
      const timeout = setTimeout(failed, 15000);
      script.src = src;
      script.async = true;
      script.onload = () => { clearTimeout(timeout); script.onload = script.onerror = null; resolve(); };
      script.onerror = failed;
      document.head.append(script);
    });
    scripts.set(src, loading);
  }
  return abortable(scripts.get(src), signal);
}

// Both SDKs finish through callbacks. Stop waiting if the player leaves the
// screen or the server-issued nonce expires while the account picker is open.
export function waitForProvider(signal, expiresAt, render) {
  signal.throwIfAborted();
  if (!Number.isSafeInteger(expiresAt)) throw Error("เซิร์ฟเวอร์ไม่ได้ส่งอายุคำขอเข้าสู่ระบบที่ถูกต้อง กรุณาลองใหม่");
  let timeout, cancel;
  return new Promise((resolve, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
    const remaining = expiresAt - online.serverNow();
    const expired = () => reject(Error("หมดเวลาการเข้าสู่ระบบ กรุณาเลือกวิธีเข้าสู่ระบบเพื่อเริ่มอีกครั้ง"));
    if (remaining <= 0) { expired(); return; }
    timeout = setTimeout(expired, remaining);
    render(value => { if (!signal.aborted) resolve(value); }, problem => { if (!signal.aborted) reject(problem); });
  }).finally(() => {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  });
}

export async function signInWithGoogle(host, status, signal) {
  if (!online.providerAvailable("google")) throw Error("ยังไม่ได้เปิดการเข้าสู่ระบบด้วย Google");
  status.textContent = "กำลังตรวจสอบบัญชีเดิม…";
  if (await online.resumeSession({ signal })) return;

  status.textContent = "กำลังเตรียมปุ่ม Google…";
  host.setAttribute("aria-label", "เลือกบัญชี Google");
  await loadIdentityScript("https://accounts.google.com/gsi/client", { signal });
  signal.throwIfAborted();
  const { nonce, csrfToken, expiresAt } = await online.loginNonce({ signal });
  signal.throwIfAborted();
  status.textContent = "เลือกบัญชี Google ที่ต้องการใช้เล่น";
  let widget;
  try {
    const credential = await waitForProvider(signal, expiresAt, (resolve, reject) => {
      const identity = globalThis.google?.accounts?.id;
      if (!identity) throw Error("โหลด Google ไม่ครบถ้วน กรุณาลองอีกครั้ง");
      identity.initialize({ client_id: online.config.googleClientId, nonce, auto_select: false,
        callback: response => typeof response?.credential === "string" && response.credential.length > 0
          ? resolve(response.credential) : reject(Error("ยังไม่ได้เลือกบัญชี Google")) });
      identity.renderButton(host, { theme: "outline", size: "large", text: "signin_with", locale: "th",
        width: Math.max(200, Math.min(400, host.clientWidth)) });
      host.focus({ preventScroll: true });
    });

    host.replaceChildren();
    host.setAttribute("aria-label", "ยืนยันผู้เล่น");
    status.textContent = "กำลังเข้าสู่บัญชี…";
    await loadIdentityScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", { signal });
    signal.throwIfAborted();
    const turnstileToken = await waitForProvider(signal, expiresAt, (resolve, reject) => {
      const retry = () => reject(Error("ยืนยันผู้เล่นไม่สำเร็จ กดเข้าสู่ระบบด้วย Google เพื่อลองอีกครั้ง"));
      widget = globalThis.turnstile.render(host, {
        sitekey: online.config.turnstileSiteKey, action: "login", appearance: "interaction-only",
        theme: "dark", language: "th", size: host.clientWidth < 300 ? "compact" : "flexible",
        retry: "never", "refresh-expired": "manual", "refresh-timeout": "manual",
        "before-interactive-callback": () => {
          if (!signal.aborted) status.textContent = "Cloudflare ขอให้ยืนยันว่าเป็นผู้เล่น กรุณาทำตามคำแนะนำในช่องยืนยัน";
        },
        callback: resolve, "expired-callback": retry, "timeout-callback": retry,
        "error-callback": () => { retry(); return true; },
      });
    });
    signal.throwIfAborted();
    status.textContent = "กำลังเปิดบัญชีผู้เล่น…";
    await online.loginGoogle({ credential, nonce, csrfToken, turnstileToken }, { signal });
  } finally {
    if (widget !== undefined) { try { globalThis.turnstile?.remove(widget); } catch { /* Closing must always finish. */ } }
    try { globalThis.google?.accounts?.id?.cancel?.(); } catch { /* A finished picker need not remain open. */ }
    host.replaceChildren();
  }
}
