import { MODULES } from "../data/modules.js";
import { fieldContext } from "../systems/savedTeams.js";
import { icon, currencyAmount } from "./gameIcons.js";
// scr/ui/towerPopupUI.js
import { towerName, targetCoverage, roleInfo, towerPowerStat } from "./towerLabels.js";
import { specialDescription, specialRangeLabel } from "../data/specialTowers.js";
import { showToast } from "./toast.js";
import { state } from "../core/state.js";
import { TOWER_TYPES, MAX_TOWER_LEVEL, canAttackAir } from "../data/towerTypes.js";
import { playerData, savePlayerData } from "../systems/playerData.js";
import { SKIN_DATABASE, defaultTowerSkin } from "../render/towerSkins/index.js";
import { applyTowerUpgrade, upgradePrice } from "../data/towerUpgrades.js";
import { upgradeTower as doUpgradeTower, sellTower as doSellTower, placeTower } from "../systems/towerSystem.js";
import { openTowerModules } from "./moduleUI.js";
import { openFormationPicker } from "./formationUI.js";
import { animateTowerPreview } from "./towerPreview.js";
import { updateUI, refreshFieldWallets } from "./hud.js";
import { api } from "../systems/api.js";
import { applyFullGameData, saveGame } from "../systems/saveSystem.js";
import { isOperational, rebuildPulseForLevel, remainingRebuildAssist } from "../systems/survival.js";

let teamInspector = null;
let displayedTeamTower = null;

// The field and saved-team editor use the same inventory cards and dialog.
export function renderTowerInventory(list, inventory, onPlace, { allowed, disabled = false, emptyText, closeOnFailure = false, animatePreviews = true } = {}) {
  list.innerHTML = "";

  for (const type in inventory) {
    if (inventory[type] <= 0) continue;
    const t = TOWER_TYPES[type];
    if (!t) continue;
    const power = towerPowerStat(t);
    const allies = t.shield?.count ?? t.healCount;

    const card = document.createElement("button");
    card.type = "button";
    card.className = "tower-card";
    card.dataset.place = type;
    card.disabled = disabled || Boolean(allowed && type !== allowed);

    card.innerHTML = `
      <span class="tower-choice-head">
        <canvas class="tower-preview" width="90" height="90" aria-hidden="true"></canvas>
        <span class="tower-choice-copy">
          <strong>${towerName(type)}</strong>
          <span>${roleInfo(type)[1]}</span>
        </span>
        <span class="tower-stock" aria-label="มี ${inventory[type]} ป้อม">×${inventory[type]}</span>
      </span>
      <span class="tower-choice-specs">
        <span>${icon(power.symbol)}${power.label} <b>${power.value}</b></span>
        <span>${icon("timer")}คูลดาวน์ <b>${t.cooldown} วิ</b></span>
        <span>${icon("range")}ระยะ <b>${specialRangeLabel(type,t.range)}</b></span>
        <span>${icon("heart")}HP <b>${t.hp}</b></span>
      </span>
      <span class="tower-choice-target">${icon("target")} เป้าหมาย ${allies ? allies + " ป้อมร่วมทีม" : targetCoverage(t.target)}</span>
    `;

    card.onclick = async () => {
      if (card.disabled || list.inert) return;
      list.inert = true;
      let placed = false;
      try { placed = await onPlace(type); }
      catch (error) { showToast(error.message); }
      finally { list.inert = false; }
      if (placed || closeOnFailure) closeTowerPopup();
    };

    list.appendChild(card);
    animateTowerPreview(card.querySelector(".tower-preview"), type, undefined, { animate: animatePreviews });
  }
  if (!list.childElementCount) {
    const message = document.createElement("p");
    message.className = "empty-inventory";
    message.textContent = emptyText || "คลังป้อมว่าง สร้างป้อมจากพิมพ์เขียวในโรงสร้างป้อม";
    list.append(message);
  }
}

