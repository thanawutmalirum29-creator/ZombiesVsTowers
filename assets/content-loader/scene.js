import { ContentError } from "./core.js";

function decodeURL(url) {
  const image = new Image();
  image.src = url;
  return image.decode();
}

// Use the art the runtime actually assigned (including the player's map/skin).
// Visibility is held by the shell, so the destination still has its real layout.
async function decodeScene(root, background, signal, extra = []) {
  signal.throwIfAborted();
  const picture = background && getComputedStyle(background).backgroundImage;
  const urls = [...(picture || "").matchAll(/url\(["']?([^"')]+)["']?\)/g)].map(match => match[1]);
  const images = [...root.querySelectorAll("img[src]")].filter(image => image.getClientRects().length);
  let timer, cancel;
  try {
    const interrupted = new Promise((_, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => reject(Error("Scene load timed out")), 45000);
    });
    await Promise.race([interrupted, Promise.all([
      ...urls.map(decodeURL), ...images.map(image => image.decode()), ...extra, document.fonts.ready,
    ])]);
  } catch {
    signal.throwIfAborted();
    throw new ContentError("SCENE_UNAVAILABLE", "โหลดภาพของฉากไม่ครบ กรุณาตรวจการเชื่อมต่อแล้วลองอีกครั้ง");
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}

// init() waits for the account dialog to finish. Hand over to that dialog as
// soon as its own art is ready, without revealing the app underneath it.
export async function initializeBehindGate(init, signal) {
  let observer, current;
  const failed = new Promise((_, reject) => {
    observer = new MutationObserver(() => {
      const panel = document.querySelector("body > #accountPage");
      if (current === panel) return;
      current = panel;
      if (!panel) return;
      decodeScene(panel, panel.querySelector(".login-poster"), signal).then(() => {
        if (signal.aborted || !panel.isConnected) return;
        panel.dataset.sceneReady = "";
        const active = document.activeElement;
        if (getComputedStyle(panel).visibility === "visible" && (active === document.body || active?.closest("#contentGate"))) {
          const choice = panel.querySelector(".login-options button:not(:disabled, [hidden])");
          (choice || panel.querySelector("button:not(:disabled)") || panel).focus({ preventScroll: true });
        }
      }, error => { if (panel.isConnected) reject(error); });
    });
    observer.observe(document.body, { childList: true });
  });
  try { await Promise.race([init({ signal }), failed]); }
  finally { observer.disconnect(); }
}

export async function prepareLobby(signal) {
  const base = document.getElementById("baseView");
  if (!base) return;
  const hero = document.getElementById("baseHero");
  // The lobby uses its cover, operation cards and UI icons. Optional tower
  // atlases have a synchronous renderer and can finish on the battlefield.
  const icons = [...document.querySelectorAll("link[data-scene-icon]")].map(link => decodeURL(link.href));
  await decodeScene(base, hero, signal, icons);
  // Commit visibility at a rendering boundary, after image decoding and layout.
  await new Promise(resolve => requestAnimationFrame(resolve));
  signal.throwIfAborted();
}
