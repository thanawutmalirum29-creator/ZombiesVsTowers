import { ownedFieldTowers } from "../systems/savedTeams.js";
import { mountAdPlacement } from "../services/adRuntime.js";
import { playSFX } from "../systems/soundSystem.js";
import { BLUEPRINTS, BLUEPRINT_TIERS, blueprintArt, sourceSchedule } from "../data/blueprints.js";
import { researchCost, researchFactor, researchLimit } from "../data/towerUpgrades.js";
import { EVOLVE_TREE } from "../data/evolveTree.js";
import { TOWER_TYPES, MAX_TOWER_LEVEL } from "../data/towerTypes.js";
import { ENEMY_BASE } from "../data/waveConfig.js";
import { state } from "../core/state.js";
import { playerData } from "../systems/playerData.js";
import { api } from "../systems/api.js";
import { applyFullGameData, saveGame } from "../systems/saveSystem.js";
import { openMenuDialog } from "./dialogs.js";
import { currencyAmount, icon } from "./gameIcons.js";
import { towerName, targetLabel, towerPowerStat } from "./towerLabels.js";
import { specialRangeLabel, specialDescription } from "../data/specialTowers.js";
import { animateTowerPreview } from "./towerPreview.js";
import { showToast } from "./toast.js";
import { mountBannerPlacement } from "./bannerAdsUI.js";

function availableSheets(type) { return playerData.blueprints?.[type] || 0; }
function canCraft(type) {
  const r = BLUEPRINTS[type];
  return playerData.bestWave >= r.firstWave && availableSheets(type) >= r.sheets && state.diamonds >= r.diamonds;
}
function owned(type) {
  return (state.towerInventory[type] || 0) + ownedFieldTowers(state).filter(t => t.type === type).length;
}

function craftButton(type) {
  const r = BLUEPRINTS[type];
  return `<button type="button" class="forge-button" data-craft="${type}" ${canCraft(type) ? "" : "disabled"}
    aria-label="สร้าง${towerName(type)} ใช้ ${r.sheets} พิมพ์เขียว และ ${r.diamonds} เพชร">สร้าง ${currencyAmount("diamond", r.diamonds)}</button>`;
}

function detail(type, refresh) {
  const r = BLUEPRINTS[type], tower = TOWER_TYPES[type], evo = EVOLVE_TREE[type];
  const modal = openMenuDialog("blueprintDetail", towerName(type), "blueprint-detail");
  if (!modal) return;
  function render() {
    const rank = playerData.towerResearch?.[type] || 0;
    const limit = researchLimit(playerData.bestWave);
    const power = towerPowerStat(tower);
    modal.body.innerHTML = `<div class="print-profile">
      <img class="print-plate" src="${blueprintArt(type)}" alt="ภาพพิมพ์เขียว${towerName(type)}">
      <div class="print-profile-copy"><span class="print-tier">${BLUEPRINT_TIERS[r.tier]} · ด่าน ${r.firstWave}</span>
      <p>${r.reason}</p><div class="print-field-art"><canvas width="64" height="64" aria-label="ภาพป้อมในสนาม"></canvas><span>เป้าหมาย<br><b>${targetLabel[tower.target]}</b></span></div></div></div>
      <dl class="print-stats" aria-label="ค่าสถานะพื้นฐานเลเวล 1">${[["HP",tower.hp],[power.label,power.value],["ระยะ",specialRangeLabel(type,tower.range)],["คูลดาวน์",tower.cooldown+" วิ"],["เลเวลสูงสุด",tower.maxLevel || MAX_TOWER_LEVEL]].map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      ${tower.special ? `<p>${specialDescription(type,1,tower.damage)}</p>` : ""}
      <h3>แหล่งพิมพ์เขียว</h3><ul class="print-sources">${r.sources.map(s=>`<li><span><strong>${ENEMY_BASE[s.enemy].name}</strong><small>${sourceSchedule(s)}</small></span><b>${s.percent}%</b></li>`).join("")}</ul>
      ${evo ? `<p class="print-evo">${icon("turret")} ${towerName(evo.next)} ใช้ ${evo.need} ป้อม · หากสร้างทั้งหมด ใช้ ${r.sheets*evo.need} พิมพ์เขียว และ ${r.diamonds*evo.need} เพชร</p>` : ""}
      ${limit ? `<section class="tower-research"><h3>วิจัยป้อม ขั้น ${rank} / ${limit}</h3>
        <small>HP และดาเมจ +${((researchFactor(rank)-1)*100).toFixed(1)}% สำหรับทุกตัว รวมร่างอีโว</small>
        ${rank < limit ? `<button class="stage-step" data-research="${type}" ${state.money < researchCost(rank) || (!owned(type) && !owned(type+"_evo1")) ? "disabled" : ""}>วิจัยขั้น ${rank+1} ${currencyAmount("money",researchCost(rank))}</button>` : `<small>ขั้นถัดไปเมื่อผ่านด่าน ${100+25*rank}</small>`}</section>` : ""}
      <div class="forge-detail-action"><span>พิมพ์เขียว <b>${availableSheets(type)} / ${r.sheets}</b><small>มีป้อม ${owned(type)} ตัว</small></span>${craftButton(type)}</div>`;
    animateTowerPreview(modal.body.querySelector("canvas"), type);
  }
  render();
  modal.body.onclick = async e => {
    const research = e.target.closest("[data-research]");
    if (research && !research.disabled) {
      research.disabled = true;
      try {
        applyFullGameData((await api.researchTower(type)).state);
        saveGame();
      } catch (err) { showToast(err.message); }
      render(); refresh();
      return;
    }
    const btn = e.target.closest("[data-craft]");
    if (btn) craft(type, btn, () => { render(); refresh(); });
  };
}

