import { state } from "../core/state.js";
import { destroyTower, resolveHealerPulses } from "../entities/Tower.js";
import { allTowersDown, clearHealerPulses, normalizeLethalTowers } from "./survival.js";
import { resolveZombieDeaths } from "./zombieRuntime.js";
import { advanceBrutePoison } from "./brutePoison.js";
import { advanceBarriers } from "./relays.js";
import { fireWallPositions, advanceFireWalls } from "./specialTowers.js";
import { advanceZombieDeaths } from "../render/zombieDeaths.js";

function stopIfAllDown() {
  normalizeLethalTowers(state.towers, destroyTower);
  if (state.waveOutcome !== "active" || !allTowersDown(state.towers)) return false;
  state.waveOutcome = "all_down";
  clearHealerPulses();
  return true;
}

export function updateZombies(dt) {
  for (const z of state.zombies) {
    if (z.dead || z.hp <= 0) continue;
    if (z.isBoss) {
      if (z.bossPhase === 1 && z.hp <= z.maxHp * 0.5) {
        z.bossPhase = 2;
        z.speedMult = 1.25;
        z.updateSpeed();
      } else if (z.bossPhase === 2 && z.hp <= z.maxHp * 0.2) {
        z.bossPhase = 3;
        z.speedMult = 1.5;
        z.updateSpeed();
        z.attackDamage *= 1.3;
      }
    }

    z.update(dt);
    // Lightning can damage several towers in its constructor. Normalize the
    // whole damage phase before another enemy or a later recovery can run.
    if (stopIfAllDown()) return false;
  }
  return true;
}

export function updateProjectiles(dt) {
  for (const group of [state.zombieProjectiles, state.bullets]) {
    for (let i = group.length - 1; i >= 0; i--) {
      const projectile = group[i];
      // An attack event may occur partway through this simulation step. Its new
      // projectile has only existed for the remaining time, not the entire dt.
      const step = projectile.spawnRemainder ?? dt;
      delete projectile.spawnRemainder;
      projectile.update(step);
      if (projectile.hit) group.splice(i, 1);
      if (stopIfAllDown()) return false;
    }
  }
  return true;
}

// One fixed simulation tick; rendering and wall-clock speed live in gameLoop.
// The terminal latch also protects against a second RAF tick while the save
// request for a win/loss is pending.
export function advanceCombatStep(dt) {
  if (state.waveOutcome !== "active") return { status: state.waveOutcome || "ongoing" };
  if (!(dt > 0) || !Number.isFinite(dt)) return { status: "ongoing" };

  advanceZombieDeaths(state.effects.zombieDeaths, dt);
  clearHealerPulses();
  if (stopIfAllDown()) return { status: "all_down" };
  advanceBarriers(state.towers, dt);
  advanceBrutePoison(dt);
  if (stopIfAllDown()) return { status: "all_down" };
  for (const tower of state.towers) tower.update(dt);
  if (stopIfAllDown()) return { status: "all_down" };
  resolveHealerPulses();
  const firePositions = fireWallPositions();
  if (!updateZombies(dt)) return { status: "all_down" };
  advanceFireWalls(dt, firePositions);
  if (!updateProjectiles(dt)) return { status: "all_down" };
  if (stopIfAllDown()) return { status: "all_down" };

  // A last enemy and last tower dying together is a defeat. Only surviving
  // frames resolve kills or request the wave-complete reward.
  resolveZombieDeaths();
  if (stopIfAllDown()) return { status: "all_down" };
  if (state.zombiesTotalThisWave > 0 && state.zombiesPendingSpawn === 0 && state.zombies.length === 0 &&
      !state.towers.some(tower => tower.poison)) {
    state.waveOutcome = "clear";
    clearHealerPulses();
    return { status: "clear" };
  }
  return { status: "ongoing" };
}
