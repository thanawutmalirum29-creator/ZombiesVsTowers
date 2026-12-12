import { BLUEPRINTS, BLUEPRINT_TIERS, blueprintDrops, blueprintArt } from "../data/blueprints.js";
import { blueprintPickup } from "./blueprintPickup.js";
import { towerName } from "./towerLabels.js";
import { coinReward } from "../systems/lootEconomy.js";
import { waveRoster, previewRoster } from "../systems/waveGenerator.js";
import { practiceWave } from "../data/waveConfig.js";
import { CHALLENGES } from "../data/challenges.js";
import { icon, currencyAmount, getCurrency } from "./gameIcons.js";
// scr/ui/wavePreviewUI.js
// Preparation intel uses the issued roster generator on first entry, reload,
// and every settlement. The automatic three-second briefing reuses the same panel.
//
// ใช้ sprite จริงของซอมบี้ (scr/render/zombieSkins/) วาดลงมินิแคนวาสต่อกลุ่ม ไม่วาดไอคอนใหม่เอง
// เพื่อให้ผู้เล่นจำได้ตรงกับตัวจริงที่กำลังจะเจอ ยึดแพทเทิร์นเดียวกับ scr/ui/zombiePreview.js
import { state } from "../core/state.js";
import { playerData } from "../systems/playerData.js";
import { ENEMY_BASE } from "../data/waveConfig.js";
import { drawZombiePortrait } from "./zombiePreview.js";
import { zombieTraits } from "./zombieLabels.js";
import { openMenuDialog } from "./dialogs.js";
import { BOSS_ROAR, BRUTE_POISON, zombieAttackProfile } from "../data/zombieCombat.js";
import { mountAdPlacement } from "../services/adRuntime.js";
import { clientAnalytics } from "../services/clientAnalytics.js";
import { mountBannerPlacement } from "./bannerAdsUI.js";

const ICON_SIZE = 52; // ใหญ่พอให้บอส (size 40 ในฟังก์ชันวาด) ไม่โดนตัดขอบ

let panelEl = null;
let listEl = null;
let rewardsEl = null;
let labelEl = null;
let renderedRoster = null;
let displayedGains = [];
let rewardPointer = null;

export function initWavePreviewUI() {
  panelEl = document.getElementById("wavePreviewPanel");
  listEl = document.getElementById("wavePreviewList");
  rewardsEl = document.getElementById("waveRewards");
  labelEl = document.getElementById("wavePreviewLabel");
  renderedRoster = null;
  displayedGains = [];
  rewardPointer = null;
  rewardsEl.addEventListener("pointerdown", event => {
    rewardPointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  }, { passive: true });
  rewardsEl.addEventListener("pointermove", event => {
    if (rewardPointer?.id === event.pointerId &&
        Math.hypot(event.clientX - rewardPointer.x, event.clientY - rewardPointer.y) > 10) {
      rewardPointer.moved = true;
    }
  }, { passive: true });
  rewardsEl.addEventListener("pointercancel", () => {
    if (rewardPointer) rewardPointer.moved = true;
  }, { passive: true });
  rewardsEl.addEventListener("click", inspectReward);
}

const statNumber = value => Number.isFinite(value)
  ? value.toLocaleString("en-US", { maximumFractionDigits: 2 })
  : "—";