async function craft(type, button, refresh) {
  if (button.disabled) return;
  button.disabled = true;
  try {
    const result = await api.craftTower(type);
    applyFullGameData(result.state);
    saveGame();
    playSFX("upgrade");
    showToast(`สร้าง${towerName(type)} Lv.1 เข้าคลังแล้ว`);
  } catch (err) {
    showToast(err.message);
    applyFullGameData(await api.getState());
  } finally { refresh(); }
}

export function openWorkshop() {
  if (state.challengeSession) return;
  const dialog = openMenuDialog("workshop", "โรงสร้างป้อม", "blueprint-workshop");
  if (!dialog) return;
  let filter = "all";
  const filters = { all: "ทั้งหมด", ready: "พร้อมสร้าง", collected: "มีพิมพ์เขียว" };
  function render() {
    const types = Object.keys(BLUEPRINTS).sort((a,b) => BLUEPRINTS[a].firstWave - BLUEPRINTS[b].firstWave)
      .filter(t => filter === "all" || (filter === "ready" ? canCraft(t) : availableSheets(t) > 0));
    dialog.body.innerHTML = `<div class="forge-toolbar"><div class="forge-filters" role="group" aria-label="กรองป้อม">${Object.entries(filters).map(([id,name])=>
      `<button data-filter="${id}" aria-pressed="${id===filter}">${name}</button>`).join("")}</div><span class="forge-wallet">${currencyAmount("diamond",state.diamonds,true)}</span></div>
      <div class="forge-grid">${types.map(type => {
        const r = BLUEPRINTS[type], have = availableSheets(type), locked = playerData.bestWave < r.firstWave;
        return `<article class="forge-card${locked ? " locked" : ""}">
          <button class="forge-inspect" data-inspect="${type}" aria-label="ดูพิมพ์เขียว${towerName(type)}">
            <img loading="lazy" width="160" height="160" src="${blueprintArt(type)}" alt=""><span><strong>${towerName(type)}</strong>
            <small>${locked ? "ปลดล็อกด่าน "+r.firstWave : "มีป้อม "+owned(type)+" ตัว"}</small></span></button>
          <div class="forge-count"><span>พิมพ์เขียว</span><b>${have} / ${r.sheets}</b></div>
          <progress value="${Math.min(have,r.sheets)}" max="${r.sheets}" aria-label="พิมพ์เขียว${towerName(type)}"></progress>${craftButton(type)}</article>`;
      }).join("")}</div>${types.length ? "" : `<p class="forge-empty">${filter === "ready" ? "ยังไม่มีป้อมที่มีพิมพ์เขียวและเพชรครบ" : "ยังไม่มีพิมพ์เขียวในคลัง"}</p>`}`;
    mountAdPlacement(dialog.body, "shop_free_reward");
  }
  dialog.body.onclick = e => {
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.dataset.filter) { filter = btn.dataset.filter; render(); dialog.body.querySelector(`[data-filter="${filter}"]`).focus(); }
    if (btn.dataset.inspect) detail(btn.dataset.inspect, render);
    if (btn.dataset.craft) craft(btn.dataset.craft, btn, () => { render(); dialog.body.querySelector(`[data-inspect="${btn.dataset.craft}"]`)?.focus({preventScroll:true}); });
  };
  render();
  void mountBannerPlacement(dialog.body, "banner_workshop");
}
