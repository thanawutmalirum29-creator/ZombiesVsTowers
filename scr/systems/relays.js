import { state } from "../core/state.js";
import { isOperational } from "./survival.js";
import { spawnDamage } from "./damageSystem.js";
import { spawnRing } from "./vfxSystem.js";

function nearestTargets(relay, units, count, eligible) {
  return units.filter(eligible)
    .map(target => ({ target, distance: Math.hypot(target.x - relay.x, target.y - relay.y) }))
    .filter(entry => entry.distance <= relay.range)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, count);
}

export function emitSlowPulse(relay, pulse, color = relay.color, skin = "default") {
  const targets = nearestTargets(relay, state.zombies, pulse.count, z => !z.dead && z.hp > 0);
  for (const { target } of targets) {
    const damage = relay.damage * (target.isBoss ? relay.bossDamageFactor : 1);
    const hit = Math.max(1, damage - (target.armor ?? 0));
    target.hp = Math.max(0, target.hp - hit);
    if (target.hp > 0) {
      target.applyPulseSlow(1 - relay.pulseSlow, pulse.duration, pulse.gap, skin);
      spawnDamage(target.x, target.y, Math.floor(hit), "zombie");
    } else {
      target.defeatColor = color;
      if (state.focusedZombie === target) state.focusedZombie = null;
    }
    spawnRing(target.x, target.y, 12, .2, color);
  }
  if (targets.length) spawnRing(relay.x, relay.y, relay.range, .35, color);
}

export function emitBarrier(relay, shield, color = relay.color) {
  const targets = nearestTargets(relay, state.towers, shield.count, t => t !== relay && isOperational(t));
  for (const { target } of targets) {
    const capacity = Math.min(relay.shieldCap, target.maxHp * shield.hpFraction);
    const barrier = target.barrier;
    if (!barrier) {
      target.barrier = { capacity, remaining: capacity, timeLeft: shield.duration };
    } else if (capacity > barrier.capacity) {
      // Upgrade only the difference. Hits already absorbed in this window stay spent.
      barrier.remaining += capacity - barrier.capacity;
      barrier.capacity = capacity;
    } else {
      continue;
    }
    spawnRing(target.x, target.y, 24, .3, color);
  }
}

// Age existing shields before any relay can cast, independent of deployment order.
export function advanceBarriers(towers, dt) {
  for (const tower of towers) {
    if (!tower.barrier) continue;
    tower.barrier.timeLeft -= dt;
    if (tower.barrier.timeLeft <= 1e-9) tower.barrier = null;
  }
}
