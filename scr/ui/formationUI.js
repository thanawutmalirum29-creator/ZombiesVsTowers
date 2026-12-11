import { state } from "../core/state.js";
import { moveTower } from "../systems/towerSystem.js";
import { openMenuDialog } from "./dialogs.js";
import { icon } from "./gameIcons.js";
import { showToast } from "./toast.js";
import { towerName } from "./towerLabels.js";
import { animateTowerPreview } from "./towerPreview.js";

const slotNumber = index => String(index + 1).padStart(2, "0");

export function openFormationPicker(tower, swap, onMove, editor = null) {
  if (!(editor ? editor.ready() : state.planning || state.wavePrepping)) return;
  const from = tower.slot.index;
  const dialog = openMenuDialog("towerFormation", swap ? "สลับตำแหน่ง" : "ย้ายป้อม", "formation-panel");
  if (!dialog) return;
  const { body, close } = dialog;
  const slots = editor ? editor.getSlots() : state.buildSlots;
  const slotCard = slot => {
    const source = slot.index === from;
    const other = slot.towerRef;
    const selectable = !source && Boolean(other) === swap;
    const desc = other ? towerName(other.type) : "ว่าง";
    return `<button type="button" class="formation-slot" data-destination="${slot.index}"
      aria-label="ช่อง ${slot.index + 1} · ${desc}${source ? " · ตำแหน่งปัจจุบัน" : ""}" aria-pressed="false"
      ${selectable ? "" : "disabled"} ${source ? 'aria-current="location"' : ""}>
      <span class="formation-number">${slotNumber(slot.index)}</span>
      ${other ? '<canvas width="56" height="56" aria-hidden="true"></canvas>' : icon("plus")}
      ${source ? '<span class="formation-source-label" aria-hidden="true">ป้อมนี้</span>' : ""}
    </button>`;
  };
  body.innerHTML = `<p class="choice-context">${icon("turret")} ${towerName(tower.type)} · ช่อง ${slotNumber(from)}</p>
    <p class="formation-instruction">${swap ? "เลือกป้อมที่จะสลับด้วย" : "เลือกช่องว่างที่จะย้ายไป"}</p>
    ${[slots.slice(0, 5), slots.slice(5)].map((row, i) => `<div class="formation-row" role="group" aria-label="${i ? "แถวหลัง" : "แถวหน้า"}">
      <h3>${i ? "แถวหลัง" : "แถวหน้า"}</h3><div class="formation-grid">${row.map(slotCard).join("")}</div></div>`).join("")}`;
  for (const canvas of body.querySelectorAll("canvas")) {
    animateTowerPreview(canvas, slots[Number(canvas.parentElement.dataset.destination)].towerRef.type, undefined, { animate: false });
  }
  const confirm = dialog.addConfirmButton(swap ? "สลับตำแหน่ง" : "ย้ายป้อม");
  let destination;
  body.onclick = event => {
    const button = event.target.closest("[data-destination]");
    if (!button || button.disabled || body.inert) return;
    destination = slots[Number(button.dataset.destination)];
    for (const tile of body.querySelectorAll("[data-destination]")) tile.setAttribute("aria-pressed", String(tile === button));
    const next = slotNumber(destination.index);
    confirm.textContent = swap ? `สลับกับ${towerName(destination.towerRef.type)} · ช่อง ${next}` : `ย้ายไปช่อง ${next}`;
    confirm.disabled = false;
  };
  confirm.onclick = async () => {
    if (!destination || body.inert) return;
    body.inert = true;
    confirm.disabled = true;
    try {
      if (editor) await editor.mutate(tower, "moveTower", destination.index, destination.towerRef);
      else await moveTower(from, destination.index);
    } catch (error) {
      confirm.disabled = false;
      showToast(error.message);
      if (editor) {
        body.inert = false;
        close();
        onMove();
      }
      return;
    } finally {
      body.inert = false;
    }
    showToast(swap ? `สลับช่อง ${slotNumber(from)} กับ ${slotNumber(destination.index)} แล้ว` : `ย้ายป้อมไปช่อง ${slotNumber(destination.index)} แล้ว`);
    close();
    onMove();
  };
}
