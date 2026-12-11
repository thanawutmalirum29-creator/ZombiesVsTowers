import { state } from "../core/state.js";
import { BRUTE_POISON } from "../data/zombieCombat.js";
import { destroyTower, hitTower } from "../entities/Tower.js";
import { isOperational } from "./survival.js";
import { playSFX } from "./soundSystem.js";
import { addScreenShake } from "./vfxSystem.js";

const { radius, poolSeconds, lingerSeconds, tickSeconds, blastFactor, tickFactor } = BRUTE_POISON;
const epsilon = 1e-9;

function inPool(tower, pool) {
  return (tower.x - pool.x) ** 2 + (tower.y - pool.y) ** 2 <= radius ** 2;
}

function expose(tower, pool, duration) {
  if (tower.poison) {
    // More acid refreshes one status without restarting its heartbeat.
    tower.poison.remaining = Math.max(tower.poison.remaining, duration);
    tower.poison.damage = Math.max(tower.poison.damage, pool.damage);
    tower.poison.skin = pool.skin;
  } else {
    tower.poison = { remaining: duration, untilTick: tickSeconds, damage: pool.damage, skin: pool.skin };
  }
}

function damageTower(tower, amount) {
  hitTower(tower, amount, false, "poison");
  if (tower.hp <= 0) destroyTower(tower);
}

export function burstBrute(zombie, skin) {
  const pool = { x: zombie.x, y: zombie.y, age: 0, skin, damage: Math.max(1, zombie.attackDamage * tickFactor) };
  state.poisonPools.push(pool);
  playSFX(skin === "Songkran" ? "songkranBurst" : "poisonBurst");
  addScreenShake(.8);
  const blast = Math.max(1, zombie.attackDamage * blastFactor);
  for (const tower of state.towers) {
    if (!isOperational(tower) || !inPool(tower, pool)) continue;
    damageTower(tower, blast);
    if (isOperational(tower)) expose(tower, pool, lingerSeconds);
  }
}

// Also used for harmless visual tails during the wave briefing.
export function agePoisonPools(pools, dt) {
  for (let i = pools.length - 1; i >= 0; i--) {
    pools[i].age += dt;
    if (pools[i].age + epsilon >= poolSeconds) pools.splice(i, 1);
  }
}

export function advanceBrutePoison(dt) {
  const pools = state.poisonPools;
  for (const tower of state.towers) {
    if (!isOperational(tower)) {
      tower.poison = null;
      continue;
    }
    for (const pool of pools) {
      if (inPool(tower, pool)) {
        const contact = Math.min(dt, poolSeconds - pool.age);
        expose(tower, pool, contact + lingerSeconds);
      }
    }
    const poison = tower.poison;
    if (!poison) continue;
    poison.untilTick -= Math.min(dt, poison.remaining);
    poison.remaining -= dt;
    while (poison.untilTick <= epsilon && tower.poison) {
      poison.untilTick += tickSeconds;
      damageTower(tower, poison.damage);
    }
    if (poison.remaining <= epsilon) tower.poison = null;
  }
  agePoisonPools(pools, dt);
}
