import { icon } from "./gameIcons.js";
// scr/ui/evolveUI.js
import { dialogHeader, fieldSelect } from "./dialogs.js";
import { towerName } from "./towerLabels.js";
import { state } from "../core/state.js";
import { EVOLVE_TREE, isBaseType } from "../data/evolveTree.js";
import { TOWER_TYPES, MAX_TOWER_LEVEL } from "../data/towerTypes.js";
import { evolveTower } from "../systems/evolveSystem.js";
import { animateTowerPreview } from "./towerPreview.js";
import { getRarityTier, rarityStars } from "./rarityUtils.js";
import { showToast } from "./toast.js";

export function createEvolvePage() {
  if (document.getElementById("evolvePage")) return;

  const overlay = document.createElement("div");
  overlay.id = "evolvePage";
  overlay.className = "evolve-overlay";

  overlay.innerHTML = `
    <div class="evolve-box menu-panel">
      ${dialogHeader("วิวัฒนาการป้อม", "evolveCloseBtn")}
      <div id="evolveList" class="evolve-list"></div>
    </div>
  `;
  document.body.appendChild(overlay);
  document.getElementById("evolveCloseBtn").onclick = closeEvolvePage;
  overlay.addEventListener("click", e => { if (e.target === overlay) closeEvolvePage(); });
}

// เปรียบเทียบสเตตัสก่อน/หลังอีโว 1 บรรทัด พร้อมไฮไลต์ว่าดีขึ้น(เขียว)/แย่ลง(แดง)
function statRow(symbol, label, before, after, opts = {}) {
  const { higherIsBetter = true, decimals = 1, suffix = "" } = opts;
  const b = Number(before).toFixed(decimals);
  const a = Number(after).toFixed(decimals);
  const changed = b !== a;
  const improved = higherIsBetter ? after > before : after < before;
  const afterClass = changed ? (improved ? "evo-stat-up" : "evo-stat-down") : "evo-stat-same";
  return `
    <div class="evo-stat-row">
      <div class="evo-stat-label">${icon(symbol)} ${label}</div>
      <div class="evo-stat-values">
        ${changed ? `<span class="evo-stat-before">${b}${suffix}</span><span class="evo-stat-arrow">${icon("arrow")}</span>` : ""}
        <span class="${afterClass}">${a}${suffix}</span>
      </div>
    </div>
  `;
}

function buildStatsHtml(before, after) {
  const isHealer = typeof before.healPercent === "number";
  if (isHealer) {
    return (
      statRow("heal", "ฮีล", before.healPercent * 100, after.healPercent * 100, { suffix: "%" }) +
      statRow("target", "จำนวนเป้าฮีล", before.healCount, after.healCount, { decimals: 0 }) +
      statRow("timer", "คูลดาวน์", before.cooldown, after.cooldown, { higherIsBetter: false, suffix: "s" }) +
      statRow("heart", "HP", before.hp, after.hp, { decimals: 0 })
    );
  }
  const crit = before.chainCount ? 1 : 1 + (before.critChance ?? 0.05) * ((before.critDamage ?? 2) - 1);
  return (
    statRow("damage", "ดาเมจ/วินาทีต่อป้อม", before.damage / before.cooldown * crit, after.damage / after.cooldown * crit) +
    statRow("damage", "ดาเมจ", before.damage, after.damage) +
    statRow("range", "ระยะ", before.range, after.range, { decimals: 0 }) +
    statRow("timer", "คูลดาวน์", before.cooldown, after.cooldown, { higherIsBetter: false, suffix: "s" }) +
    statRow("heart", "HP", before.hp, after.hp, { decimals: 0 })
  );
}

