import { flushPlayTime } from "../core/playTime.js";
import { state } from "../core/state.js";

const dialogSelector = ".overlay, .evolve-overlay, .help-overlay, .confirm-overlay, .tower-skin-overlay, .zombie-overlay, #towerInspectPopup, #towerPopup";
const focusable = "button:not(:disabled), a[href], summary, input:not(:disabled), textarea:not(:disabled), [tabindex='0']";
const dismiss = "[data-dismiss], [aria-label='ปิด'], [id*='close' i], [id*='cancel' i], .tower-skin-close";

// Titles and IDs are fixed strings supplied by the menu templates.
export function dialogHeader(title, closeId) {
  return `<header class="menu-header">
    <h2>${title}</h2>
    <button type="button" class="menu-close" id="${closeId}" aria-label="ปิด"><i class="ico i-close" aria-hidden="true"></i></button>
  </header>`;
}

export function openMenuDialog(id, title, panelClass, onClose) {
  if (document.getElementById(id)) return null;
  const overlay = document.createElement("div");
  overlay.id = id;
  overlay.className = "overlay choice-overlay";
  overlay.style.display = "grid";
  overlay.innerHTML = `<div class="panel menu-panel choice-panel ${panelClass}">
    ${dialogHeader(title, "close" + id[0].toUpperCase() + id.slice(1))}
    <div class="choice-body"></div></div>`;
  const body = overlay.querySelector(".choice-body");
  function close() {
    if (body.inert || !overlay.isConnected) return;
    overlay.remove();
    onClose?.();
  }
  overlay.querySelector(".menu-close").onclick = close;
  overlay.onclick = event => { if (event.target === overlay) close(); };
  document.body.append(overlay);
  function addConfirmButton(label) {
    const footer = document.createElement("footer");
    footer.className = "choice-footer";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "primary-action choice-confirm";
    button.textContent = label;
    button.disabled = true;
    footer.append(button);
    body.after(footer);
    return button;
  }
  return { body, close, addConfirmButton };
}

// A themed disclosure/radio group, not an operating-system select popup.
// Radio semantics retain arrow-key, screen-reader and touch support.
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]));
export function fieldSelect(label, name, options, { value, disabled = false } = {}) {
  const selected = options.find(o => String(o.value) === String(value)) || options[0];
  const heading = `<span>${escapeHtml(label)}</span><b>${escapeHtml(selected?.text || "ไม่มีตัวเลือก")}</b>`;
  if (disabled || !selected) return `<div class="field-select field-select-disabled" id="${escapeHtml(name)}" aria-disabled="true"><div class="field-select-static">${heading}</div></div>`;
  const choices = options.map(option =>
    `<label><input type="radio" name="${escapeHtml(name)}" value="${escapeHtml(option.value)}" ${option === selected ? "checked" : ""}><span>${escapeHtml(option.text)}</span></label>`
  ).join("");
  return `<details class="field-select" id="${escapeHtml(name)}">
    <summary>${heading}</summary>
    <div class="field-options" role="radiogroup" aria-label="${escapeHtml(label)}">${choices}</div>
  </details>`;
}

export function confirmGameAction({ title, description, confirmLabel = "ยืนยัน", cancelLabel = "ยกเลิก" }) {
  if (document.getElementById("gameActionConfirm")) return Promise.resolve(false);
  return new Promise(resolve => {
    const overlay = document.createElement("div");
    overlay.id = "gameActionConfirm";
    overlay.className = "overlay";
    overlay.style.display = "grid";
    overlay.innerHTML = `<div class="panel field-exit-panel game-confirm-panel">
      <h2 id="gameActionTitle"></h2><p id="gameActionDescription"></p>
      <div class="button-group"><button type="button" class="btn-secondary" id="gameActionCancel" data-dismiss></button>
      <button type="button" class="btn-primary" id="gameActionAccept"></button></div></div>`;
    overlay.setAttribute("aria-labelledby", "gameActionTitle");
    overlay.setAttribute("aria-describedby", "gameActionDescription");
    overlay.querySelector("h2").textContent = title;
    overlay.querySelector("p").textContent = description;
    const cancel = overlay.querySelector("#gameActionCancel"), accept = overlay.querySelector("#gameActionAccept");
    cancel.textContent = cancelLabel;
    accept.textContent = confirmLabel;
    function finish(accepted) {
      if (!overlay.isConnected) return;
      overlay.remove();
      resolve(accepted);
    }
    cancel.onclick = () => finish(false);
    accept.onclick = () => finish(true);
    overlay.onclick = event => { if (event.target === overlay) finish(false); };
    document.body.append(overlay);
  });
}