export function renderTowerPopup() {
  renderTowerInventory(document.getElementById("towerList"), state.towerInventory, async type => {
    const slot = state.pendingSlot;
    if (!slot) return false;
    const placed = await placeTower(type, slot);
    updateUI();
    return placed;
  }, { allowed: state.challengeSession?.allowedTowerType,
    emptyText: state.challengeSession ? "วางป้อมจากคลังครบแล้ว" : undefined });
}

export function openTeamTowerPicker(slot, inventory, ready, onPlace) {
  document.getElementById("placementHelp").textContent = `ช่อง ${slot + 1} · เลือกป้อมจากคลังเพื่อจัดทีม`;
  const list = document.getElementById("towerList");
  renderTowerInventory(list, inventory, onPlace, { disabled: !ready, closeOnFailure: true, animatePreviews: false });
  document.getElementById("towerPopup").style.display = "grid";
  list.scrollTop = 0;
}

export function openTowerPopup() {
  if (!state.planning) {
    state.pendingSlot = null;
    showToast("จัดวางป้อมได้ระหว่างเตรียมเวฟ · ถอนกำลังเพื่อจัดทีมใหม่ได้");
    return;
  }
  if (state.towers.length >= state.towerLimit) {
    state.pendingSlot = null;
    return;
  }
  const session = state.challengeSession;
  let instruction = "เลือกป้อมจากคลังเพื่อวางทันที";
  if (session?.id === "one_tower") instruction = session.allowedTowerType
    ? "รอบนี้ใช้เฉพาะ" + towerName(session.allowedTowerType)
    : "เลือก 1 ป้อมสำหรับรอบนี้";
  document.getElementById("placementHelp").textContent = `ช่อง ${state.pendingSlot.index + 1} · ${instruction}`;
  renderTowerPopup();
  document.getElementById("towerPopup").style.display = "grid";
  document.getElementById("towerList").scrollTop = 0;
}

export function closeTowerPopup() {
  if (document.getElementById("towerList").inert) return;
  state.pendingSlot = null;
  document.getElementById("towerPopup").style.display = "none";
}

async function setTargetPreference(setting, value, tower, editor) {
  if (!tower) return;
  if (editor) return runTeamInspectEdit(editor, tower, "setTowerTarget", setting, value);
  try {
    await api.setTowerTarget(tower.slot.index, setting, value, fieldContext(state, tower.slot.index));
    tower[setting] = value;
    refreshTargetButtons(tower);
  } catch (error) {
    showToast(error.message);
  }
}

function refreshTargetButtons(tower, disabled = false) {
  const panel = document.getElementById("inspectStats");
  for (const button of panel.querySelectorAll("[data-mode], [data-priority]")) {
    const selected = button.dataset.mode === tower.targetMode || button.dataset.priority === tower.targetPriority;
    button.disabled = disabled;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  }
}

export function refreshTowerInspectLive(force = false) {
  // A detached saved-team tower is not ticking in battle. Update it only
  // after a render/mutation rather than writing the same DOM on every frame.
  if (teamInspector && !force) return;
  const tower = teamInspector ? displayedTeamTower : state.selectedTower;
  const fill = document.getElementById("popupHpFill");
  const text = document.getElementById("popupHpText");
  if (!tower || !fill || !text) return;
  fill.style.width = `${Math.max(0, Math.min(1, tower.hp / tower.maxHp)) * 100}%`;
  text.textContent = `${Math.max(0, Math.ceil(tower.hp))} / ${Math.ceil(tower.maxHp)}`;
  const recovery = document.getElementById("popupRecoveryText");
  if (recovery) recovery.textContent = isOperational(tower) ? "พร้อมรบ" :
    tower.destroying ? "ป้อมแตก · ยังไม่นับเป็นป้อมพร้อมรบ" :
    `กำลังฟื้น ${Math.floor(tower.respawnProgress * 100)}% · ฮีลช่วยได้อีก ${Math.round(remainingRebuildAssist(tower) * 100)}%`;
  if (recovery && tower.barrier?.remaining > 0) {
    recovery.textContent += ` · โล่ ${Math.ceil(tower.barrier.remaining)} · เหลือ ${tower.barrier.timeLeft.toFixed(1)} วิ`;
  }
}

