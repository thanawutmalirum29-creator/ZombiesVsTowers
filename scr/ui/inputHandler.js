import { state } from "../core/state.js";
import { openTowerInspect, openTowerPopup } from "./towerPopupUI.js";

const CLICK_RADIUS = 28;
const TOWER_HIT_RADIUS = 24;

function openSlot(slot) {
  if (!slot || !state.inBattle || state.modalOpen) return;
  state.focusedZombie = null;
  if (slot.occupied && slot.towerRef) return openTowerInspect(slot.towerRef);
  state.pendingSlot = slot;
  openTowerPopup();
}

export function initInputHandler(canvas) {
  // These transparent keyboard targets occupy the actual map cells, not a
  // second toolbar. Pointer input goes directly to the canvas underneath.
  // Their focus ring is visible only for keyboard navigation.
  const keys = document.getElementById("fieldSlotKeys");
  for (const slot of state.buildSlots) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "field-slot-key";
    button.style.left = (100 * slot.x / canvas.width) + "%";
    button.style.top = (100 * slot.y / canvas.height) + "%";
    button.setAttribute("aria-label", "ช่อง " + (slot.index + 1));
    button.onclick = () => openSlot(state.buildSlots[slot.index]);
    keys.append(button);
  }

  let down = null, dragged = false;
  canvas.addEventListener("pointerdown", event => {
    if (!event.isPrimary) { dragged = true; return; }
    down = { x: event.clientX, y: event.clientY, id: event.pointerId };
    dragged = false;
  });
  canvas.addEventListener("pointermove", event => {
    if (down?.id === event.pointerId && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 12) dragged = true;
  });
  canvas.addEventListener("pointercancel", () => { down = null; dragged = true; });
  canvas.addEventListener("click", e => {
    const ignore = dragged;
    down = null;
    dragged = false;
    if (ignore || !state.inBattle || state.modalOpen) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const mx = (e.clientX - rect.left) * canvas.width / rect.width;
    const my = (e.clientY - rect.top) * canvas.height / rect.height;
    // An explicit tap on a tower's cell always opens that tower, even
    // when an enemy overlaps the front row. Empty cells are actionable
    // during preparation; other locations keep the existing zombie focus.
    const slot = state.buildSlots.find(s => Math.hypot(mx - s.x, my - s.y) <= TOWER_HIT_RADIUS);
    if (slot && (slot.occupied || state.planning)) {
      openSlot(slot);
      return;
    }
    const candidates = state.zombies.filter(z => z.hp > 0 && !z.dead &&
      Math.hypot(mx - z.x, my - z.y) <= CLICK_RADIUS);
    if (candidates.length) {
      candidates.sort((a, b) => b.y - a.y);
      const idx = candidates.indexOf(state.focusedZombie);
      state.focusedZombie = candidates[(idx + 1) % candidates.length];
      return;
    }
    // Empty cells are not interactive during combat; only valid towers and enemies respond.
    state.focusedZombie = null;
  });
}
