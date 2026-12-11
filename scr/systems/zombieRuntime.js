// src/systems/zombieRuntime.js
import { state } from "../core/state.js";
import { canvasRef } from "../core/canvasRef.js";
import { playerData, savePlayerData } from "./playerData.js";
import { updateUI } from "../ui/hud.js";
import { spawnDamage } from "./damageSystem.js";
import { showFieldLoot } from "../ui/fieldLoot.js";
import { api } from "./api.js";
import { burstBrute } from "./brutePoison.js";
import { allTowersDown } from "./survival.js";
import { playSFX } from "./soundSystem.js";
import { BURN_END_SECONDS } from "../data/elementalArt.js";
import { ZOMBIE_ART } from "../render/zombieMotion.js";
import { spawnDeathBurst, spawnRing } from "./vfxSystem.js";
import { addZombieDeath, drawZombieDeaths } from "../render/zombieDeaths.js";
import { equippedZombieSkin, zombieTypeOf } from "../render/zombieSkins/index.js";

// ซอมบี้ที่มาจากเวฟจริงมี groupIndex ผูกกับ active_wave ฝั่ง server — ยิง /wave/kill ไปขอเครดิต
// เงิน/เพชร/exp จริงทันที (server เป็นคนสุ่ม/คำนวณให้ ไม่ใช่ client เดาเอง) แล้วค่อยโชว์ popup
// ตามตัวเลขจริงที่ server ยืนยันกลับมา ไม่ใช่ preview ที่อาจไม่ตรงกับที่ได้จริงอีกต่อไป
async function creditRealKill(z) {
  const field = state;
  const run = field.waveRunId;
  let result;
  try {
    result = await api.killZombie(z.groupIndex, z.rewardOrdinal, z.encounterId);
  } catch (err) {
    console.error("[kill] ขอเครดิตเงินไม่สำเร็จ:", err.message);
    // ไม่ต้องกังวลว่าเงินจะหาย — /wave/complete จะเก็บตกให้ตอนจบเวฟ (ดูหมายเหตุใน backend/routes/wave.js)
    return;
  }

  if (state !== field || field.waveRunId !== run || ["all_down", "retreated", "timeout"].includes(field.waveOutcome)) return;
  state.money = result.state.money;
  state.confirmedMoney = result.state.money;
  state.diamonds = result.state.diamonds;
  state.confirmedDiamonds = result.state.diamonds;
  if (!state.challengeSession) {
    playerData.blueprints = result.state.playerData.blueprints;
    playerData.level = result.state.playerData.level;
    playerData.exp = result.state.playerData.exp;
    playerData.totalMoneyEarned = result.state.playerData.totalMoneyEarned;
    playerData.dailyQuestProgress = result.state.playerData.dailyQuestProgress;
    playerData.dailyQuestDate = result.state.playerData.dailyQuestDate;
    savePlayerData();
  }

  if (result.rewardDiamonds || result.blueprint) playSFX("loot");
  showFieldLoot(z.x, z.y, result.rewardMoney, result.rewardDiamonds, result.blueprint);
  if (result.rewardExp) spawnDamage(z.x, z.y - (result.rewardDiamonds ? 43 : 22), `+${result.rewardExp} EXP`, "exp");

  updateUI();
}

export function drawZombiesLayer() {
  const { ctx } = canvasRef;
  const living = state.zombies.filter(z => !z.dead && z.hp > 0).sort((a, b) => a.y - b.y);
  for (const layer of ["ground", "air"]) {
    drawZombieDeaths(ctx, state.effects.zombieDeaths, layer === "air");
    for (const z of living) if (z.moveType === layer) z.draw(ctx);
  }
}

export function resolveZombieDeaths() {
  let changed = false;
  const issuedKills = [];
  for (let i = state.zombies.length - 1; i >= 0; i--) {
    const z = state.zombies[i];
    if (!z.dead && z.hp > 0) continue;
    state.zombies.splice(i, 1);
    changed = true;
    if (z.dead) continue;
    z.dead = true;
    const type = zombieTypeOf(z);
    const skin = equippedZombieSkin(type);
    const burn = z.status?.burn ?? z.status?.burnEnd;
    if (burn) {
      spawnRing(z.x, z.y, (ZOMBIE_ART[type]?.size ?? 40) * .6,
        z.status.burn ? BURN_END_SECONDS : burn.remaining, burn.color ?? "#ff8b38",
        { kind: "burnEnd", skin: burn.skin });
    }
    if (type === "brute_ground") {
      burstBrute(z, skin);
    } else {
      addZombieDeath(state.effects.zombieDeaths, z, type, skin);
      playSFX(z.isBoss ? "bossFall" : "death");
      spawnDeathBurst(z.x, z.y, z.defeatColor ?? (z.isBoss ? "#ffb000" : "#d84a4a"), !!z.isBoss);
    }
    // Only an enemy issued by the current wave is eligible for kill credit.
    // Art previews and unregistered instances have no economy side effects.
    if (Number.isInteger(z.groupIndex) && z.groupIndex >= 0) issuedKills.push(z);
  }
  // Resolve every death burst in this tick before granting any kill credit.
  if (issuedKills.length && !allTowersDown(state.towers)) {
    state.totalZombiesKilled += issuedKills.length;
    for (const z of issuedKills) creditRealKill(z);
  }
  if (changed) updateUI();
}
