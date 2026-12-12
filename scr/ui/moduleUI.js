import { ownedFieldTowers } from "../systems/savedTeams.js";
import { fieldContext } from "../systems/savedTeams.js";
import { playSFX } from "../systems/soundSystem.js";
import { MODULES, MODULE_COST, hasSpareModule, moduleFits } from "../data/modules.js";
import { state } from "../core/state.js";
import { api } from "../systems/api.js";
import { playerData } from "../systems/playerData.js";
import { applyFullGameData, saveGame } from "../systems/saveSystem.js";
import { openMenuDialog } from "./dialogs.js";
import { moduleArt, syncBossChest } from "./moduleArt.js";
import { towerName } from "./towerLabels.js";
import { icon } from "./gameIcons.js";
import { showToast } from "./toast.js";
import { mountBannerPlacement } from "./bannerAdsUI.js";

const slotNames = { attack: "โจมตี", utility: "ป้องกัน / ใช้งาน" };

export function openTowerModules(tower, onClose, editor = null) {
  if (state.challengeSession) return;
  let ready = editor ? editor.ready() : state.planning || state.wavePrepping;
  let changed = false;
  const dialog = openMenuDialog("towerLoadout", ready ? "ใส่โมดูล" : "โมดูลประจำป้อม", "loadout-panel", () => {
    if (changed || editor) onClose?.();
  });
  if (!dialog) return;
  const { body } = dialog;

  function render() {
    if (editor) {
      const current = editor.getTower();
      if (!current) return false;
      tower = current;
      ready = editor.ready();
    }
    const { stock } = playerData.modules;
    body.innerHTML = `<p class="choice-context">${icon("turret")} ${towerName(tower.type)} · ช่อง ${tower.slot.index + 1}</p>
      ${ready ? "" : '<p class="slot-empty">เปลี่ยนโมดูลได้ระหว่างเตรียมเวฟ</p>'}
      ${Object.entries(slotNames).map(([slot, label]) => {
        const equipped = tower.modules[slot];
        const options = Object.entries(MODULES).filter(([id]) =>
          moduleFits(tower.type, slot, id) && (id === equipped || (ready && stock[id] > 0)));
        return `<section class="loadout-group" aria-labelledby="loadout-${slot}">
          <h3 id="loadout-${slot}">${icon(slot === "attack" ? "target" : "shield")} ${label}
            ${ready && equipped ? `<button type="button" class="remove-module" data-remove="${slot}" aria-label="ถอด${MODULES[equipped].name}">ถอด</button>` : ""}</h3>
          ${options.length ? `<div class="loadout-options">${options.map(([id, mod]) => {
            const current = id === equipped;
            return `<button type="button" class="loadout-option" data-equip="${id}" aria-pressed="${current}" ${!ready || current ? "disabled" : ""}>
              ${moduleArt(id)}<span><strong>${mod.name}</strong><small>${mod.effect}</small></span>
              <span class="equip-state">${current ? icon("check") + " ใส่อยู่" : "ใส่"}</span></button>`;
          }).join("")}</div>` : `<p class="slot-empty">${ready ? "ไม่มีโมดูลสำหรับช่องนี้ในคลัง" : "ช่องว่าง"}</p>`}
        </section>`;
      }).join("")}
      <button type="button" class="ghost-action workshop-link" data-module-workshop>${icon("store")} เปิดคลังโมดูล ${icon("arrow")}</button>`;
    return true;
  }
  if (!render()) { dialog.close(); return; }
  body.onclick = async event => {
    const button = event.target.closest("button");
    if (!button || button.disabled || body.inert) return;
    if (button.hasAttribute("data-module-workshop")) {
      openModuleWorkshop(async () => {
        if (!body.isConnected) return;
        body.inert = true;
        try { if (editor) await editor.reload(); }
        catch (error) { showToast(error.message); }
        finally { body.inert = false; }
        if (!body.isConnected) return;
        if (!render()) return dialog.close();
        queueMicrotask(() => body.querySelector("[data-module-workshop]")?.focus({ preventScroll: true }));
      });
      return;
    }
    if (!ready) return;
    const id = button.dataset.equip || null;
    const slot = id ? MODULES[id].slot : button.dataset.remove;
    body.inert = true;
    let success = false;
    try {
      if (editor) await editor.mutate(tower, "equipModule", slot, id);
      else {
        const result = await api.equipModule(tower.slot.index, slot, id, fieldContext(state, tower.slot.index));
        applyFullGameData(result.state);
        saveGame();
      }
      changed = success = true;
      showToast(id ? `ใส่${MODULES[id].name}แล้ว` : "ถอดโมดูลเข้าคลังแล้ว");
    } catch (error) {
      showToast(error.message);
    } finally {
      body.inert = false;
    }
    if ((editor || success) && !render()) { dialog.close(); return; }
    if (!body.isConnected) return;
    const group = body.querySelector("#loadout-" + slot)?.parentElement;
    (group?.querySelector("button:enabled") || body.querySelector("[data-module-workshop]"))?.focus({ preventScroll: true });
  };
}

