import { BLUEPRINTS, blueprintArt } from "../data/blueprints.js";
import { towerName } from "./towerLabels.js";

export function blueprintPickup(type, count = 1) {
  return `<span class="print-pickup${BLUEPRINTS[type].tier >= 3 ? " rare-print" : ""}" title="พิมพ์เขียว${towerName(type)} ×${count}">
    <img src="${blueprintArt(type)}" alt="พิมพ์เขียว${towerName(type)}" width="22" height="22"><b>×${count}</b></span>`;
}
