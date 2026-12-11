// The interaction lock is installed synchronously in index.html, before this deferred module.

// Module scripts are deferred. A late network response can arrive after DOMContentLoaded.
// A reload can also begin before the dynamic import finishes. Stop that obsolete startup
// before it can fetch assets or write saved state from the departing document.
const startup = new AbortController();
const abortStartup = () => startup.abort();
const resumeStartup = event => {
  // A cached document may return after its unfinished startup was cancelled.
  if (event.persisted && startup.signal.aborted) location.reload();
};
window.addEventListener("beforeunload", abortStartup);
window.addEventListener("pagehide", abortStartup);
window.addEventListener("pageshow", resumeStartup);

import("./main.js").then(({ init }) => {
  startup.signal.throwIfAborted();
  return init({ signal: startup.signal });
}).catch(error => {
  if (startup.signal.aborted) return;
  console.error("Game startup failed", error);
  document.getElementById("deployBtn")?.removeAttribute("aria-busy");
  const label = document.getElementById("deployLabel");
  if (label) label.textContent = "โหลดเกมไม่สำเร็จ";
  const panel = document.createElement("section");
  panel.className = "boot-error";
  panel.setAttribute("role", "alert");
  const title = document.createElement("h2");
  title.textContent = "โหลดเกมไม่สำเร็จ";
  const message = document.createElement("p");
  message.textContent = error.message;
  const retry = document.createElement("button");
  retry.className = "primary-action";
  retry.textContent = "ลองอีกครั้ง";
  retry.onclick = () => location.reload();
  panel.append(title, message, retry);
  document.body.append(panel);
}).finally(() => {
  window.removeEventListener("beforeunload", abortStartup);
  window.removeEventListener("pagehide", abortStartup);
  if (!startup.signal.aborted) window.removeEventListener("pageshow", resumeStartup);
});