export function openBossRewards(onClaim) {
  const offer = playerData.modules.offers[0];
  if (!offer || state.challengeSession) return;
  const dialog = openMenuDialog("bossRewards", "กล่องโมดูลบอส", "boss-reward-panel");
  if (!dialog) return;
  const { body, close } = dialog;
  const validChoices = offer.choices.filter(id => Object.hasOwn(MODULES, id));
  body.innerHTML = `<p class="choice-context">${icon("boss")} บอสเวฟ ${offer.wave} · เลือก 1 ชิ้น</p>
    <div class="module-choices" role="group" aria-label="เลือกโมดูล">
      ${validChoices.map(id => `<button type="button" class="module-choice" data-claim="${id}" aria-pressed="false">
        ${moduleArt(id)}<span><strong>${MODULES[id].name}</strong><small>${MODULES[id].effect}</small></span>
        <i class="choice-mark" aria-hidden="true"></i></button>`).join("")}
    </div>`;
  const confirm = dialog.addConfirmButton("รับโมดูล");
  let selected;
  body.onclick = event => {
    const button = event.target.closest("[data-claim]");
    if (!button || body.inert) return;
    selected = button.dataset.claim;
    for (const option of body.querySelectorAll("[data-claim]")) option.setAttribute("aria-pressed", String(option === button));
    confirm.textContent = "รับ" + MODULES[selected].name;
    confirm.disabled = false;
  };
  confirm.onclick = async () => {
    if (!selected || body.inert) return;
    body.inert = true;
    confirm.disabled = true;
    try {
      const result = await api.claimBossModule(offer.wave, selected);
      applyFullGameData(result.state);
      saveGame();
      playSFX("loot");
      showToast(`รับ${MODULES[selected].name}เข้าคลังแล้ว`);
    } catch (error) {
      confirm.disabled = false;
      showToast(error.message);
      return;
    } finally {
      body.inert = false;
    }
    close();
    onClaim?.(selected);
  };
}

function moduleCard(id, mod, stock, parts) {
  const canSalvage = hasSpareModule(stock, ownedFieldTowers(state), id);
  return `<article class="module-card" data-module-id="${id}" aria-labelledby="mod-${id}">
    ${moduleArt(id)}
    <div class="module-info">
      <h4 id="mod-${id}" tabindex="-1">${mod.name}</h4>
      <p>${mod.effect}</p>
      <span>ในคลัง <b>${Number(stock[id] || 0).toLocaleString("th-TH")}</b></span>
    </div>
    <div class="module-actions">
      <button type="button" data-craft="${id}" aria-label="สร้าง${mod.name} ใช้ ${MODULE_COST.craft} ชิ้นส่วน"
        title="สร้าง ${mod.name}" ${parts < MODULE_COST.craft ? "disabled" : ""}>${moduleArt("parts")}<b>${MODULE_COST.craft}</b></button>
      ${canSalvage ? `<button type="button" data-salvage="${id}" aria-label="ย่อย${mod.name}ที่ซ้ำ รับ ${MODULE_COST.salvage} ชิ้นส่วน" title="ย่อยของซ้ำ">ย่อย ${moduleArt("parts")}<b>+${MODULE_COST.salvage}</b></button>` : ""}
    </div>
  </article>`;
}

export function openModuleWorkshop(onClose) {
  if (state.challengeSession) return;
  const dialog = openMenuDialog("moduleWorkshop", "คลังโมดูล", "module-workshop", onClose);
  if (!dialog) return;
  const { body: list } = dialog;
  list.classList.add("module-stock");
  function render() {
    const { parts, offers, stock } = playerData.modules;
    list.innerHTML = `
      <div class="module-summary">
        <div class="module-balance">${moduleArt("parts")} <span>ชิ้นส่วนที่มี</span>
          <strong>${Number(parts).toLocaleString("th-TH")}</strong>
        </div>
        <button type="button" class="boss-chest" data-boss-chest aria-haspopup="dialog" hidden></button>
      </div>
      ${Object.entries(slotNames).map(([slot, label]) => `
        <section class="module-group" aria-labelledby="module-heading-${slot}">
          <h3 id="module-heading-${slot}">${icon(slot === "attack" ? "target" : "shield")} ${label}</h3>
          <div class="module-grid">${Object.entries(MODULES)
            .filter(([, mod]) => mod.slot === slot)
            .map(([id, mod]) => moduleCard(id, mod, stock, parts)).join("")}</div>
        </section>`).join("")}`;
    syncBossChest(list.querySelector("[data-boss-chest]"), offers.length);
  }
  render();
  void mountBannerPlacement(list, "banner_modules");
  list.onclick = async event => {
    const button = event.target.closest("button");
    if (!button || button.disabled || list.inert) return;
    if (button.hasAttribute("data-boss-chest")) {
      openBossRewards(id => {
        render();
        const chest = list.querySelector("[data-boss-chest]");
        const target = chest.hidden ? list.querySelector(`[data-module-id="${id}"] h4`) : chest;
        queueMicrotask(() => target.focus({ preventScroll: true }));
      });
      return;
    }
    const hadFocus = document.activeElement === button;
    const { craft, salvage } = button.dataset;
    list.inert = true;
    try {
      const result = craft ? await api.craftModule(craft) : await api.salvageModule(salvage);
      applyFullGameData(result.state);
      saveGame();
      showToast(craft ? `รับ${MODULES[craft].name}เข้าคลังแล้ว` : `ได้รับ ${MODULE_COST.salvage} ชิ้นส่วน`);
    } catch (error) {
      showToast(error.message);
    } finally {
      list.inert = false;
    }
    render();
    if (hadFocus) {
      const card = list.querySelector(`[data-module-id="${craft || salvage}"]`);
      (card.querySelector(craft ? "[data-craft]:enabled" : "[data-salvage]") || card.querySelector("h4")).focus();
    }
  };
}
