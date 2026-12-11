// Headless adapter for the production combat step. Only presentation, asset
// transport and reward persistence are stubbed; no combat source is rewritten.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const noop = "()=>{}";
const stubs = {
  "scr/systems/damageSystem.js": `export const spawnDamage=${noop},addExp=${noop};`,
  "scr/systems/bloodSystem.js": `export const spawnBlood=${noop};`,
  "scr/systems/soundSystem.js": `export const playSFX=${noop};`,
  "scr/systems/vfxSystem.js": `export const spawnRing=${noop},spawnImpact=${noop},addScreenShake=${noop},spawnDeathBurst=${noop};export const getVFXEnabled=()=>false;`,
  "scr/systems/playerData.js": `export const playerData={level:1,exp:0,totalMoneyEarned:0};export const savePlayerData=${noop};`,
  "scr/systems/api.js": "export const api={killZombie:()=>new Promise(()=>{})};",
  "scr/ui/hud.js": `export const updateUI=${noop};`,
  "scr/ui/fieldLoot.js": `export const showFieldLoot=${noop};`,
  "scr/render/towerSkins/index.js": `import{TOWER_MUZZLE}from'../../data/towerWeapons.js';export const equippedTowerSkin=()=>"default",drawTowerUnit=${noop};export const towerPort=(t,s)=>TOWER_MUZZLE[t.type](t,s,true);`,
  "scr/render/zombieSkins/index.js": `import{ENEMY_BASE}from'../../data/waveConfig.js';export const equippedZombieSkin=()=>"default",renderZombie=${noop};export function zombieTypeOf(z){return z.subtype&&Object.hasOwn(ENEMY_BASE,z.subtype)?z.subtype:z.isBoss?'boss_'+z.moveType:z.moveType+'_'+z.attackMode;}`,
};

export async function createProductionLab() {
  if (!vm.SourceTextModule) throw new Error("Run with node --experimental-vm-modules");
  let randomState = 1;
  const math = Object.create(Math);
  math.random = () => { randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0; return randomState / 4294967296; };
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/art/zombie-attacks/manifest.json")));
  const context = vm.createContext({ console, Math: math, Date, performance, Promise, URL,
    fetch: async url => {
      if (!String(url).endsWith("/assets/art/zombie-attacks/manifest.json")) throw new Error("Unexpected lab fetch");
      return { ok: true, json: async () => manifest };
    },
  });
  const modules = new Map();
  function moduleFor(rel) {
    if (modules.has(rel)) return modules.get(rel);
    const source = stubs[rel] ?? fs.readFileSync(path.join(ROOT, rel), "utf8");
    const module = new vm.SourceTextModule(source, { context, identifier: rel,
      initializeImportMeta(meta) { meta.url = pathToFileURL(path.join(ROOT, rel)).href; },
    });
    modules.set(rel, module); return module;
  }
  const main = new vm.SourceTextModule(`
    import * as state from './scr/core/state.js';
    import * as tower from './scr/entities/Tower.js';
    import * as zombie from './scr/entities/Zombie.js';
    import * as upgrades from './scr/data/towerUpgrades.js';
    import * as types from './scr/data/towerTypes.js';
    import * as generator from './scr/systems/waveGenerator.js';
    import * as scaling from './scr/systems/waveScaling.js';
    import * as survival from './scr/systems/survival.js';
    import * as combat from './scr/systems/combatStep.js';
    import * as attacks from './scr/render/zombieAttacks.js';
    export {state,tower,zombie,upgrades,types,generator,scaling,survival,combat,attacks};`, { context, identifier: "master.js" });
  await main.link((specifier, from) => moduleFor(path.posix.normalize(path.posix.join(path.posix.dirname(from.identifier), specifier))));
  await main.evaluate();
  const n = main.namespace, { state } = n.state;
  await n.attacks.loadZombieAttackManifest();
  n.zombie.setZombieMapConfig({ width: 400, height: 775 });

  function setup(team, { level, envelope = false } = {}) {
    for (const key of ["towers", "zombies", "bullets", "zombieProjectiles"]) state[key] = [];
    state.buildSlots = n.state.buildSlotLayout();
    state.focusedZombie = null;
    state.waveOutcome = "active";
    state.planning = false; state.waveStarting = false; state.wavePrepping = false; state.waveCompleting = false; state.isGameOver = false;
    state.totalZombiesKilled = 0;
    state.poisonPools.length = 0;
    n.survival.clearHealerPulses();
    for (let i = 0; i < team.length; i++) {
      let spec = team[i]; if (!spec) continue;
      if (typeof spec === "string") spec = { type: spec };
      const slot = state.buildSlots[spec.slot ?? i], tower = new n.tower.Tower(slot.x, slot.y, spec.type);
      tower.slot = slot; slot.occupied = true; slot.towerRef = tower;
      n.upgrades.setTowerStats(tower, spec.level ?? level ?? tower.getMaxLevel(), spec.modules || {});
      if (spec.mode) tower.targetMode = spec.mode;
      if (envelope) {
        tower.damage *= 1.2; tower.cooldownMax /= 1.1;
        tower.maxHp *= 1.2; tower.hp *= 1.2; tower.range *= 1.1; tower.aimRange *= 1.1;
      }
      state.towers.push(tower);
    }
  }

  function simulate(team, wave, { seed = wave * 10000 + 1, maxTime = 600, speed = 1, level, envelope = false, onSetup } = {}) {
    if (![1, 2].includes(speed)) throw new Error("Lab speed must be 1 or 2 fixed steps per display frame");
    randomState = seed >>> 0; setup(team, { level, envelope }); state.wave = wave;
    const groups = n.generator.generateWave(wave).enemies;
    const queue = n.generator.buildSpawnSchedule(wave, groups);
    state.zombiesTotalThisWave = queue.length; state.zombiesPendingSpawn = queue.length;
    let spawned = 0, ticks = 0, deaths = 0, revives = 0, minActive = state.towers.length;
    const prior = new Map(state.towers.map(t => [t, n.survival.isOperational(t)]));
    if (onSetup) onSetup(state, n);
    const finish = status => ({ wave, seed, status, time: ticks / 60, deaths, revives, minActive,
      remaining: state.zombies.filter(z => z.hp > 0 && !z.dead).length,
      remainingHp: state.zombies.reduce((sum, z) => sum + Math.max(0, z.hp), 0),
      towers: state.towers.map(t => ({ type: t.type, hp: t.hp, progress: t.respawnProgress, assistUsed: t.rebuildAssistUsed, shots: t.shotIndex })),
    });
    while (ticks < Math.round(maxTime * 60)) {
      for (let substep = 0; substep < speed && ticks < Math.round(maxTime * 60); substep++) {
        ticks++;
        while (spawned < queue.length && queue[spawned].at <= ticks / 60 + 1e-9) {
          const event = queue[spawned], g = event.enemy;
          state.zombies.push(new n.zombie.Zombie(g.type, g.hp, g.speed, g.damage, 0, !!g.isBoss,
            g.attackMode || "melee", g.armor || 0, event.groupIndex, g.regenPercent || 0, g.key));
          spawned++; state.zombiesPendingSpawn--;
        }
        const { status } = n.combat.advanceCombatStep(1 / 60);
        let active = 0;
        for (const tower of state.towers) {
          const now = n.survival.isOperational(tower), before = prior.get(tower);
          if (before && !now) deaths++;
          if (!before && now) revives++;
          prior.set(tower, now); if (now) active++;
        }
        minActive = Math.min(minActive, active);
        if (status !== "ongoing") return finish(status);
      }
    }
    return finish("censored");
  }
  return { n, state, setup, simulate };
}