export function refreshTowerInspectAll() {
  if (teamInspector) {
    const tower = teamInspector.getTower();
    if (tower) openTowerInspect(tower, teamInspector);
    else closeTowerInspect();
  } else if (state.selectedTower) openTowerInspect(state.selectedTower);
}

async function runTeamInspectEdit(editor, tower, method, ...args) {
  if (editor.busy || !editor.ready()) return;
  const stats = document.getElementById("inspectStats");
  const footer = document.querySelector('#towerInspectPopup .tower-inspect-footer');
  const focusSelector = method === "upgradeTower" ? "#popupUpgradeBtn" :
    `[data-${args[0] === "targetPriority" ? "priority" : "mode"}="${args[1]}"]`;
  stats.inert = true;
  footer.inert = true;
  try {
    await editor.mutate(tower, method, ...args);
  } catch (error) { showToast(error.message); }
  finally {
    stats.inert = false;
    footer.inert = false;
    if (teamInspector === editor) {
      refreshTowerInspectAll();
      queueMicrotask(() => {
        const panel = document.getElementById("towerInspectPopup");
        if (teamInspector !== editor || panel.inert || panel.style.display === "none") return;
        (panel.querySelector(focusSelector + ":enabled") || document.getElementById("popupCloseBtn")).focus({ preventScroll: true });
      });
    }
  }
}

function upgradeCostAmount(type, value) {
  return currencyAmount(type, value, true, Boolean(state.challengeSession));
}