export function openEvolvePage() {
  createEvolvePage();
  const page = document.getElementById("evolvePage");
  const container = document.getElementById("evolveList");
  container.innerHTML = "";

  let anyCard = false;

  for (const type in EVOLVE_TREE) {
    if (!isBaseType(type)) continue;
    const data = EVOLVE_TREE[type];
    const before = TOWER_TYPES[type];
    const after = TOWER_TYPES[data.next];
    if (!before || !after) continue;

    anyCard = true;
    const have = state.towerInventory[type] || 0;
    const deployed = state.towers.filter(tower => tower.type === type).sort((a, b) => b.level - a.level);
    const sources = deployed.map(t => ({ value: t.slot.index, text: `ช่อง ${t.slot.index + 1} · Lv.${t.level}` }));
    sources.push({ value: "inventory", text: "ป้อมจากคลัง · Lv.1" });
    const beforeTier = getRarityTier(type);
    const afterTier = getRarityTier(data.next);

    const card = document.createElement("div");
    card.className = "evolve-card";
    card.innerHTML = `
      <div class="evolve-card-top">
        <div class="evolve-preview-wrap">
          <canvas class="evolve-preview" data-type="${type}" width="62" height="62"></canvas>
          <div class="evolve-preview-stars" style="color:${beforeTier.color}">${rarityStars(beforeTier.stars)}</div>
        </div>
        <div class="evolve-arrow">${icon("arrow")}</div>
        <div class="evolve-preview-wrap evolve-preview-result">
          <canvas class="evolve-preview" data-type="${data.next}" width="62" height="62"></canvas>
          <div class="evolve-preview-stars" style="color:${afterTier.color}">${rarityStars(afterTier.stars)}</div>
        </div>
      </div>
      <div class="evolve-card-title">${towerName(type)} <span class="evolve-card-arrow-inline">${icon("arrow")}</span> ${towerName(data.next)}</div>
      ${fieldSelect("ป้อมหลัก", "source-" + type, sources)}
      <p class="evolve-progress-text"></p>
      <div class="evolve-stats"></div>
    `;

    const source = card.querySelector(".field-select");
    const selectedSource = () => source.querySelector("input:checked").value;
    const btn = document.createElement("button");
    btn.className = "evolve-btn evolve-btn-main";
    function updateRecipe() {
      const main = deployed.find(t => String(t.slot.index) === selectedSource());
      const need = data.need - (main ? 1 : 0);
      card.classList.toggle("ready", have >= need);
      card.querySelector(".evolve-arrow").classList.toggle("ready", have >= need);
      card.querySelector(".evolve-preview-result").classList.toggle("locked", have < need);
      card.querySelector(".evolve-progress-text").textContent = main
        ? `คงช่องและเลเวล ${main.level} · ใช้ตัวซ้ำในคลัง ${need} ตัว (มี ${have})`
        : `รวมป้อมในคลัง ${need} ตัวเป็น 1 ตัว (มี ${have})`;
      const current = main ? { ...before, damage: main.damage, hp: main.maxHp, range: main.range, cooldown: main.cooldownMax } : before;
      const evolved = { ...current, damage: current.damage * after.damage / before.damage, hp: current.hp * after.hp / before.hp };
      card.querySelector(".evolve-stats").innerHTML = buildStatsHtml(current, evolved)
        + statRow("rank", "เลเวลสูงสุด", before.maxLevel || MAX_TOWER_LEVEL, after.maxLevel, { decimals: 0 });
      btn.textContent = have >= need ? "อีโวป้อมหลัก" : `ต้องการอีก ${need - have} ตัว`;
      btn.disabled = have < need;
    }
    source.onchange = updateRecipe;
    updateRecipe();
    btn.onclick = async () => {
      btn.disabled = true;
      const originalText = btn.textContent;
      btn.textContent = "กำลังอีโว...";
      const result = await evolveTower(type, selectedSource() === "inventory" ? null : Number(selectedSource()));
      if (result.ok) {
        showToast(`อีโวเป็น${towerName(result.next)}สำเร็จ`, afterTier.color, null, "rank");
        // The save can finish after the user dismisses the dialog.
        // Refresh an open dialog, but do not reopen a dismissed one.
        if (page.style.display !== "none") openEvolvePage();
      } else {
        showToast(result.message, "#ff3b45");
        btn.disabled = false;
        btn.textContent = originalText;
      }
    };

    card.appendChild(btn);
    container.appendChild(card);

    card.querySelectorAll(".evolve-preview").forEach(canvas => {
      animateTowerPreview(canvas, canvas.dataset.type);
    });
  }

  if (!anyCard) {
    container.innerHTML = `<div class="evolve-empty">ยังไม่มีป้อมที่อีโวได้ตอนนี้</div>`;
  }

  page.style.display = "flex";
}

export function closeEvolvePage() {
  const el = document.getElementById("evolvePage");
  if (el) el.style.display = "none";
}
