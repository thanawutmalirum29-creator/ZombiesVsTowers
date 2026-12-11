// scr/ui/zombieSkinUI.js
import { playerData } from "../systems/playerData.js";
import { ZOMBIE_TYPES, zombieSkinsFor } from "../render/zombieSkins/index.js";
import { equipZombieSkin } from "../systems/unlockSystem.js";
import { ENEMY_BASE } from "../data/waveConfig.js";
import { icon } from "./gameIcons.js";
import { zombieTraitGuide, zombieTraits } from "./zombieLabels.js";
import { drawZombiePortrait } from "./zombiePreview.js";
import { showToast } from "./toast.js";

// ป้ายชื่อ/แท็กของแต่ละชุดสกิน
const SKIN_META = {
  default: { label: "ฐานป่าสน", tag: "พื้นฐาน", tagClass: "common" },
  Songkran: { label: "สงกรานต์", tag: "อีเวนต์", tagClass: "event" },
};

function skinMeta(name) {
  return SKIN_META[name] || { label: name, tag: "สกิน", tagClass: "common" };
}

let activeType = ZOMBIE_TYPES[0];

export function openZombieSkinPage() {
  if (document.getElementById("zombieSkinPage")) return;

  const overlay = document.createElement("div");
  overlay.className = "zombie-overlay";
  overlay.id = "zombieSkinPage";

  overlay.innerHTML = `
    <div class="zombie-panel">
      <div class="zombie-panel-header">
        <div>
          <h2>จัดการสกินซอมบี้</h2>
        </div>
        <button class="zombie-close-x" id="closeZombieSkinBtn" aria-label="ปิด">${icon("close")}</button>
      </div>

      <div class="zombie-scroll-area">
        <div class="zombie-tabs" id="zombieTabs" role="group" aria-label="เลือกชนิดซอมบี้"></div>
        <details class="trait-guide"><summary>ความหมายสัญลักษณ์</summary>
          ${zombieTraitGuide()}
        </details>
        <h3 id="zombieTypeName"></h3>
        <div class="zombie-grid" id="zombieGrid"></div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeZombieSkinPage();
  });
  document.getElementById("closeZombieSkinBtn").addEventListener("click", closeZombieSkinPage);

  renderTabs(overlay);
  renderGrid(overlay);
}

function closeZombieSkinPage() {
  document.getElementById("zombieSkinPage")?.remove();
}

function renderTabs(overlay) {
  const tabs = overlay.querySelector("#zombieTabs");
  tabs.innerHTML = ZOMBIE_TYPES.map((type) => {
    const cfg = ENEMY_BASE[type];
    const traits = zombieTraits(cfg);
    const label = `${cfg.name} · ${traits.label}`;
    return `<button class="zombie-tab" data-type="${type}" aria-label="${label}" title="${label}" aria-pressed="${type === activeType}">
      <canvas width="68" height="60" aria-hidden="true"></canvas>
      ${traits.html}
    </button>`;
  }).join("");

  for (const btn of tabs.querySelectorAll("button")) {
    const type = btn.dataset.type;
    drawZombiePortrait(btn.querySelector("canvas"), type, playerData.zombieSkin.equipped[type]);
    btn.addEventListener("click", () => {
      if (activeType === btn.dataset.type) return;
      tabs.querySelector('[aria-pressed="true"]').setAttribute("aria-pressed", "false");
      activeType = btn.dataset.type;
      btn.setAttribute("aria-pressed", "true");
      renderGrid(overlay);
    });
  }
}

function renderGrid(overlay) {
  const grid = overlay.querySelector("#zombieGrid");
  const type = activeType;
  const cfg = ENEMY_BASE[type];
  overlay.querySelector("#zombieTypeName").innerHTML = `${cfg.name} ${zombieTraits(cfg).html}`;
  const owned = playerData.zombieSkin.owned[type] || [];
  const equipped = playerData.zombieSkin.equipped[type] || "default";

  const skinNames = zombieSkinsFor(type);

  grid.innerHTML = skinNames.map((name) => {
    const isOwned = owned.includes(name);
    const isEquipped = equipped === name;
    const meta = skinMeta(name);

    return `
      <div class="zombie-card${isEquipped ? " equipped" : ""}${isOwned ? "" : " locked"}" data-name="${name}">
        <div class="zombie-card-tag zombie-tag-${meta.tagClass}">${meta.tag}</div>
        <div class="zombie-preview-wrap">
          <canvas class="zombie-preview" data-name="${name}" data-type="${type}" width="120" height="120"></canvas>
          ${!isOwned ? `<div class="zombie-lock-overlay">${icon("lock")}</div>` : ""}
        </div>
        <div class="zombie-card-name">${meta.label}</div>
        ${
          isOwned
            ? `<button class="zombie-equip-btn${isEquipped ? " is-equipped" : ""}" data-type="${type}" data-name="${name}" ${isEquipped ? "disabled" : ""}>
                 ${isEquipped ? icon("check") + " กำลังใช้" : "สวมใส่"}
               </button>`
            : `<button class="zombie-equip-btn is-locked" data-locked="1">ยังไม่ปลดล็อก</button>`
        }
      </div>
    `;
  }).join("");

  // The wardrobe uses still portraits for every skin and enemy type.
  grid.querySelectorAll(".zombie-preview").forEach((canvas) => {
    drawZombiePortrait(canvas, canvas.dataset.type, canvas.dataset.name);
  });

  grid.querySelectorAll(".zombie-equip-btn:not(.is-locked)").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      const equipped = await equipZombieSkin(btn.dataset.type, btn.dataset.name);
      if (equipped) {
        const portrait = overlay.querySelector(`#zombieTabs [data-type="${type}"] canvas`);
        drawZombiePortrait(portrait, type, btn.dataset.name);
        showToast(`สวมสกิน "${skinMeta(btn.dataset.name).label}" แล้ว`, "#3ddc84");
      } else showToast("บันทึกสกินไม่สำเร็จ กรุณาลองอีกครั้ง");
      renderGrid(overlay);
    });
  });

  grid.querySelectorAll(".zombie-equip-btn.is-locked").forEach((btn) => {
    btn.addEventListener("click", () => {
      showToast("ยังไม่ปลดล็อกสกินนี้", "#ff3b45");
    });
  });
}
