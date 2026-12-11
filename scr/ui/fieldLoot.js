import { blueprintPickup } from "./blueprintPickup.js";
import { rewardAmounts } from "./gameIcons.js";
import { canvasRef } from "../core/canvasRef.js";
import { state } from "../core/state.js";

// Anchor pickups in map coordinates while keeping their art and numbers in screen pixels.
export function showFieldLoot(x, y, money, diamonds, blueprint) {
  if (!money && !diamonds && !blueprint) return;
  const layer = document.getElementById("fieldLoot");
  const { canvas } = canvasRef;
  const marker = document.createElement("div");
  marker.className = "field-pickup";
  marker.style.setProperty("--map-x", Math.max(0, Math.min(1, x / canvas.width)));
  marker.style.top = `clamp(3.5rem, ${100 * y / canvas.height}%, 100%)`;
  const amounts = rewardAmounts(money, diamonds, { challenge: Boolean(state.challengeSession) });
  marker.innerHTML = `<span class="field-pickup-values">${amounts}${blueprint ? blueprintPickup(blueprint) : ""}</span>`;
  if (layer.childElementCount >= 10) layer.firstElementChild.remove();
  layer.append(marker);

  const rise = matchMedia("(prefers-reduced-motion: reduce)").matches ? "none" : "translateY(-7px)";
  const animation = marker.firstElementChild.animate([
    { opacity: 1, transform: "none" },
    { opacity: .85, transform: rise, offset: .6 },
    { opacity: 0, transform: rise },
  ], { duration: 850, fill: "forwards" });
  animation.onfinish = () => marker.remove();
}