function openWaveEnemyDetails(group, wave, challenge) {
  const cfg = ENEMY_BASE[group.key];
  const dialog = openMenuDialog("waveEnemyDetails", cfg.name, "wave-enemy-details");
  if (!dialog) return;
  const mode = { melee: "ประชิด", ranged: "ยิงไกล", lightning: "สายฟ้า" }[group.attackMode];
  const movement = group.type === "air" ? "อากาศ" : "พื้นดิน";
  const attack = zombieAttackProfile(group.attackMode);
  const stats = [
    ["hp", "HP ต่อตัว", group.hp, ""],
    ["damage", "ดาเมจต่อครั้ง", group.damage, ""],
    ["speed", "ความเร็วเคลื่อนที่", group.speed, " หน่วย/วิ"],
    ["armor", "เกราะ", group.armor, ""],
    ["regen", "ฟื้น HP / วิ", Number.isFinite(group.regenPercent) ? group.regenPercent * 100 : NaN, "%"],
    ["range", "ระยะโจมตี", attack.range, " หน่วย"],
    ["cooldown", "คูลดาวน์โจมตี", attack.cooldown, " วิ"],
    ["count", "จำนวนในด่าน", group.count, " ตัว"],
  ];
  const multiplier = challenge ? CHALLENGES[challenge].rewardMultiplier : (playerData.prestigeBonus?.moneyMultiplier || 1);
  const range = [0,1].map(ticket => coinReward(group, wave, multiplier, ticket, Boolean(challenge)));
  const drops = challenge ? [] : blueprintDrops(group.key, wave);
  dialog.body.innerHTML = `
    <section class="wave-enemy-overview" aria-label="ข้อมูลซอมบี้">
      <div class="wave-enemy-identity">
        <canvas width="112" height="112" aria-hidden="true"></canvas>
        <div><strong class="wave-enemy-level">${challenge ? "เลเวล" : "ด่าน"} ${statNumber(wave)}</strong>
          <span>${movement} · ${mode}${group.isBoss ? " · บอส" : ""}${group.armored ? ` · <span class="wave-enemy-armor">${icon("armor")} มีเกราะ</span>` : ""}</span>
        </div>
      </div>
      <dl class="wave-enemy-stats">${stats.map(([key, label, value, unit]) => `
        <div><dt>${label}</dt><dd data-enemy-stat="${key}">${statNumber(value)}${Number.isFinite(value) ? unit : ""}</dd></div>`).join("")}</dl>
    </section>
    <section class="wave-enemy-rewards" aria-label="รางวัลต่อตัว">
      <div class="wave-enemy-reward-head"><h3>รางวัลต่อตัว</h3><span class="wave-enemy-coins">${icon("coin")} ${range.join("–")} ${challenge ? "เหรียญท้าทาย" : "เหรียญ"}</span></div>
      ${drops.length ? `<ul class="print-sources wave-enemy-drops" aria-label="พิมพ์เขียวและโอกาสดรอป">${drops.map(d=>`<li data-blueprint-drop="${d.type}"><span><img src="${blueprintArt(d.type)}" alt="" width="26" height="26"><span>${towerName(d.type)}</span></span><b>${d.percent}%</b></li>`).join("")}</ul><small class="wave-enemy-drop-note">ดรอปสูงสุด 1 แผ่นต่อตัว</small>` : ""}
    </section>
    <small class="wave-enemy-note">${group.isBoss
      ? `<b>คำราม</b> · หลังสูดลม บอสโจมตีป้อมในรัศมี ${BOSS_ROAR.radius} หน่วย ${BOSS_ROAR.pulses} ครั้ง ห่างกัน ${BOSS_ROAR.interval} วิ`
      : group.key === "brute_ground"
        ? `<b>ระเบิดพิษ</b> · เมื่อตายจะระเบิดในรัศมี ${BRUTE_POISON.radius} หน่วย ทิ้งบ่อพิษ ${BRUTE_POISON.poolSeconds} วิ ป้อมในบ่อเสีย HP ทุกวินาที`
        : "ค่าก่อนคริติคอลและผลของป้อม · ท่าโจมตีอาจนานกว่าคูลดาวน์"}</small>`;
  drawZombiePortrait(dialog.body.querySelector("canvas"), group.key, playerData.zombieSkin.equipped[group.key]);
}