export function initDialogs(onChange) {
  const stack = [];
  const shell = document.getElementById("appShell");
  function sync(element) {
    const index = stack.findIndex(entry => entry.element === element);
    const visible = element.isConnected && getComputedStyle(element).display !== "none";
    if (visible === (index !== -1)) return;
    const returnTo = visible ? document.activeElement : stack[index].opener;
    if (visible) {
      stack.push({ element, opener: returnTo });
      element.setAttribute("role", "dialog");
      element.tabIndex = -1;
      if (!element.hasAttribute("aria-label") && !element.hasAttribute("aria-labelledby")) {
        const heading = element.querySelector("h1,h2,h3");
        if (heading?.id) element.setAttribute("aria-labelledby", heading.id);
        else element.setAttribute("aria-label", heading?.textContent || "รายละเอียด");
      }
    } else {
      stack.splice(index, 1);
      element.removeAttribute("aria-modal");
      element.inert = false;
    }
    const top = stack.at(-1)?.element;
    stack.forEach(({ element: dialog }, depth) => {
      dialog.inert = dialog !== top;
      dialog.setAttribute("aria-modal", String(dialog === top));
      dialog.style.zIndex = String(220 + depth);
    });
    shell.inert = Boolean(top);
    if (top && !state.modalOpen) flushPlayTime();
    state.modalOpen = Boolean(top);
    state.lastTime = performance.now();
    if (visible) {
      (element.querySelector("input[type=text]") || element).focus({ preventScroll: true });
    } else if ((top ? top.contains(returnTo) : shell.contains(returnTo)) &&
               returnTo.getClientRects().length && !returnTo.closest("[inert]")) {
      returnTo.focus({ preventScroll: true });
    } else if (top) {
      top.focus({ preventScroll: true });
    }
    onChange();
  }
  const observed = new WeakMap();
  function watch(element) {
    if (!element.matches?.(dialogSelector)) return;
    const observer = new MutationObserver(() => sync(element));
    observer.observe(element, { attributes: true, attributeFilter: ["style", "hidden"] });
    observed.set(element, observer);
    sync(element);
  }
  for (const child of document.body.children) watch(child);
  new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.removedNodes) {
        if (!observed.has(node)) continue;
        observed.get(node).disconnect();
        observed.delete(node);
        sync(node);
      }
      for (const node of record.addedNodes) watch(node);
    }
  }).observe(document.body, { childList: true });
  document.addEventListener("change", event => {
    const picker = event.target.closest(".field-select");
    if (!picker || !event.target.matches("input[type=radio]")) return;
    const label = picker.querySelector("summary b");
    if (label) label.textContent = event.target.parentElement.textContent.trim();
  });
  document.addEventListener("click", event => {
    const picker = event.target.closest(".field-select");
    if (!picker || !event.target.matches("input[type=radio]")) return;
    picker.open = false;
    picker.querySelector("summary").focus({ preventScroll: true });
  });
  document.addEventListener("keydown", event => {
    const top = stack.at(-1)?.element;
    if (!top) return;
    if (event.key === "Escape") {
      event.preventDefault();
      const picker = event.target.closest(".field-select[open]");
      if (picker) {
        picker.open = false;
        picker.querySelector("summary").focus({ preventScroll: true });
        return;
      }
      top.querySelector(dismiss)?.click();
    } else if (event.key === "Tab") {
      const controls = [...top.querySelectorAll(focusable)].filter(el => el.getClientRects().length && !el.closest("[inert]") && el.tabIndex >= 0 && (!el.matches("input[type=radio]") || el.checked));
      const first = controls[0], last = controls.at(-1);
      if (!first) {
        event.preventDefault();
        top.focus({ preventScroll: true });
      } else if (event.shiftKey && (document.activeElement === first || !controls.includes(document.activeElement))) {
        event.preventDefault(); last?.focus({ preventScroll: true });
      } else if (!event.shiftKey && (!top.contains(document.activeElement) || document.activeElement === last)) {
        event.preventDefault(); first?.focus({ preventScroll: true });
      }
    }
  });
}
