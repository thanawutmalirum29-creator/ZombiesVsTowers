import { THAW_FX_SECONDS, BURN_END_SECONDS } from "../data/elementalArt.js";

// Status timers are simulation seconds, never wall-clock/render time.
const EPS = 1e-9;
export function newStatus() {
  return { frozen: 0, freezeImmunity: 0, thaw: null, burn: null, rewindImmunity: 0, bossRewound: false, rewindFx: null };
}
export function statusOf(z) { return z.status ??= newStatus(); }
export function slowFactor(z) {
  return Math.min(z.cryoFactor ?? 1, z.pulse?.factor ?? 1, z.status?.thaw?.factor ?? 1);
}
export function movementFactor(z) { return z.status?.frozen > EPS ? 0 : slowFactor(z); }
export function canFreeze(z) {
  return !z.dead && z.hp > 0 && !(z.status?.frozen > EPS) && !(z.status?.freezeImmunity > EPS);
}
export function freezeZombie(z, ability, skin = "default") {
  if (!canFreeze(z)) return false;
  const s = statusOf(z);
  s.frozen = ability.freeze * (z.isBoss ? ability.bossFactor : 1);
  s.freezeImmunity = s.frozen + (z.isBoss ? ability.bossImmunity : ability.immunity);
  s.freezeSkin = skin;
  s.pendingThaw = { factor: 1-ability.slow, remaining: ability.thawDuration, skin };
  z.vx = z.vy = 0;
  z.updateSpeed?.();
  return true;
}
export function canRewind(z, ability) {
  return !z.dead && z.hp > 0 && Number.isFinite(z.spawnX) && Number.isFinite(z.spawnY)
    && z.y - z.spawnY >= ability.minTravel
    && !(z.status?.rewindImmunity > EPS) && !(z.isBoss && z.status?.bossRewound);
}
export function rewindZombie(z, ability, roarCooldown = 0, skin = "default") {
  if (!canRewind(z,ability)) return false;
  const s = statusOf(z);
  s.rewindFx = { x: z.x, y: z.y, toX: z.spawnX, toY: z.spawnY, remaining: .55, duration: .55, skin };
  s.rewindImmunity = ability.immunity;
  if (z.isBoss) s.bossRewound = true;
  // Do not reconstruct the entity or touch HP, reward identity, phases or status timers.
  // Cancel committed attacks at the old position; already released projectiles remain.
  if (z.roar) z.roarCooldown = Math.max(z.roarCooldown || 0, roarCooldown);
  z.attackAnimation = null;
  z.roar = null;
  z.x = z.spawnX; z.y = z.spawnY;
  z.vx = z.vy = 0;
  z.targetTower = null;
  z.retargetDelay = 0;
  z.inWanderZone = false;
  z.wanderTimer = 0;
  z.moving = false;
  return true;
}
export function applyBurn(z,dps,duration,color="#ff8b38",skin="default") {
  if (z.dead || z.hp <= 0 || !(dps>0) || !(duration>0)) return;
  const s = statusOf(z), old = s.burn;
  // Weaker fire never prolongs a stronger burn. Equal fire refreshes it.
  if (!old || dps >= old.dps-EPS) {
    s.burnEnd = null;
    s.burn = { dps, remaining:Math.max(duration,old?.dps===dps ? old.remaining : 0), color, skin, popup:old?.popup ?? 0, popupTime:old?.popupTime ?? 0 };
  }
}
// Returns unfrozen time for AI/attacks. Burn still hurts frozen targets.
export function advanceStatus(z,dt,onBurn=()=>{}) {
  const s = statusOf(z);
  const frozenTime = Math.min(dt,s.frozen);
  const active = dt-frozenTime;
  s.frozen = Math.max(0,s.frozen-dt);
  s.freezeImmunity = Math.max(0,s.freezeImmunity-dt);
  s.rewindImmunity = Math.max(0,s.rewindImmunity-dt);
  if (s.rewindFx && (s.rewindFx.remaining-=dt)<=EPS) s.rewindFx=null;
  if (frozenTime>0 && s.frozen<=EPS) {
    s.frozen=0; s.thaw=s.pendingThaw; s.pendingThaw=null; s.thawFx=THAW_FX_SECONDS;
    z.updateSpeed?.();
  }
  if (s.thawFx>0) s.thawFx=Math.max(0,s.thawFx-active);
  if (s.thaw) {
    s.thaw.remaining -= active;
    if (s.thaw.remaining<=EPS) {s.thaw=null;z.updateSpeed?.();}
  }
  if (s.burnEnd && (s.burnEnd.remaining -= dt) <= EPS) s.burnEnd = null;
  if (s.burn) {
    const b=s.burn, elapsed=Math.min(dt,b.remaining);
    const hit=Math.min(z.hp,b.dps*elapsed);
    z.hp=Math.max(0,z.hp-hit); b.remaining-=elapsed; b.popup+=hit; b.popupTime+=elapsed;
    if (b.popupTime>=.5 || b.remaining<=EPS || z.hp<=0) {
      if (b.popup>0) onBurn(z,b.popup);
      b.popup=0;b.popupTime=0;
    }
    if (z.hp<=0) z.defeatColor=b.color;
    if (b.remaining<=EPS) {
      s.burn = null;
      const remaining = BURN_END_SECONDS - (dt - elapsed);
      if (remaining > EPS) s.burnEnd = { skin: b.skin, remaining };
    }
  }
  return Math.max(0,active);
}
export function statusSummary(z) {
  const s=z.status, out=[];
  const factor=slowFactor(z);
  if (s?.frozen>EPS) out.push("แช่แข็ง "+s.frozen.toFixed(1)+" วิ");
  if (factor<1-EPS) {
    const sources=[
      {factor:z.cryoFactor??1,time:Math.max(0,(1-(z.cryoFactor??1))/1.2)},
      {factor:z.pulse?.factor??1,time:Math.max(0,(z.pulse?.timeLeft??0)-(z.pulse?.gap??0))},
      {factor:s?.thaw?.factor??1,time:s?.thaw?.remaining??0}
    ];
    const time=Math.max(0,...sources.filter(v=>Math.abs(v.factor-factor)<EPS).map(v=>v.time));
    out.push("Slow "+Math.round((1-factor)*100)+"% · "+time.toFixed(1)+" วิ");
  }
  if (s?.burn) out.push("เผาไหม้ "+s.burn.dps.toFixed(1)+"/วิ · "+s.burn.remaining.toFixed(1)+" วิ");
  if (s?.rewindImmunity>EPS) out.push("กันย้อน "+s.rewindImmunity.toFixed(1)+" วิ");
  if (s?.bossRewound && !(s.rewindImmunity>EPS)) out.push("บอสย้อนแล้ว");
  return out;
}

