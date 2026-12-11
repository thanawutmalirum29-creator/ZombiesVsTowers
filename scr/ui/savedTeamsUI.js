import { state } from "../core/state.js";
import { api } from "../systems/api.js";
import { applyFullGameData, saveGame } from "../systems/saveSystem.js";
import { TEAM_PRICES, captureConditions, restoreCondition } from "../systems/savedTeams.js";
import { MODULES } from "../data/modules.js";
import { Tower } from "../entities/Tower.js";
import { setTowerStats } from "../data/towerUpgrades.js";
import { openMenuDialog } from "./dialogs.js";
import { openTeamTowerPicker, openTowerInspect } from "./towerPopupUI.js";
import { animateTowerPreview } from "./towerPreview.js";
import { equippedTowerSkin } from "../render/towerSkins/index.js";
import { currencyAmount, icon } from "./gameIcons.js";
import { moduleArt } from "./moduleArt.js";
import { towerName } from "./towerLabels.js";
import { showToast } from "./toast.js";

export async function openSavedTeams() {
  if (state.challengeSession) return;
  const dialog = openMenuDialog("savedTeams", "จัดทีมป้อม", "teams-panel");
  if (!dialog) return;
  const { body } = dialog;
  let data;
  try { data = await api.getState(); }
  catch (error) { dialog.close(); showToast(error.message); return; }
  if (!body.isConnected) return;
  applyFullGameData(data);
  let viewing = data.savedTeams.active, slot = null, busy = false;
  const members = team => team.id === data.savedTeams.active ? data.placedTowers : team.towers;
  const teamById = id => data.savedTeams.teams[id - 1];
  const ready = () => !data.waveActive && !state.waveStarting && !state.waveCompleting && !state.settlementError;
  body.innerHTML = `<div class="team-tabs" role="group" aria-label="เลือกดูทีม"></div>
    <div class="team-summary"></div>
    <section class="team-roster">
      <div class="team-heading"><h3></h3><button data-action="name" class="ghost-action">ตั้งชื่อ</button></div>
      <div class="formation-grid" aria-label="ตำแหน่งป้อมสองแถว"></div>
    </section><div class="team-command"></div><section class="team-detail"></section>`;
  const tabs = body.querySelector(".team-tabs"), grid = body.querySelector(".formation-grid");
  const detail = body.querySelector(".team-detail"), command = body.querySelector(".team-command");
  for (const team of data.savedTeams.teams) {
    const tab = document.createElement("button");
    tab.dataset.team = team.id;
    tabs.append(tab);
  }
  for (let i = 0; i < 10; i++) {
    const tile = document.createElement("button");
    tile.className = "formation-slot";
    tile.dataset.slot = i;
    grid.append(tile);
  }
  function render() {
    const book = data.savedTeams, team = book.teams[viewing-1], active = book.active === viewing;
    const board = members(team);
    const editable = ready();
    const free = Object.values(data.towerInventory).reduce((sum, n) => sum + n, 0);
    const total = free + book.teams.reduce((sum, entry) => sum + members(entry).length, 0);
    body.querySelector(".team-summary").textContent = `ป้อมทั้งหมด ${total} · พร้อมจัดทีม ${free} · ใช้งานทีม ${book.active}`;
    for (const tab of tabs.children) {
      const entry = book.teams[Number(tab.dataset.team)-1];
      const label = entry.unlocked ? `${members(entry).length}/10` : currencyAmount("diamond", TEAM_PRICES[entry.id-1]);
      const tabSignature = JSON.stringify([entry.id, label]);
      if (tab.dataset.signature !== tabSignature) {
        tab.dataset.signature = tabSignature;
        tab.innerHTML = `<b>ทีม ${entry.id}</b><small>${label}</small>`;
      }
      tab.setAttribute("aria-pressed", String(entry.id === viewing));
      tab.toggleAttribute("data-active", entry.id === book.active);
      tab.title = entry.name;
    }
    body.querySelector(".team-roster").hidden = !team.unlocked;
    body.querySelector(".team-heading h3").textContent = team.name;
    body.querySelector("[data-action=name]").disabled = !editable;
    for (const tile of grid.children) {
      const index = Number(tile.dataset.slot), tower = board.find(t => t.slotIndex === index);
      tile.setAttribute("aria-pressed", String(index === slot));
      tile.setAttribute("aria-label", `ช่อง ${index+1} · ${tower ? towerName(tower.type) : "ว่าง"}`);
      const signature = JSON.stringify([tower?.id, tower?.type, tower?.level, tower?.modules, tower && equippedTowerSkin(tower.type)]);
      if (tile.dataset.signature === signature) continue;
      tile.dataset.signature = signature;
      tile.innerHTML = `<small>${String(index+1).padStart(2,"0")}</small>${tower
        ? `<canvas width="72" height="72" aria-hidden="true"></canvas><b>Lv.${tower.level}</b><span>${Object.values(tower.modules || {}).filter(id => Object.hasOwn(MODULES,id)).map(moduleArt).join("")}</span>`
        : icon("plus")}`;
      if (tower) animateTowerPreview(tile.querySelector("canvas"), tower.type, undefined, { animate: false });
    }
    command.innerHTML = team.unlocked ? (active ? `<strong>${icon("check")} ทีมที่ใช้งาน</strong>`
      : `<button class="primary-action" data-action="activate" ${editable ? "" : "disabled"}>ใช้งานทีมนี้</button>`)
      : `<button class="primary-action" data-action="unlock" ${editable && book.teams[viewing-2].unlocked && data.diamonds >= TEAM_PRICES[viewing-1] ? "" : "disabled"}>
        ปลดล็อกทีม ${viewing} ${currencyAmount("diamond", TEAM_PRICES[viewing-1])}</button>
        <small>มี ${data.diamonds} เพชร${book.teams[viewing-2].unlocked ? "" : " · ปลดล็อกทีมก่อนหน้าก่อน"}</small>`;
    detail.replaceChildren();
  }
  function apply(dataNext) {
    data = dataNext;
    applyFullGameData(data);
    saveGame();
    if (body.isConnected) render();
  }
  async function reload() {
    apply(await api.getState());
  }
  // Capture the displayed member, not the field's current selection. The
  // version remains tied to the rendered controls until the next render.
  function context(teamId, member) {
    return { team: teamId, generation: data.savedTeams.generation,
      expected: member?.id ?? null, memberVersion: member ? JSON.stringify(member) : undefined };
  }
  async function commit(operation) {
    if (busy) return false;
    busy = true;
    body.inert = true;
    try {
      apply((await operation()).state);
      return true;
    } catch (error) {
      showToast(error.message);
      try { await reload(); } catch (refreshError) { showToast(refreshError.message); }
      return false;
    } finally { busy = false; body.inert = false; }
  }
  function makeEditor(teamId, towerId) {
    const find = () => members(teamById(teamId)).find(t => t.id === towerId);
    return {
      get busy() { return busy; },
      ready,
      reload,
      getSlots: () => Array.from({ length: 10 }, (_, index) => {
        const towerRef = members(teamById(teamId)).find(t => t.slotIndex === index);
        return { index, occupied: Boolean(towerRef), towerRef };
      }),
      getTower() {
        const member = find();
        if (!member) return null;
        // A detached view model uses exactly the field's stat calculations.
        // Never register it in state.towers or state.selectedTower.
        const tower = new Tower(0, 0, member.type);
        const rank = data.playerData.towerResearch?.[member.type.replace(/_evo1$/, "")] || 0;
        setTowerStats(tower, member.level, member.modules || {}, rank);
        restoreCondition(tower, member.condition);
        tower.id = member.id;
        tower.slot = { index: member.slotIndex };
        tower.totalInvest = member.totalInvest || 0;
        tower.creditInvest = member.creditInvest || 0;
        tower.targetMode = member.targetMode ?? tower.targetMode;
        tower.targetPriority = member.targetPriority ?? tower.targetPriority;
        tower.editContext = context(teamId, member);
        return tower;
      },
      async mutate(tower, method, ...args) {
        if (busy || !ready()) throw Error("จัดป้อมได้ระหว่างเตรียมเวฟ");
        if (tower.id !== towerId || tower.editContext?.team !== teamId ||
            tower.editContext?.expected !== towerId || typeof tower.editContext?.memberVersion !== "string")
          throw Error("ข้อมูลป้อมที่เลือกไม่ถูกต้อง");
        const editContext = { ...tower.editContext };
        if (method === "moveTower") {
          const destination = args.pop();
          editContext.destinationExpected = destination?.id ?? null;
          if (destination) editContext.destinationMemberVersion = JSON.stringify(destination);
        }
        busy = true;
        try {
          apply((await api[method](tower.slot.index, ...args, editContext)).state);
        } catch (error) {
          try { await reload(); } catch (refreshError) { showToast(refreshError.message); }
          throw error;
        } finally { busy = false; }
      },
      onClose() {
        viewing = teamId;
        const member = find();
        if (member) slot = member.slotIndex;
        render();
        queueMicrotask(() => grid.querySelector(`[data-slot="${slot}"]`)?.focus({ preventScroll: true }));
      },
    };
  }
  function openSlot(index) {
    const teamId = viewing;
    const member = members(teamById(teamId)).find(t => t.slotIndex === index);
    if (member) {
      const editor = makeEditor(teamId, member.id);
      openTowerInspect(editor.getTower(), editor);
    } else {
      const displayedContext = context(teamId, null);
      openTeamTowerPicker(index, data.towerInventory, ready(),
        type => commit(() => api.placeTower(type, index, displayedContext)));
    }
  }
  body.onclick = async event => {
    const btn = event.target.closest("button");
    if (!btn || btn.disabled || busy || body.inert) return;
    if (btn.dataset.team) { viewing = Number(btn.dataset.team); slot = null; render(); return; }
    if (btn.dataset.slot !== undefined) {
      slot = Number(btn.dataset.slot);
      // Selecting an existing tile does not need to rebuild unrelated controls.
      detail.replaceChildren();
      for (const tile of grid.children) tile.setAttribute("aria-pressed", String(tile === btn));
      openSlot(slot);
      return;
    }
    const team = data.savedTeams.teams[viewing-1];
    switch (btn.dataset.action) {
      case "activate": return commit(() => api.activateTeam(viewing,data.savedTeams.generation,captureConditions(state.towers)));
      case "unlock": return commit(() => api.unlockTeam(viewing));
      case "name":
        detail.innerHTML = '<form class="team-options"><input aria-label="ชื่อทีม" maxlength="24" required><button class="primary-action">บันทึกชื่อ</button></form>';
        detail.querySelector("input").value = team.name;
        detail.querySelector("input").focus();
        detail.querySelector("form").onsubmit = e => { e.preventDefault(); return commit(() => api.renameTeam(viewing,detail.querySelector("input").value)); };
        break;

    }
  };
  render();
}