function buildItem(group, wave, challenge) {
  const item = document.createElement("button");
  item.type = "button";
  item.className = "wave-preview-item" + (group.isBoss ? " wave-preview-item--boss" : "");
  item.dataset.enemy = group.key;

  const iconWrap = document.createElement("span");
  iconWrap.className = "wave-preview-icon";

  const canvas = document.createElement("canvas");
  canvas.width = ICON_SIZE;
  canvas.height = ICON_SIZE;
  const key = group.key;
  const cfg = ENEMY_BASE[key];
  const traits = zombieTraits(cfg);
  const labels = [cfg.type === "air" ? "อากาศ" : "พื้นดิน",
    ({ melee: "ประชิด", ranged: "ยิงไกล", lightning: "สายฟ้า" })[cfg.attackMode]];
  if (group.isBoss) labels.unshift("บอส");
  if (group.armored) labels.push("เกราะ");
  canvas.setAttribute("aria-hidden", "true");
  item.setAttribute("aria-haspopup", "dialog");
  item.setAttribute("aria-label", `ดูรายละเอียด ${cfg.name} ${group.count} ตัว · ${labels.join(" · ")} · ${traits.label}`);
  item.title = item.getAttribute("aria-label");
  item.addEventListener("click", () => {
    // Safari touch/click does not always focus buttons. Preserve the opener
    // so the existing dialog stack restores focus after closing.
    item.focus({ preventScroll: true });
    openWaveEnemyDetails(group, wave, challenge);
  });
  drawZombiePortrait(canvas, key, playerData.zombieSkin.equipped[key]);
  iconWrap.appendChild(canvas);

  // เตือนพิเศษ: เกราะ / อากาศ ให้ตัดสินใจสลับป้อมได้ทันที (ตรงตามที่ ROADMAP.md ระบุ)
  if (group.armored) {
    const badge = document.createElement("span");
    badge.className = "wave-preview-badge wave-preview-badge--armor";
    badge.innerHTML = icon("armor");
    badge.title = "มีเกราะ — ต้องมีป้อมเจาะเกราะ";
    iconWrap.appendChild(badge);
  }

  const count = document.createElement("span");
  count.className = "wave-preview-count";
  count.textContent = `×${group.count}`;
  // Keep the quantity outside the portrait so it never covers the art.
  item.append(iconWrap, count);

  const name = document.createElement("span");
  name.className = "wave-preview-name";
  name.textContent = cfg.name;
  item.appendChild(name);

  const meta = document.createElement("span");
  meta.className = "wave-preview-meta";
  meta.innerHTML = (group.isBoss ? icon("boss") : "") + traits.html;
  const tags = document.createElement("span");
  tags.className = "wave-preview-tags";
  // Boss names and the gold card already identify the boss; avoid repeating that
  // word so its movement, attack and armor remain readable on narrow screens.
  tags.textContent = labels.filter(label => label !== "บอส").join(" · ");
  meta.appendChild(tags);
  item.appendChild(meta);

  return item;
}

export function renderWavePreview(preview) {
  if (!listEl) return;
  const roster = preview || [];
  const wave = state.wave;
  const challenge = state.challengeSession?.id || null;
  // Include the actual stat payload and mode. Equal counts/skins in later
  // waves must not retain a click handler with the previous wave's numbers.
  const key = JSON.stringify([wave, challenge, roster.map(group => [
    group, playerData.zombieSkin.equipped[group.key],
  ])]);
  if (key === renderedRoster) return;
  renderedRoster = key;
  clientAnalytics.record("wave_preview");
  listEl.replaceChildren(...roster.map(group => buildItem(group, wave, challenge)));
}

const partsArt = new URL("../../assets/art/modules/parts.webp", import.meta.url).href;

