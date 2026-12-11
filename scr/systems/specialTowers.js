import { state } from "../core/state.js";
import { equippedTowerSkin } from "../render/towerSkins/index.js";
import { canvasRef } from "../core/canvasRef.js";
import { specialStats, FIELD_FIRE_WIDTH } from "../data/specialTowers.js";
import { BOSS_ROAR } from "../data/zombieCombat.js";
import { freezeZombie, canFreeze, canRewind, rewindZombie, applyBurn } from "./statusEffects.js";
import { spawnRing } from "./vfxSystem.js";
import { spawnDamage } from "./damageSystem.js";
export function pickRandomTargets(candidates,count,random=Math.random) {
  const pool=[...candidates], picked=[];
  while(pool.length && picked.length<count) {
    const i=Math.min(pool.length-1,Math.max(0,Math.floor(random()*pool.length)));
    picked.push(pool.splice(i,1)[0]);
  }
  return picked;
}
export function castSpecialTower(tower,field=state,random=Math.random) {
  const a=specialStats(tower.type,tower.level), color=tower.color;
  if (!a) return false;
  const skin = equippedTowerSkin(tower.type);
  if (tower.type==="glacial_core") {
    const targets=field.zombies.filter(z=>canFreeze(z) && Math.hypot(z.x-tower.x,z.y-tower.y)<=tower.range)
      .sort((u,v)=>Math.hypot(u.x-tower.x,u.y-tower.y)-Math.hypot(v.x-tower.x,v.y-tower.y)).slice(0,a.count);
    for (const z of targets) freezeZombie(z, a, skin);
    if (targets.length) spawnRing(tower.x, tower.y, tower.range, .45, color, { kind: "freezePulse", skin });
    return targets.length>0;
  }
  if(tower.type==="chrono_rift") {
    const targets=pickRandomTargets(field.zombies.filter(z=>canRewind(z,a)),a.count,random);
    for(const z of targets) {
      rewindZombie(z, a, BOSS_ROAR.cooldown, skin);
    }
    if(targets.length) spawnRing(tower.x,tower.y,34,.4,color);
    return targets.length>0;
  }
  // Cast only when enemies are approaching the central strip or inside it.
  // Keep existing fire even if its tower collapses.
  const height=canvasRef.canvas?.height || 800, y=height*.5, half=FIELD_FIRE_WIDTH/2;
  if (!field.zombies.some(z=>!z.dead&&z.hp>0&&z.y<=y+half&&z.y>=y-half-Math.max(90,(z.speed??70)*.8))) return false;
  field.fireWalls ??= [];
  field.fireWalls.push({ y, half, remaining:a.duration, duration:a.duration,
    dps:tower.damage, burnDps:tower.damage*a.burnRatio, burnDuration:a.burnDuration, color, skin });
  spawnRing(tower.x,tower.y,25,.3,color);
  return true;
}
// Fraction of a simulation step spent in a horizontal strip, including fast crossings.
export function stripInterval(y0,y1,y,half) {
  const low=y-half,high=y+half,dy=y1-y0;
  if(Math.abs(dy)<1e-9) return y0>=low&&y0<=high?[0,1]:null;
  const a=(low-y0)/dy,b=(high-y0)/dy;
  const start=Math.max(0,Math.min(a,b)),end=Math.min(1,Math.max(a,b));
  return end>start?[start,end]:null;
}
// Snapshot AFTER all towers cast, so teleport paths never count as traversing a wall.
export function fireWallPositions(field=state) {
  return field.fireWalls?.length ? new Map(field.zombies.map(z=>[z,z.y])) : null;
}
export function advanceFireWalls(dt,positions,field=state,onHit=(z,hit)=>spawnDamage(z.x,z.y,Math.max(1,Math.round(hit)),"zombie")) {
  const walls=field.fireWalls;
  if(!walls?.length||!positions) return;
  for(const z of field.zombies) {
    if(z.dead||z.hp<=0) continue;
    const intervals=[];
    for(const wall of walls) {
      const overlap=stripInterval(positions.get(z)??z.y,z.y,wall.y,wall.half);
      if(!overlap) continue;
      const end=Math.min(overlap[1],wall.remaining/dt);
      if(end>overlap[0]) intervals.push({start:overlap[0],end,wall});
    }
    if(!intervals.length) continue;
    // Integrate the strongest wall at every time interval (never sum overlaps).
    const cuts=[...new Set(intervals.flatMap(i=>[i.start,i.end]))].sort((a,b)=>a-b);
    let hit=0,strongest=null;
    for(let i=1;i<cuts.length;i++) {
      const mid=(cuts[i-1]+cuts[i])/2;
      const active=intervals.filter(v=>v.start<=mid&&v.end>=mid).sort((a,b)=>b.wall.dps-a.wall.dps);
      if(!active.length) continue;
      const wall=active[0].wall;
      hit+=wall.dps*(cuts[i]-cuts[i-1])*dt;
      if(!strongest||wall.burnDps>strongest.burnDps) strongest=wall;
    }
    if(!(hit>0)) continue;
    // Continuous environmental heat bypasses flat per-projectile armor.
    z.hp=Math.max(0,z.hp-hit);
    // Aggregate floating damage numbers rather than spawning one per tick.
    z.wallDamagePopup=(z.wallDamagePopup??0)+hit;
    z.wallDamageTime=(z.wallDamageTime??0)+dt;
    if(z.hp<=0 || z.wallDamageTime>=.5) {
      onHit(z,z.wallDamagePopup);z.wallDamagePopup=0;z.wallDamageTime=0;
    }
    if(z.hp<=0) z.defeatColor=strongest.color;
    else applyBurn(z,strongest.burnDps,strongest.burnDuration,strongest.color,strongest.skin);
  }
  for(let i=walls.length-1;i>=0;i--) if((walls[i].remaining-=dt)<=1e-9) walls.splice(i,1);
}