export function openTowerInspect(tower, editor = null) {
  if (!tower) return;
  const popup = document.getElementById("towerInspectPopup");
  const stats = document.getElementById("inspectStats");
  const wasClosed = popup.style.display === "none";
  teamInspector = editor;
  displayedTeamTower = editor ? tower : null;
  if (editor) {
    popup.dataset.team = tower.editContext.team;
    popup.dataset.towerId = tower.id;
  } else {
    delete popup.dataset.team;
    delete popup.dataset.towerId;
  }
  if (!editor) {
    state.sellConfirmMode = false;
    state.selectedTower = tower;
  }

  const cfg = TOWER_TYPES[tower.type];
  const power = towerPowerStat(cfg, tower);
  const allies = cfg.shield?.count ?? tower.healCount;
  const maxLevel = cfg.maxLevel || MAX_TOWER_LEVEL;
  const isMax = tower.level >= maxLevel;
  const price = upgradePrice(tower.type, tower.level);
  const credit = state.challengeSession ? 0 : playerData.upgradeCredit || 0;
  const balance = state.confirmedMoney + credit;
  document.getElementById("inspectTitle").innerHTML = `${towerName(tower.type)} <small>Lv.${tower.level} / ${maxLevel}${editor ? ` · ทีม ${tower.editContext.team} · ช่อง ${tower.slot.index + 1}` : ""}</small>`;
  animateTowerPreview(document.getElementById("inspectSprite"), tower.type, undefined, { animate: !editor });

  const targetSettings = tower.targetType === "tower" || cfg.pulse || cfg.special ? "" : `
    ${tower.targetType === "both" ? `
      <fieldset><legend>เมื่อเป้าเท่ากัน ให้เล็ง</legend><div class="tower-modes">
        <button class="mode-btn" data-priority="ground">${icon("ground")}พื้นดิน</button>
        <button class="mode-btn" data-priority="air">${icon("air")}อากาศ</button>
      </div></fieldset>` : ""}
    <fieldset><legend>เลือกเป้าหมาย</legend><div class="tower-modes">
      <button class="mode-btn" data-mode="nearest">${icon("nearest")}ใกล้สุด</button>
      <button class="mode-btn" data-mode="hpPercentLow">${icon("low-hp")}เลือดต่ำ</button>
      <button class="mode-btn" data-mode="maxHpHigh">${icon("heavy")}ตัวถึก</button>
      <button class="mode-btn" data-mode="bossFirst">${icon("boss")}บอสก่อน</button>
      <button class="mode-btn" data-mode="maxHpLow">${icon("light")}ตัวบาง</button>
    </div></fieldset>`;

  const next = { ...tower };
  applyTowerUpgrade(next);
  const upgradeLocked = state.challengeSession?.id === "no_upgrade";
  const preview = isMax || upgradeLocked ? "" : `
    <div class="tower-upgrade-preview">
      <div class="upgrade-heading"><strong>อัปเป็น Lv.${next.level}</strong>
        <span class="upgrade-price">ค่าอัป ${upgradeCostAmount("money", price)}</span></div>
      <div class="upgrade-gains">${cfg.special ? `<span>${specialDescription(tower.type,next.level,next.damage)}</span>` : tower.isHealer
        ? `<span>${icon("heal")} ฮีล +${((next.healPercent - tower.healPercent) * 100).toFixed(2)}%</span>`
        : `<span>${icon(power.symbol)} ${power.label} +${cfg.shield ? next.shieldCap - tower.shieldCap : (next.damage - tower.damage).toFixed(1)}</span><span>${icon("range")} ระยะ +${(next.range - tower.range).toFixed(1)}</span>`}
        ${cfg.pulse ? `<span>สโลว์ ${Math.round(next.pulseSlow * 100)}%</span>` : ""}
        <span>${icon("timer")} คูลดาวน์ ${next.cooldownMax.toFixed(2)} วิ</span></div>
    </div>`;

  const ready = editor ? editor.ready() : state.planning || state.wavePrepping;
  const slots = editor ? editor.getSlots() : state.buildSlots;
  const moduleCount = Object.keys(tower.modules).length;
  stats.innerHTML = `
    ${ready || !state.challengeSession ? `<div class="tower-actions" role="group" aria-label="จัดป้อมช่อง ${tower.slot.index + 1}">
      ${ready ? `<button type="button" data-formation="move" aria-haspopup="dialog" ${slots.every(slot => slot.occupied) ? "disabled" : ""}>${icon("pin")} ย้ายป้อม</button>
        <button type="button" data-formation="swap" aria-haspopup="dialog" ${slots.filter(slot => slot.occupied).length < 2 ? "disabled" : ""}>${icon("grid")} สลับตำแหน่ง</button>` : ""}
      ${state.challengeSession ? "" : `<button type="button" data-loadout aria-haspopup="dialog">${icon("gear")}
        <span>${ready ? "ใส่โมดูล" : "โมดูลประจำป้อม"}</span><small>${moduleCount}/2</small></button>`}
    </div>` : ""}
    <div class="tower-inspect-summary">
      <div class="tower-health">
        <div><span>${icon("heart")} พลังชีวิต</span><b id="popupHpText"></b></div>
        <div class="popup-hp-bar"><div class="popup-hp-fill" id="popupHpFill"></div></div>
        <p id="popupRecoveryText" class="tower-recovery-note"></p>
      </div>
      <dl class="tower-readings">
        <div><dt>${icon(power.symbol)} ${power.label}</dt><dd>${power.value}</dd></div>
        <div><dt>${icon("timer")} คูลดาวน์</dt><dd>${tower.cooldownMax.toFixed(2)} วิ</dd></div>
        <div><dt>${icon("range")} ระยะ</dt><dd>${specialRangeLabel(tower.type,tower.range)}</dd></div>
        <div><dt>${icon("target")} เป้าหมาย</dt><dd>${allies ? allies + " ป้อม" : targetCoverage(tower.targetType)}</dd></div>
      </dl>
      ${tower.isHealer ? `<p class="tower-recovery-note">เติมหลอดฟื้น +${Math.round(rebuildPulseForLevel(tower.level) * 100)}% ต่อครั้ง · ใช้ร่วมกับฮีลรวม ${tower.healCount} เป้าหมาย<br>รักษาป้อมเลือดต่ำกว่า 60% ก่อน · ป้อมหนึ่งรับการช่วยฟื้นได้รวม 50% ต่อการแตก</p>` : ""}
      ${cfg.special ? `<p class="tower-recovery-note">${specialDescription(tower.type,tower.level,tower.damage)}</p>` : ""}
      ${cfg.pulse ? `<p class="tower-recovery-note">ชะลอการเดิน ${Math.round(tower.pulseSlow * 100)}% นาน ${cfg.pulse.duration} วิ เลือกศัตรูใกล้สุดไม่เกิน ${cfg.pulse.count} ตัว<br>พัลส์ซ้อนใช้ผลแรงสุด แล้วเว้นอย่างน้อย ${cfg.pulse.gap} วิ ศัตรูยังโจมตีตามจังหวะเดิม</p>` : ""}
      ${cfg.shield ? `<p class="tower-recovery-note">คุ้มกันป้อมร่วมทีมที่พร้อมรบใกล้สุด ${cfg.shield.count} ป้อม นาน ${cfg.shield.duration} วิ โล่รับดาเมจได้ ${cfg.shield.hpFraction * 100}% ของ HP สูงสุดของเป้า สูงสุด ${tower.shieldCap} ต่อป้อม<br>โล่ซ้อนใช้เพดานสูงสุดร่วมกัน ส่วนการรักษาและเติมหลอดฟื้นเป็นหน้าที่ของ Healer</p>` : ""}
      ${credit ? `<p>เครดิตอัปเกรด ${credit.toLocaleString("en-US")} · ใช้ก่อนหักเหรียญ</p>` : ""}
      ${preview}
    </div>
    <div class="tower-inspect-settings">
      ${targetSettings}
      ${!editor && !state.challengeSession && playerData.airSupplySwap && (state.planning || state.wavePrepping) && !canAttackAir(tower.type) && state.towerInventory.rapid > 0
        ? `<button class="action-btn upgrade-btn" id="deployAirSupply">วางป้อมยิงเร็วแทน · คืนป้อมเดิมและค่าอัป ${refundText(tower)}</button>` : ""}
    </div>`;

  refreshFieldWallets();
  popup.style.display = "grid";
  if (wasClosed) stats.scrollTop = 0;
  refreshTowerInspectLive(true);
  refreshTargetButtons(tower, Boolean(editor && !ready));
  function refreshAction(selector) {
    refreshTowerInspectAll();
    queueMicrotask(() => {
      if (popup.inert || popup.style.display === "none") return;
      (stats.querySelector(selector + ":enabled") || document.getElementById("popupCloseBtn")).focus({ preventScroll: true });
    });
  }
  for (const button of stats.querySelectorAll("[data-formation]")) {
    const mode = button.dataset.formation;
    button.onclick = () => openFormationPicker(tower, mode === "swap", () => refreshAction(`[data-formation="${mode}"]`), editor);
  }
  const loadout = stats.querySelector("[data-loadout]");
  if (loadout) loadout.onclick = () => openTowerModules(tower, () => refreshAction("[data-loadout]"), editor);
  stats.querySelectorAll("[data-priority]").forEach(b => b.onclick = () => setTargetPreference("targetPriority", b.dataset.priority, tower, editor));
  stats.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => setTargetPreference("targetMode", b.dataset.mode, tower, editor));

  const upgrade = document.getElementById("popupUpgradeBtn");
  const shortfall = document.getElementById("popupShortfall");
  shortfall.textContent = "";
  if (editor ? !ready : !state.planning) {
    upgrade.disabled = true;
    upgrade.innerHTML = icon("lock") + " อัปเกรดได้ช่วงเตรียมเวฟ";
  } else if (upgradeLocked) {
    upgrade.disabled = true;
    upgrade.innerHTML = icon("lock") + " จำกัดที่เลเวล 1";
  } else if (isMax) {
    upgrade.disabled = true;
    upgrade.innerHTML = `${icon("upgrade")}<span>เลเวลสูงสุด</span>`;
  } else {
    const cost = price;
    upgrade.disabled = balance < cost;
    upgrade.innerHTML = `${icon("upgrade")}<span class="command-copy">อัปเกรด${upgradeCostAmount("money", cost)}</span>`;
    if (balance < cost) shortfall.innerHTML = `ขาดอีก ${upgradeCostAmount("money", cost - balance)}`;
  }
  upgrade.onclick = () => editor ? runTeamInspectEdit(editor, tower, "upgradeTower") : doUpgradeTower(refreshTowerInspectAll);
  const supply = document.getElementById("deployAirSupply");
  if (supply) supply.onclick = async () => {
    supply.disabled = true;
    try {
      const result = await api.deployAirSupply(tower.slot.index, fieldContext(state, tower.slot.index));
      applyFullGameData(result.state);
      saveGame();
      closeTowerInspect();
      updateUI();
      showToast("วางป้อมยิงเร็วและคืนป้อมเดิมเข้าคลังแล้ว");
    } catch (err) {
      showToast(err.message);
      supply.disabled = false;
    }
  };
  const store = document.getElementById("popupSellBtn");
  store.disabled = !ready;
  store.querySelector("span").textContent = store.disabled ? "คืนป้อมได้ช่วงพัก" : "คืนป้อมเข้าคลัง";
  store.onclick = () => openSellConfirm(tower, editor);
  document.getElementById("popupSkinBtn").onclick = () => openTowerSkinSelector(tower.type);
  document.getElementById("popupCloseBtn").onclick = closeTowerInspect;
}

