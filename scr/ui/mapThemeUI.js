// scr/ui/mapThemeUI.js
import { icon } from "./gameIcons.js";
import { dialogHeader } from "./dialogs.js";
import { playerData } from "../systems/playerData.js";
import { getMapTheme, MAP_THEMES } from "../render/mapThemes.js";
import { equipMapTheme } from "../systems/unlockSystem.js";

export function createMapThemePage() {
  if (document.getElementById("mapThemePage")) return;
  const overlay = document.createElement("div");
  overlay.id = "mapThemePage";
  overlay.className = "overlay";
  overlay.innerHTML = `
    <div class="panel menu-panel">
      ${dialogHeader("ธีมแผนที่", "closeMapThemeBtn")}
      <div id="mapThemeList" class="map-theme-grid" data-preview="cover"></div>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = document.getElementById("closeMapThemeBtn");
  close.onclick = closeMapThemePage;
  close.insertAdjacentHTML("beforebegin", `
    <div class="map-preview" role="group" aria-label="ภาพตัวอย่าง">
      <button type="button" data-preview="cover" aria-pressed="true">หน้าฐาน</button>
      <button type="button" data-preview="field" aria-pressed="false">สนามรบ</button>
    </div>
  `);
  const list = overlay.querySelector("#mapThemeList");
  const previews = overlay.querySelectorAll(".map-preview button");
  for (const button of previews) {
    button.onclick = () => {
      list.dataset.preview = button.dataset.preview;
      for (const option of previews) option.setAttribute("aria-pressed", String(option === button));
      for (const card of list.children) {
        card.querySelector("img").src = getMapTheme(card.dataset.theme)[list.dataset.preview];
      }
    };
  }
  overlay.addEventListener("click", e => { if (e.target === overlay) closeMapThemePage(); });
}

export function openMapThemePage() {
  createMapThemePage();
  document.getElementById("mapThemePage").style.display = "block";
  renderMapThemeList();
}

export function closeMapThemePage() {
  document.getElementById("mapThemePage").style.display = "none";
}

export function renderMapThemeList() {
  const container = document.getElementById("mapThemeList");
  container.innerHTML = "";

  MAP_THEMES.forEach(theme => {
    const owned = playerData.mapTheme.owned.includes(theme);
    const equipped = playerData.mapTheme.equipped === theme;
    const map = getMapTheme(theme);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.theme = theme;
    btn.className = "map-theme-btn" + (equipped ? " equipped" : "") + (!owned ? " locked" : "");
    btn.setAttribute("aria-pressed", String(equipped));
    btn.innerHTML = `
      <span class="map-theme-swatch"><img src="${map[container.dataset.preview]}" alt="">${equipped ? icon("check") : owned ? "" : icon("lock")}</span>
      <span class="map-theme-info">
        <span class="map-theme-name">${map.name}</span>
        <span class="map-theme-state">${equipped ? "ใช้อยู่" : !owned ? "ยังไม่ปลดล็อก" : "แตะเพื่อใช้"}</span>
      </span>
    `;
    btn.disabled = !owned;
    btn.onclick = async () => {
      if (equipped) return;
      await equipMapTheme(theme);
      renderMapThemeList();
      container.querySelector(`[data-theme="${theme}"]`).focus({ preventScroll: true });
    };
    container.appendChild(btn);
  });
}