function waveGainMarkup(summary) {
  const { loot = {}, bonus, challengeClear, moduleParts, firstClearGold } = summary;
  const challenge = Boolean(challengeClear);
  const gains = [];
  const add = (name, count, unit, markup, description, details = "") => {
    if (!(Number(count) > 0)) return;
    gains.push({ name, count: Number(count), unit, markup, description, details, wave: summary.wave });
  };
  const currency = (type, count, isChallenge = false, banked = false) => {
    const { unit, iconName } = getCurrency(type, isChallenge);
    const description = banked ? "รางวัลจากการผ่านภารกิจท้าทายที่ได้รับเข้าคลังหลัก"
      : isChallenge ? "ทรัพยากรสำหรับใช้ในรอบท้าทายนี้"
      : type === "money" ? "ใช้สำหรับอัปเกรดป้อมและวิจัยป้อม"
        : "ใช้สร้างป้อมจากพิมพ์เขียวและพัฒนาป้อม";
    add(unit, count, unit, currencyAmount(type, count, false, isChallenge), description,
      `<div class="reward-detail-art">${icon(iconName)}</div>`);
  };
  // First-clear rewards share campaign currency with combat loot. Challenge
  // rewards deposited in the main wallet stay distinct from challenge loot.
  currency("money", Number(loot.money || 0) + (challenge ? 0 : Number(firstClearGold || 0)), challenge);
  const exp = Number(loot.exp || 0);
  add("ค่าประสบการณ์", exp, "EXP", `<span class="wave-exp">+${exp.toLocaleString("en-US")} EXP</span>`,
    "สะสมค่าประสบการณ์เพื่อเพิ่มยศผู้เล่น");
  currency("diamond", Number(loot.diamonds || 0) + (challenge ? 0 : Number(bonus || 0)), challenge);
  for (const [type, count] of Object.entries(loot.blueprints || {})) {
    const recipe = BLUEPRINTS[type];
    if (!recipe) continue;
    add(`พิมพ์เขียว${towerName(type)}`, count, "แผ่น", blueprintPickup(type, count),
      recipe.reason, `<img class="reward-detail-image" src="${blueprintArt(type)}" alt="">
        <dl class="reward-detail-facts">
          <div><dt>ความหายาก</dt><dd>${BLUEPRINT_TIERS[recipe.tier]}</dd></div>
          <div><dt>ใช้สร้างป้อม 1 ตัว</dt><dd>${statNumber(recipe.sheets)} แผ่น · ${currencyAmount("diamond", recipe.diamonds, true)}</dd></div>
        </dl>`);
  }
  const supplies = new Map();
  for (const type of summary.supplies || []) supplies.set(type, (supplies.get(type) || 0) + 1);
  for (const [type, count] of supplies) add(towerName(type), count, "ป้อม",
    `<span class="reward-supply">${icon("turret")} ${towerName(type)} +${count}</span>`,
    "ป้อมรางวัลที่ได้รับเข้าคลัง", `<div class="reward-detail-art">${icon("turret")}</div>`);
  if (challenge) {
    currency("money", challengeClear.rewardMoney, false, true);
    currency("diamond", challengeClear.rewardDiamonds, false, true);
  }
  const parts = Number(moduleParts || 0);
  add("ชิ้นส่วนโมดูล", parts, "ชิ้น", `<span class="wave-parts"><img src="${partsArt}" alt="" width="20" height="20">+${statNumber(parts)}</span>`,
    "ใช้สร้างโมดูลในคลังโมดูล", `<img class="reward-detail-image" src="${partsArt}" alt="">`);
  displayedGains = gains;
  return gains.map((gain, index) => `<button type="button" class="wave-reward-item" data-reward-index="${index}"
    aria-haspopup="dialog" aria-label="ดูรายละเอียด ${gain.name} ${statNumber(gain.count)} ${gain.unit}">${gain.markup}</button>`).join("");
}

