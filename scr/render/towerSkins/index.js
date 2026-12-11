// scr/render/towerSkins/index.js
import { playerData } from "../../systems/playerData.js";
import { drawEmplacement, drawOutpostTower, drawRelayHead, towerAtlasReady } from "../outpostSprites.js";
import { drawConditionHead, towerConditionFrame, towerConditionSheet } from "../towerCondition.js";
import { FIRE_DURATION, headRecoil, TOWER_MUZZLE, rotatePort, towerShotPaint } from "../../data/towerWeapons.js";
import { drawMuzzleFlash, getVFXEnabled } from "../../systems/vfxSystem.js";
import * as base from "./base.js";
import * as evo1 from "./evo1.js";
import * as songkran from "./songkran.js";
import * as newRoster from "./newRoster.js";
import { drawSpecialFallback } from "./special.js";

export { defaultTowerSkin, SKIN_DATABASE } from "../../data/cosmeticsCatalog.js";

export function equippedTowerSkin(type) {
  return playerData?.skins?.equipped?.[type] || "default";
}

const songkranFallbacks = {
  normal: songkran.drawNormalSongkran,
  rapid: songkran.drawRapidSongkran,
  diamond_cannon: songkran.drawDiamondCannonSongkran,
  pomegranate_storm: songkran.drawPomegranateStormSongkran,
};

const fallbackHeads = {
  normal: base.drawNormalTower,
  normal_evo1: evo1.drawNormalEvo1,
  rapid: base.drawRapidTower,
  rapid_evo1: evo1.drawRapidEvo1,
  diamond_cannon: base.drawDiamondCannon,
  diamond_cannon_evo1: evo1.drawDiamondCannonEvo1,
  soldier: base.drawSoldierTower,
  soldier_evo1: evo1.drawSoldierEvo1,
  sharpshooter1: base.drawSharpshooter1Tower,
  sharpshooter1_evo1: evo1.drawSharpshooter1Evo1,
  gunner: base.drawGunnerTower,
  gunner_evo1: evo1.drawGunnerEvo1,
  lightning: base.drawLightningTower,
  lightning_evo1: evo1.drawLightningEvo1,
  healer: base.drawHealerTower,
  sharpshooter2: base.drawSharpshooter2Tower,
  sharpshooter2_evo1: evo1.drawSharpshooter2Evo1,
  crusher: base.drawCrusherTower,
  storm: base.drawStormTower,
  executioner: base.drawExecutionerTower,
  vanguard: base.drawVanguardTower,
  pomegranate_storm: base.drawPomegranateStorm,
  sentinel: newRoster.drawSentinelTower,
  coil: newRoster.drawCoilTower,
  flak: newRoster.drawFlakTower,
  cryo: newRoster.drawCryoTower,
  artillery: newRoster.drawArtilleryTower,
  seismic: newRoster.drawSeismicTower,
  breacher: newRoster.drawBreacherTower,
  prism_cannon: newRoster.drawPrismCannonTower,
  pulse_relay: drawRelayHead,
  barrier_relay: drawRelayHead,
  glacial_core: drawSpecialFallback,
  chrono_rift: drawSpecialFallback,
  inferno_wall: drawSpecialFallback,
};

export const TOWER_DRAW_REGISTRY = Object.fromEntries(
  Object.keys(fallbackHeads).map(type => [type, (ctx, tower, skin = equippedTowerSkin(type)) => {
    if (drawOutpostTower(ctx, tower, skin)) return;
    const fallback = fallbackHeads[type];
    const draw = skin === "Songkran" ? songkranFallbacks[type] ?? fallback : fallback;
    // Both render paths recoil as one head. The shared flash supplies the skin colours.
    ctx.save();
    ctx.translate(-headRecoil(tower), 0);
    draw(ctx, tower.fireAnim > 0 ? { ...tower, fireAnim: 0 } : tower, skin);
    ctx.restore();
  }])
);

export function towerPort(tower, skin) {
  return TOWER_MUZZLE[tower.type](tower, skin, towerAtlasReady(tower.type, skin));
}

export function drawTowerUnit(ctx, tower, angle, skin = equippedTowerSkin(tower.type), battleTime) {
  ctx.save();
  drawEmplacement(ctx, tower, skin);
  const drawHead = TOWER_DRAW_REGISTRY[tower.type];
  const frame = towerConditionFrame(tower, battleTime);
  const sheet = battleTime !== undefined || frame >= 0 ? towerConditionSheet(tower.type, skin) : null;
  const active = !tower.dead && !tower.destroying;
  ctx.save();
  ctx.rotate(angle);
  if (frame >= 0 && drawHead) {
    const matchingHead = skin === "obsidian" || towerAtlasReady(tower.type, skin);
    drawConditionHead(ctx, matchingHead ? sheet.image : null, frame, tower, skin, drawHead);
  } else {
    drawHead?.(ctx, tower, skin);
  }
  if (active && tower.fireAnim > 0 && getVFXEnabled()) {
    const port = towerPort(tower, skin);
    drawMuzzleFlash(ctx, port, towerShotPaint(tower.type, skin), tower.fireAnim / FIRE_DURATION);
  }
  ctx.restore();
  if (active && tower.healFx > 0 && getVFXEnabled()) {
    const source = rotatePort(towerPort(tower, skin), angle);
    const paint = towerShotPaint(tower.type, skin);
    ctx.globalAlpha *= Math.min(1, tower.healFx / .4);
    ctx.lineCap = "round";
    for (const { dx, dy } of tower.healFxTargets) {
      ctx.beginPath();
      ctx.moveTo(source.x, source.y);
      ctx.lineTo(dx, dy);
      ctx.lineWidth = 3;
      ctx.strokeStyle = paint.color;
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.strokeStyle = paint.core;
      ctx.stroke();
    }
  }
  ctx.restore();
}