function refundText(tower) {
  const credit = tower.creditInvest || 0;
  const money = (tower.totalInvest || 0) - credit;
  return [money || !credit ? upgradeCostAmount("money", money) : "", credit ? `${credit.toLocaleString("en-US")} เครดิตอัปเกรด` : ""]
    .filter(Boolean).join(" + ");
}

export function openSellConfirm(tower, editor = null) {
  closeSellConfirm();

  const overlay = document.createElement("div");
  overlay.id = "sellConfirmPopup";
  overlay.className = "confirm-overlay";
  overlay.innerHTML = `
    <div class="confirm-box">
      <div class="confirm-icon">${icon("store")}</div>
      <h2 class="confirm-title">คืนป้อมเข้าคลัง?</h2>
      <div class="confirm-text">${towerName(tower.type)} เลเวล ${tower.level} จะกลับเข้าคลังที่เลเวล 1 และได้รับค่าอัปคืนเต็มจำนวน ${refundText(tower)} ${Object.values(tower.modules || {}).map(id => MODULES[id]?.name).join(" · ")}</div>
      <div class="confirm-actions">
        <button class="confirm-btn confirm-btn-cancel" id="sellConfirmCancel">ยกเลิก</button>
        <button class="confirm-btn confirm-btn-danger" id="sellConfirmOk">ยืนยันคืนป้อม</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  document.getElementById("sellConfirmCancel").onclick = closeSellConfirm;
  document.getElementById("sellConfirmOk").onclick = async () => {
    closeSellConfirm();
    if (editor) {
      if (editor.busy || !editor.ready()) return;
      try {
        await editor.mutate(tower, "sellTower");
        closeTowerInspect();
      } catch (error) {
        showToast(error.message);
        if (teamInspector === editor) refreshTowerInspectAll();
      }
    } else doSellTower(false, null, closeTowerInspect);
  };
  overlay.onclick = e => { if (e.target === overlay) closeSellConfirm(); };
}

export function closeSellConfirm() {
  document.getElementById("sellConfirmPopup")?.remove();
}

export function closeTowerInspect() {
  if (teamInspector?.busy) return;
  const editor = teamInspector;
  teamInspector = null;
  displayedTeamTower = null;
  if (!editor) state.selectedTower = null;
  const popup = document.getElementById("towerInspectPopup");
  delete popup.dataset.team;
  delete popup.dataset.towerId;
  popup.style.display = "none";
  closeSellConfirm();
  editor?.onClose();
}

export function openTowerSkinSelector(towerType = state.selectedTower?.type) {
  if (!towerType) return;

  const overlay = document.createElement("div");
  overlay.className = "tower-skin-overlay";
  overlay.id = "towerSkinSelector";

  const skinList = SKIN_DATABASE[towerType] || [defaultTowerSkin];
  const unlocked = playerData.skins.unlocked?.[towerType] || [];
  const equipped = playerData.skins.equipped?.[towerType] || "default";

  let html = `<div class="tower-skin-panel">
    <header class="tower-panel-head">
      <h2 class="tower-skin-title">สกิน ${towerName(towerType)}</h2>
      <button type="button" class="tower-dismiss" aria-label="ปิด">${icon("close")}</button>
    </header><div class="tower-skin-list">`;
  skinList.forEach(skin => {
    const isUnlocked = skin.id === "default" || unlocked.includes(skin.id);
    const isEquipped = equipped === skin.id;
    html += `
      <div class="tower-skin-row">
        <canvas class="tower-skin-preview" data-preview-skin="${skin.id}" width="76" height="76" aria-hidden="true"></canvas>
        <span class="tower-skin-name">${skin.name}</span>
        <button class="tower-skin-btn" data-skin="${skin.id}" ${!isUnlocked || isEquipped ? "disabled" : ""}>
          ${!isUnlocked ? icon("lock") + " ล็อก" : isEquipped ? icon("check") + " ใช้อยู่" : "ใช้"}
        </button>
      </div>`;
  });
  html += `</div></div>`;

  overlay.innerHTML = html;
  document.body.appendChild(overlay);

  for (const canvas of overlay.querySelectorAll("[data-preview-skin]")) {
    animateTowerPreview(canvas, towerType, canvas.dataset.previewSkin);
  }
  overlay.querySelectorAll("[data-skin]").forEach(btn => {
    btn.onclick = () => equipTowerSkin(towerType, btn.dataset.skin);
  });
  overlay.querySelector(".tower-dismiss").onclick = closeTowerSkinSelector;
}

export function closeTowerSkinSelector() {
  document.getElementById("towerSkinSelector")?.remove();
}

export async function equipTowerSkin(type, name) {
  if (!playerData.skins.unlocked[type]?.includes(name)) return;

  const prevEquipped = playerData.skins.equipped[type];
  playerData.skins.equipped[type] = name; // optimistic update ให้ UI ตอบสนองไว
  savePlayerData();
  if (teamInspector || state.selectedTower) refreshTowerInspectAll();
  closeTowerSkinSelector();

  try {
    // เดิมโค้ดนี้เซฟแค่ลง localStorage ฝั่งเครื่อง ไม่เคยยิงไปเก็บที่ server เลย
    // ทำให้ /api/state ตอน login ใหม่ทับค่ากลับเป็นสกินเดิม (บั๊กสกินรีเซ็ตทุกครั้งที่เข้าเกมใหม่)
    const res = await api.equipTowerSkin(type, name);
    applyFullGameData(res.state);
    saveGame();
  } catch (err) {
    playerData.skins.equipped[type] = prevEquipped; // ยิงไม่สำเร็จ ย้อนกลับค่าเดิม
    savePlayerData();
    if (teamInspector || state.selectedTower) refreshTowerInspectAll();
    console.error("[equipTowerSkin] บันทึกสกินป้อมไม่สำเร็จ:", err);
    showToast(err.message || "บันทึกสกินป้อมไม่สำเร็จ", "#ffc575");
  }
}