// Prefer the actual hit (including icon and number). Only a tap in empty
// space within the reward group may snap to a nearby visible reward. Do not
// guess between equally near items, reach outside the scroller or steal
// a scroll gesture. Native button click also supports keyboard activation.
function inspectReward(event) {
  const moved = rewardPointer?.moved;
  rewardPointer = null;
  if (event.detail !== 0 && moved) return;
  if (rewardsEl.hidden || rewardsEl.closest("[inert]")) return;
  let button = event.target.closest("button[data-reward-index]");
  if (!button) {
    if (!event.detail || (event.target !== rewardsEl && !event.target.matches(".banked-loot"))) return;
    // Defeat explanation is not a hit area for the banked reward chips.
    const group = rewardsEl.querySelector(".banked-loot") || rewardsEl;
    const bounds = group.getBoundingClientRect();
    const clip = rewardsEl.getBoundingClientRect();
    const x = event.clientX, y = event.clientY;
    if (x < Math.max(bounds.left, clip.left) || x > Math.min(bounds.right, clip.right) ||
        y < Math.max(bounds.top, clip.top) || y > Math.min(bounds.bottom, clip.bottom)) return;
    const near = [...group.querySelectorAll("[data-reward-index]")].map(el => {
      const box = el.getBoundingClientRect();
      const left = Math.max(box.left, clip.left), right = Math.min(box.right, clip.right);
      const top = Math.max(box.top, clip.top), bottom = Math.min(box.bottom, clip.bottom);
      if (left >= right || top >= bottom) return { el, distance: Infinity };
      return { el, distance: Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom)) };
    }).sort((a, b) => a.distance - b.distance);
    if (!near.length || near[0].distance > 10 ||
        (near[1] && near[1].distance - near[0].distance < 1)) return;
    button = near[0].el;
  }
  const gain = displayedGains[Number(button.dataset.rewardIndex)];
  if (!gain) return;
  button.focus({ preventScroll: true });
  const dialog = openMenuDialog("waveRewardDetails", gain.name, "wave-reward-details");
  if (!dialog) return;
  dialog.body.innerHTML = `<div class="reward-detail-heading">
    <span>ได้รับจากด่าน ${statNumber(gain.wave)}</span>
    <strong data-reward-count>${statNumber(gain.count)} <small>${gain.unit}</small></strong>
    </div>${gain.details}<p class="reward-detail-description">${gain.description}</p>`;
  // The post-save result view contains ordinary, already-earned rewards. An
  // optional banner never changes these amounts or turns them into an ad claim.
  if (state.lastWaveRewards?.wave === gain.wave && state.planning && !state.waveCompleting && !state.settlementError) {
    const summary = document.createElement("section");
    summary.className = "wave-result-summary";
    const heading = document.createElement("h3"); heading.textContent = "สรุปผลด่าน " + statNumber(gain.wave);
    const gains = document.createElement("ul");
    for (const item of displayedGains) {
      const row = document.createElement("li"); row.textContent = `${item.name} ${statNumber(item.count)} ${item.unit}`;
      gains.append(row);
    }
    summary.append(heading, gains); dialog.body.append(summary);
    mountAdPlacement(dialog.body, "after_battle");
    void mountBannerPlacement(dialog.body, "banner_wave_result");
  }
}

export function showWaveRewards(summary) {
  state.lastWaveRewards = summary;
  if (!rewardsEl) return;
  rewardsEl.hidden = false;
  rewardsEl.classList.add("wave-reward-gains");
  rewardsEl.dataset.rewardWave = String(summary.wave);
  rewardsEl.innerHTML = waveGainMarkup(summary);
  mountAdPlacement(rewardsEl, "wave_reward_bonus");
}

export function showWaveDefeat(summary) {
  const { wave, reason = "all_down", deaths, boss, rangedLeft } = summary;
  state.lastWaveDefeat = summary;
  if (!rewardsEl) return;
  rewardsEl.hidden = false;
  rewardsEl.classList.remove("wave-reward-gains");
  delete rewardsEl.dataset.rewardWave;
  const bossHealth = boss == null ? "" : ` · บอสเหลือ ${Math.max(0, Math.ceil(boss.hp)).toLocaleString("en-US")} HP (${Math.max(0, Math.ceil(100 * boss.hp / boss.maxHp))}%)`;
  const tip = rangedLeft ? "ลองใช้ป้อมถึกรับหน้าและฮีลช่วยฟื้น" : "จัดทีมแล้วลองเวฟเดิมอีกครั้ง";
  const outcome = reason === "retreated" ? "ถอนกำลังจากเวฟ" : reason === "timeout" ? "หมดเวลาภารกิจ" : "ป้อมแตกครบ · แพ้เวฟ";
  displayedGains = [];
  const saved = summary.loot ? waveGainMarkup(summary) : "";
  rewardsEl.textContent = `${outcome} ${wave} · ป้อมพัง ${deaths} ครั้ง${bossHealth} · ${tip}`;
  if (saved) rewardsEl.insertAdjacentHTML("beforeend", `<span class="banked-loot">เก็บได้ ${saved}</span>`);
}

export function showWavePreview() {
  if (!panelEl) return;
  const level = state.challengeSession ? "เลเวล" : "เวฟ";
  if (labelEl) labelEl.textContent = state.lastWaveDefeat
    ? `ลอง${level} ${state.wave} อีกครั้ง`
    : `ศัตรู${level} ${state.wave}${state.wavePrepping ? " ถัดไป" : ""}`;
  renderWavePreview(state.nextWavePreview);
  // ไม่มีอะไรให้โชว์ (เช่น preview ว่างเพราะ error) ก็ไม่ต้องเปิดแผงเปล่าๆ
  if (!state.nextWavePreview || state.nextWavePreview.length === 0) {
    panelEl.style.display = "none";
    return;
  }
  panelEl.style.display = "flex";
}

export function hideWavePreview(keepRewards = false) {
  if (!keepRewards) {
    state.lastWaveRewards = null;
    state.lastWaveDefeat = null;
  }
  if (rewardsEl && !keepRewards) {
    rewardsEl.hidden = true;
    displayedGains = [];
    rewardPointer = null;
    delete rewardsEl.dataset.rewardWave;
  }
  if (!panelEl) return;
  panelEl.style.display = "none";
  panelEl.dataset.autoplay = "false";
  panelEl.closest("#battleView")?.classList.remove("auto-preparing");
}

export function openPracticePicker(start) {
  const max = playerData.bestWave - 1;
  if (max < 1 || state.challengeSession) return;
  const dialog = openMenuDialog("practicePicker", "เลือกด่านฟาร์ม", "practice-picker");
  if (!dialog) return;
  dialog.body.innerHTML = `<div class="stage-controls"><label for="practiceStage">ด่านที่ผ่านแล้ว</label>
    <button class="stage-step" data-step="-1" aria-label="ด่านก่อนหน้า">−</button><input id="practiceStage" type="number" inputmode="numeric" min="1" max="${max}" value="${practiceWave(playerData.bestWave)}">
    <button class="stage-step" data-step="1" aria-label="ด่านถัดไป">+</button><small>/ ${max}</small></div>
    <div class="practice-intel"></div><button class="primary-action" id="startPractice">เริ่มด่านฟาร์ม</button>`;
  const input = dialog.body.querySelector("input"), intel = dialog.body.querySelector(".practice-intel"), go = dialog.body.querySelector("#startPractice");
  let groups;
  function preview() {
    const wave = input.valueAsNumber;
    go.disabled = !Number.isSafeInteger(wave) || wave < 1 || wave > max;
    groups = go.disabled ? [] : previewRoster(waveRoster(wave));
    if (go.disabled) { intel.textContent = `เลือกด่าน 1–${max}`; return; }
    const types = new Set(groups.flatMap(g => blueprintDrops(g.key, wave).map(d => d.type)));
    intel.innerHTML = `<h3>ศัตรูในด่าน ${wave}</h3><div class="preview-types" role="group" aria-label="ศัตรูในด่าน ${wave}"></div>
      <h3>พิมพ์เขียวที่พบ</h3><div class="practice-prints">${[...types].map(t=>`<span><img width="26" height="26" src="${blueprintArt(t)}" alt=""> ${towerName(t)}</span>`).join("")}</div>
      ${wave % 10 === 0 ? "<small>ผ่านบอสซ้ำได้รับ 2 เพชร และชิ้นส่วนโมดูล 2 ชิ้น</small>" : ""}`;
    const roster = intel.querySelector(".preview-types");
    groups.forEach((group, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "practice-enemy" + (group.isBoss ? " practice-enemy--boss" : "");
      button.dataset.enemyIndex = String(index);
      button.dataset.enemy = group.key;
      const label = `${ENEMY_BASE[group.key].name} ×${group.count}`;
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-haspopup", "dialog");
      button.title = label;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = ICON_SIZE;
      canvas.setAttribute("aria-hidden", "true");
      const count = document.createElement("span");
      count.className = "practice-enemy-count";
      count.textContent = `×${group.count}`;
      button.append(canvas, count);
      roster.append(button);
      drawZombiePortrait(canvas, group.key, playerData.zombieSkin.equipped[group.key]);
    });
  }
  input.oninput = preview;
  dialog.body.onclick = e => {
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.dataset.step) { input.value = Math.max(1, Math.min(max, (input.valueAsNumber || 1) + Number(btn.dataset.step))); preview(); }
    if (btn.dataset.enemyIndex != null) {
      const group = groups[Number(btn.dataset.enemyIndex)];
      if (group) {
        btn.focus({ preventScroll: true });
        openWaveEnemyDetails(group, input.valueAsNumber, null);
      }
    }
    if (btn === go && !go.disabled) { const wave = input.valueAsNumber; dialog.close(); start(wave); }
  };
  preview();
}
