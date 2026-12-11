import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, before, beforeEach, describe, test } from "node:test";
import "../devtools/headless_env.js";
import { state, buildSlotLayout } from "../scr/core/state.js";
import { Tower, destroyTower, resolveHealerPulses } from "../scr/entities/Tower.js";
import { Zombie, setZombieMapConfig } from "../scr/entities/Zombie.js";
import { ZombieBullet, ZombieLightning } from "../scr/entities/ZombieProjectiles.js";
import { Bullet } from "../scr/entities/Bullet.js";
import { setTowerStats } from "../scr/data/towerUpgrades.js";
import { TOWER_TYPES } from "../scr/data/towerTypes.js";
import { BRUTE_POISON } from "../scr/data/zombieCombat.js";
import { resetWave } from "../scr/systems/waveController.js";
import { generateWave } from "../scr/systems/waveGenerator.js";
import { advanceCombatStep } from "../scr/systems/combatStep.js";
import { advanceBattleSimulation } from "../scr/core/gameLoop.js";
import { isOperational, allTowersDown, clearHealerPulses, queueHealerPulse, rebuildPulseForLevel } from "../scr/systems/survival.js";
import { loadZombieAttackManifest } from "../scr/render/zombieAttacks.js";
import { setVFXEnabled } from "../scr/systems/vfxSystem.js";
import { playerData, setPlayerData, setBattleSpeed, getBattleSpeed } from "../scr/systems/playerData.js";
import { createFrameClock } from "../scr/core/frameClock.js";

const fixture = JSON.parse(await readFile(new URL("./fixtures/s2-approved-balance.json", import.meta.url)));
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) <= 1e-8 * Math.max(1, Math.abs(expected)), `${message}: ${actual} != ${expected}`);

function place(type = "normal", x = 100, level) {
  const tower = new Tower(x, 640, type);
  setTowerStats(tower, level ?? tower.getMaxLevel());
  state.towers.push(tower);
  return tower;
}
function fallen(tower, progress = .5) {
  Object.assign(tower, { dead: true, destroying: false, waitingRespawn: false, respawnProgress: progress,
    hp: tower.maxHp * progress, rebuildAssistUsed: 0 });
  return tower;
}
function spawnAt(x, type = "ground", boss = false) {
  const enemy = new Zombie(type, 1000, 80, 10, 0, boss);
  Object.assign(enemy, { x, y: 640 });
  state.zombies.push(enemy);
  return enemy;
}
function resetField() {
  Object.assign(state, { towers: [], zombies: [], bullets: [], zombieProjectiles: [], buildSlots: buildSlotLayout(),
    focusedZombie: null, waveOutcome: "active", planning: false, waveStarting: false, wavePrepping: false,
    waveCompleting: false, isGameOver: false, challengeSession: null, waveTimeLeft: null,
    waveElapsed: 0, simulationAccumulator: 0, spawnQueue: [], spawnElapsed: 0,
    zombiesTotalThisWave: 1, zombiesPendingSpawn: 1, totalZombiesKilled: 0, waveTowerDeaths: 0, totalPlayTime: 0, unrecordedPlayTime: 0,
  });
  state.poisonPools.length = 0;
  for (const key of ["damage", "particles", "rings", "blood", "stains", "zombieDeaths"]) state.effects[key] = [];
  clearHealerPulses();
  playerData.zombieSkin.equipped = {};
}

describe("S2 survival combat", () => {
  before(async () => {
    const manifest = await readFile(new URL("../assets/art/zombie-attacks/manifest.json", import.meta.url));
    const fetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(manifest);
    try { await loadZombieAttackManifest(); } finally { globalThis.fetch = fetch; }
    setZombieMapConfig({ width: 400, height: 775 });
  });
  beforeEach(t => { resetField(); setVFXEnabled(false); t.mock.method(Math, "random", () => .99); });
  afterEach(() => { clearHealerPulses(); setVFXEnabled(true); });

  test("campaign retains its approved early stats and late formation counts", () => {
    for (const [wave, expected] of Object.entries(fixture.waves)) {
      const actual = generateWave(Number(wave)).enemies;
      assert.deepEqual(actual.map(g => g.key), expected.map(g => g.key), `wave ${wave} roster`);
      actual.forEach((g, i) => {
        for (const key of (+wave <= 120 ? ["count", "hp", "damage", "speed", "armor", "regenPercent"] : ["count", "regenPercent"])) close(g[key] || 0, expected[i][key] || 0, `wave ${wave} ${g.key} ${key}`);
        assert.equal(Boolean(g.isBoss), expected[i].isBoss);
      });
    }
  });

  test("every max-level tower matches approved combat stats without granting max HP at level one", () => {
    for (const [type, expected] of Object.entries(fixture.maxTowers)) {
      assert.ok(TOWER_TYPES[type], type);
      const tower = place(type);
      for (const [actualKey, fixtureKey] of [["damage", "damage"], ["maxHp", "hp"], ["cooldownMax", "cd"], ["healPercent", "healPercent"], ["healCount", "healCount"]]) close(tower[actualKey], expected[fixtureKey], `${type} ${actualKey}`);
      close(tower.isHealer ? tower.range : tower.aimRange, expected.range, `${type} range`);
    }
    assert.equal(new Tower(0, 0, "healer").maxHp, 500);
    assert.equal(new Tower(0, 0, "sentinel").maxHp, 650);
  });

  test("all-down counts a living healer and excludes recovery HP, collapse and empty planning", () => {
    const healer = place("healer"), gun = fallen(place());
    assert.equal(allTowersDown([]), false);
    assert.equal(allTowersDown([healer, gun]), false);
    healer.hp = 0; healer.destroying = true;
    assert.equal(allTowersDown([healer, gun]), true);
    assert.equal(isOperational(gun), false);
  });

  test("a total collapse at nearly full bars is terminal before any recovery", () => {
    const towers = [fallen(place("healer"), .999), fallen(place(), .999)];
    assert.equal(advanceCombatStep(1 / 60).status, "all_down");
    assert.equal(state.waveOutcome, "all_down");
    for (let tick = 0; tick < 120; tick++) advanceCombatStep(1 / 60);
    assert.ok(towers.every(t => t.respawnProgress === .999 && t.dead));
  });

  function killBruteAt(x, damage = 20) {
    const brute = spawnAt(x);
    Object.assign(brute, { subtype: "brute_ground", attackDamage: damage, hp: 0 });
    return brute;
  }

  test("a brute bursts once and poisons every live tower in its circle using the shared shield", () => {
    const center = place("normal", 120), boundary = place("rapid", 120 + BRUTE_POISON.radius);
    const outside = place("normal", 120 - BRUTE_POISON.radius - .1);
    const fallenTower = fallen(place("normal", 121));
    const before = [center, boundary, outside].map(tower => tower.hp);
    center.barrier = { capacity: 5, remaining: 5, timeLeft: 5 };
    killBruteAt(120);
    advanceCombatStep(1 / 60);
    const blast = 20 * BRUTE_POISON.blastFactor;
    close(center.hp, before[0] - blast + 5, "barrier absorbs the first five");
    close(boundary.hp, before[1] - blast, "edge included");
    close(outside.hp, before[2], "outside blast");
    assert.deepEqual([center, boundary, outside, fallenTower].map(t => !!t.poison), [true, true, false, false]);
    assert.equal(state.effects.zombieDeaths.length, 0, "no falling body");
    assert.equal(state.poisonPools.length, 1);
    const tick = 20 * BRUTE_POISON.tickFactor;
    for (let i = 0; i < 59; i++) advanceCombatStep(1 / 60);
    close(boundary.hp, before[1] - blast, "no early tick");
    advanceCombatStep(1 / 60);
    close(boundary.hp, before[1] - blast - tick, "first tick");
    outside.x = 120;
    advanceCombatStep(1);
    close(outside.hp, before[2] - tick, "late entrant takes poison without a second blast");
    assert.equal(state.poisonPools.length, 1);
  });

  test("overlapping pools share one tick, linger after contact and are cleared on retreat", () => {
    const tower = place("normal", 150);
    const hp = tower.hp;
    killBruteAt(130); killBruteAt(170);
    advanceCombatStep(1 / 60);
    const afterBlast = hp - 2 * 20 * BRUTE_POISON.blastFactor;
    close(tower.hp, afterBlast, "two independent blasts");
    advanceCombatStep(BRUTE_POISON.poolSeconds);
    assert.equal(state.poisonPools.length, 0);
    close(tower.hp, afterBlast - 4 * 20 * BRUTE_POISON.tickFactor, "one shared tick per second");
    advanceCombatStep(BRUTE_POISON.lingerSeconds);
    assert.equal(tower.poison, null);
    close(tower.hp, afterBlast - 6 * 20 * BRUTE_POISON.tickFactor, "two final ticks");
    killBruteAt(150);
    advanceCombatStep(1 / 60);
    assert.ok(tower.poison);
    resetWave();
    assert.equal(state.poisonPools.length, 0);
    assert.equal(tower.poison, null);
    assert.equal(tower.hp, tower.maxHp);
  });

  test("the last brute can defeat the last tower on detonation or a poison tick before a clear", () => {
    for (const [hp, outcome] of [[1, "blast"], [14, "poison"], [100, "survive"]]) {
      resetField();
      const tower = place("normal", 100);
      tower.hp = hp;
      state.zombiesPendingSpawn = 0;
      killBruteAt(100);
      const first = advanceCombatStep(1 / 60).status;
      if (outcome === "blast") {
        assert.equal(first, "all_down");
      } else {
        assert.equal(first, "ongoing");
        assert.equal(advanceCombatStep(1).status, outcome === "poison" ? "all_down" : "ongoing");
        if (outcome === "survive") assert.equal(advanceCombatStep(5).status, "clear");
      }
      assert.equal(state.waveTowerDeaths, outcome === "survive" ? 0 : 1);
    }
  });

  test("one Pulse hits only the three nearest living enemies within range, then waits", () => {
    const relay = place("pulse_relay", 100, 1);
    const far = spawnAt(261), fourth = spawnAt(260), third = spawnAt(259);
    const armored = spawnAt(180, "air"), near = spawnAt(120), dead = spawnAt(101);
    armored.armor = 20;
    dead.dead = true;
    relay.update(1 / 60);
    assert.deepEqual([near.hp, armored.hp, third.hp, fourth.hp, far.hp, dead.hp], [997, 999, 997, 1000, 1000, 1000]);
    for (const enemy of [near, armored, third]) close(enemy.speed, 56, "level one slows by 30%");
    assert.equal(state.bullets.length, 0);
    for (let tick = 0; tick < 179; tick++) relay.update(1 / 60);
    assert.equal(near.hp, 997);
    for (let tick = 0; tick < 4; tick++) relay.update(1 / 60);
    assert.equal(near.hp, 994);
  });

  test("staggered Pulses take the strongest slow and share a guaranteed one-second gap", () => {
    const weak = place("pulse_relay", 100, 1), strong = place("pulse_relay", 100, 5);
    const enemy = spawnAt(130);
    weak.update(0);
    enemy.update(.5);
    strong.update(0);
    close(enemy.speed, 40, "stronger slow replaces weaker");
    weak.cooldown = 0;
    weak.update(0);
    close(enemy.speed, 40, "weaker slow cannot dilute or multiply");
    enemy.update(.5);
    close(enemy.speed, 80, "overlaps cannot extend the original window");
    enemy.update(.99);
    strong.cooldown = 0;
    strong.update(0);
    close(enemy.speed, 80, "even a fresh relay cannot slow during the gap");
    enemy.update(.01);
    weak.cooldown = 0;
    weak.update(0);
    close(enemy.speed, 56, "next window opens after a full second");
  });

  test("a slowed boss keeps its phase speed, attack cadence and damage events", () => {
    function run(withPulse) {
      resetField();
      const relay = place("pulse_relay", 100, 5), boss = spawnAt(120, "ground", true);
      boss.hp = 490;
      if (!withPulse) relay.cooldown = 100;
      const hitTicks = [];
      for (let tick = 0; tick < 180; tick++) {
        const before = relay.hp;
        advanceCombatStep(1 / 60);
        if (relay.hp < before) hitTicks.push(tick);
        if (tick === 0) close(boss.speed, withPulse ? 50 : 100, "phase 2");
        if (tick === 59) close(boss.speed, 100, "boss speed after expiry");
      }
      return hitTicks;
    }
    const baseline = run(false);
    assert.ok(baseline.length >= 5);
    assert.deepEqual(run(true), baseline);
  });

  test("Cryo and Pulse select one movement slow and preserve the boss phase multiplier", () => {
    const relay = place("pulse_relay", 100, 5), boss = spawnAt(180, "ground", true);
    boss.hp = 490;
    advanceCombatStep(1 / 60);
    const cryo = new Bullet(boss.x, boss.y, boss, 1, "#fff", 2, 0, 2, 0, TOWER_TYPES.cryo.slowFactor);
    cryo.update(0);
    close(boss.speed, 40, "Cryo is stronger during the active pulse");
    boss.hp = 190;
    advanceCombatStep(1 / 60);
    close(boss.speed, 120 * boss.cryoFactor, "phase 3 keeps the strongest slow");
    for (let tick = 0; tick < 62; tick++) advanceCombatStep(1 / 60);
    close(boss.speed, 120, "both slows recovered to phase 3 speed");
    assert.ok(relay.cooldown > 0);
  });

  test("Barrier protects only nearby ready allies and cannot spend or fill a rebuild bar", () => {
    const relay = place("barrier_relay", 100, 1);
    const rebuilding = fallen(place("normal", 101), .99);
    rebuilding.rebuildAssistUsed = .46;
    const collapsing = place("normal", 102), waiting = fallen(place("normal", 103), 0);
    destroyTower(collapsing);
    waiting.waitingRespawn = true;
    const lethal = place("normal", 104);
    lethal.hp = 0;
    const tank = place("sentinel", 110), small = place("normal", 120, 1);
    const third = place("normal", 130), distant = place("normal", 400);
    tank.hp = 12;
    relay.update(1 / 60);
    assert.equal(tank.barrier.remaining, 40);
    assert.equal(small.barrier.remaining, .15 * small.maxHp);
    for (const target of [relay, lethal, collapsing, waiting, rebuilding, third, distant]) assert.equal(target.barrier, null);
    assert.equal(tank.hp, 12);
    assert.deepEqual([rebuilding.dead, rebuilding.respawnProgress, rebuilding.rebuildAssistUsed], [true, .99, .46]);
    const healer = place("healer", 100, 5);
    healer.update(1 / 60);
    const effects = resolveHealerPulses();
    assert.deepEqual(effects.map(e => e.kind), ["heal", "rebuild"]);
    assert.ok(tank.hp > 12);
    assert.equal(isOperational(rebuilding), true);
    assert.equal(rebuilding.barrier, null);
  });

  test("shared Barrier capacity stays spent across melee, bullet and lightning hits and expires on time", () => {
    const weak = place("barrier_relay", 0, 1), strong = place("barrier_relay", 220, 5);
    const tank = place("sentinel", 100), other = place("sentinel", 110);
    const original = tank.hp, otherHp = other.hp;
    weak.update(0);
    const enemy = spawnAt(tank.x);
    enemy.update(.001);
    const clip = enemy.attackAnimation.clip;
    enemy.update(clip.event.frame / clip.fps);
    assert.equal(tank.hp, original);
    assert.equal(tank.barrier.remaining, 30);
    state.zombies = [];
    strong.cooldown = 10;
    advanceCombatStep(.5);
    strong.cooldown = 0;
    strong.update(0);
    assert.deepEqual(tank.barrier, { capacity: 80, remaining: 70, timeLeft: 1.5 });
    new ZombieBullet(tank.x, tank.y, tank, 60, 0, "default").update(0);
    weak.cooldown = 0;
    weak.update(0);
    assert.equal(tank.barrier.remaining, 10);
    new ZombieLightning(tank.x, tank.y, tank, 35, "default");
    assert.equal(tank.hp, original - 25);
    assert.equal(other.hp, otherHp);
    assert.equal(other.barrier.remaining, 80 - 17.5);
    strong.cooldown = 0;
    strong.update(0);
    assert.equal(tank.barrier.remaining, 0, "an exhausted shield cannot be refilled during the same window");
    advanceCombatStep(1.5);
    assert.equal(tank.barrier, null);
    assert.equal(other.barrier, null, "unspent shield expires too");
    new ZombieBullet(other.x, other.y, other, 10, 0, "default").update(0);
    assert.equal(other.hp, otherHp - 10);
    strong.cooldown = 0;
    strong.update(0);
    destroyTower(tank);
    assert.equal(tank.barrier, null);
  });

  test("healing and rebuilding share two targets and protect an ally below 60% first", () => {
    const healer = place("healer"), critical = place("normal", 110), dead = fallen(place("normal", 120)), healthy = place("normal", 130);
    critical.hp = critical.maxHp * .5; healthy.hp = healthy.maxHp * .75;
    queueHealerPulse(healer);
    const effects = resolveHealerPulses();
    assert.deepEqual(effects.map(e => [e.target, e.kind]), [[critical, "heal"], [dead, "rebuild"]]);
    close(critical.hp / critical.maxHp, .595, "critical heal");
    close(dead.respawnProgress, .62, "bar increment");
    close(healthy.hp / healthy.maxHp, .75, "shared budget excludes third target");
    dead.update(1 / 60);
    assert.ok(dead.respawnProgress > .62);
    close(dead.hp, dead.maxHp * dead.respawnProgress, "next tick preserves assisted bar");
  });

  test("staggered healers share a lifetime 50% bar budget, including fallen healers", () => {
    const a = place("healer"), b = place("healer", 110), dead = fallen(place("healer", 120), 0);
    for (let pulse = 0; pulse < 12; pulse++) { queueHealerPulse(pulse % 2 ? a : b); resolveHealerPulses(); }
    close(dead.respawnProgress, .5, "maximum healer contribution");
    close(dead.rebuildAssistUsed, .5, "shared used budget");
    assert.equal(dead.dead, true);
    for (let level = 1; level <= 5; level++) close(rebuildPulseForLevel(level), .02 + .02 * level, `level ${level} pulse`);
  });

  test("a fresh collapse resets assistance once, while duplicate lethal normalization does not", () => {
    const tower = place(); tower.rebuildAssistUsed = .5;
    destroyTower(tower); destroyTower(tower);
    assert.equal(state.waveTowerDeaths, 1);
    assert.equal(tower.rebuildAssistUsed, 0);
    tower.rebuildAssistUsed = .2; destroyTower(tower);
    assert.equal(tower.rebuildAssistUsed, .2);
  });

  test("a revived healer cannot pulse until the following tower phase", () => {
    const healer = place("healer"), revived = fallen(place("healer", 110), .95), injured = place("normal", 120);
    injured.hp = injured.maxHp * .3;
    for (const tower of state.towers) tower.update(1 / 60);
    const effects = resolveHealerPulses();
    assert.ok(effects.every(e => e.healer === healer));
    assert.equal(isOperational(revived), true);
    close(injured.hp / injured.maxHp, .395, "only the original healer acted");
  });

  test("legacy rebuild modifiers cannot bypass the five-second natural half of a bar", () => {
    const target = place(); target.rebuildTimeFactor = .01; destroyTower(target);
    for (let i = 0; i < 4; i++) place("healer", 110 + i * 10);
    let elapsed = 0;
    while (!isOperational(target) && elapsed < 12) { advanceCombatStep(1 / 60); elapsed += 1 / 60; }
    assert.ok(elapsed >= 5.7 - 1e-8 && elapsed < 6.1, `recovery ${elapsed}s`);
    close(target.rebuildAssistUsed, .5, "assistance reached its budget");
  });

  test("zero-HP towers cannot emit a ghost shot and projectile lethals normalize immediately", () => {
    const gun = place(), healer = place("healer", 150);
    const zombie = new Zombie("ground", 1e9, 0, 0, 0, false, "melee", 0, 0, 0, "ground_melee");
    zombie.x = gun.x; zombie.y = gun.y - 40; state.zombies = [zombie];
    gun.hp = 0;
    const shots = gun.shotIndex;
    advanceCombatStep(1 / 60);
    assert.equal(gun.shotIndex, shots); assert.equal(gun.destroying, true);
    const next = place("normal", 170); next.hp = 1;
    state.zombieProjectiles.push(new ZombieBullet(next.x, next.y, next, 20, 0, "default"));
    advanceCombatStep(1 / 60);
    assert.equal(next.hp, 0); assert.equal(next.destroying, true);
    assert.equal(isOperational(healer), true);
  });

  test("last enemy plus last tower in one damage phase loses before kill credit or victory", () => {
    const tower = place("healer");
    const zombie = { hp: 1, maxHp: 1, dead: false, update() {} };
    state.zombies = [zombie]; state.zombiesPendingSpawn = 0;
    let laterProjectile = 0;
    state.bullets.push({ update() { laterProjectile++; }, hit: false });
    state.zombieProjectiles.push({ update() { tower.hp = 0; zombie.hp = 0; this.hit = true; }, hit: false });
    assert.equal(advanceCombatStep(1 / 60).status, "all_down");
    assert.equal(laterProjectile, 0);
    assert.equal(state.totalZombiesKilled, 0);
    assert.equal(state.zombies.length, 1);
  });

  test("campaign combat can continue after 60 seconds and diagnostic stalling never defeats it", () => {
    place("healer"); state.zombies = [{ hp: 100, maxHp: 100, dead: false, update() {} }];
    state.zombiesPendingSpawn = 0;
    for (let frame = 0; frame < 61 * 60; frame++) advanceBattleSimulation(1 / 60);
    assert.equal(state.waveOutcome, "active");
    assert.equal(state.waveTimeLeft, null);
    assert.ok(state.waveElapsed > 60);
    assert.equal(state.battleStalled, true);
  });

  test("earned 2x speeds only combat ticks in campaign and timed challenges", t => {
    const previousData = { ...playerData };
    const previousSpeed = playerData.settings.gameSpeed;
    const previousSave = localStorage.getItem("tvz_player");
    t.after(() => {
      setPlayerData(previousData);
      playerData.settings.gameSpeed = previousSpeed;
      if (previousSave == null) localStorage.removeItem("tvz_player");
      else localStorage.setItem("tvz_player", previousSave);
    });
    setPlayerData({ ...playerData, prestigeLevel: 0 });
    playerData.prestigeLevel = 1;
    playerData.settings.gameSpeed = 2;
    assert.equal(getBattleSpeed(), 1);
    assert.equal(setBattleSpeed(2), false);
    setPlayerData({ ...playerData, prestigeLevel: 1 });
    for (const challenge of [false, true]) {
      function run(speed, frames) {
        resetField(); setVFXEnabled(false);
        if (challenge) state.challengeSession = { id: "speedrun", waveDeadline: 45, timeLimitSeconds: 45 };
        assert.equal(setBattleSpeed(speed), true);
        const gun = place(), healer = place("healer", 140);
        const zombie = new Zombie("ground", 1e9, 0, 1, 0, false, "melee", 0, 0, 0, "ground_melee");
        zombie.x = gun.x; zombie.y = gun.y - 30; state.zombies = [zombie];
        for (let frame = 0; frame < frames; frame++) advanceBattleSimulation(1 / 60);
        return { simulated: state.waveElapsed, real: state.totalPlayTime, unrecorded: state.unrecordedPlayTime,
          deadline: state.waveTimeLeft, combat: [gun.hp, healer.hp, gun.shotIndex, zombie.hp, zombie.attackTimer, state.bullets.length] };
      }
      const normal = run(1, 120);
      const fast = run(2, 60);
      close(normal.simulated, 2, "normal simulation seconds");
      close(fast.simulated, normal.simulated, "identical simulation ticks");
      close(normal.real, 2, "normal real play seconds");
      close(fast.real, 1, "fast real play seconds");
      close(fast.unrecorded, 1, "unscaled heartbeat seconds");
      assert.deepEqual(fast.combat, normal.combat);
      if (challenge) {
        close(normal.deadline, 43, "normal deadline");
        close(fast.deadline, 44, "fast deadline");
      } else assert.equal(fast.deadline, null);
    }
  });

  test("only earned speed controls fixed combat ticks and invalid time cannot inject extra ticks", t => {
    const previous = { ...playerData }, previousSpeed = playerData.settings.gameSpeed;
    const previousSave = localStorage.getItem("tvz_player");
    t.after(() => {
      setPlayerData(previous);
      playerData.settings.gameSpeed = previousSpeed;
      if (previousSave == null) localStorage.removeItem("tvz_player");
      else localStorage.setItem("tvz_player", previousSave);
    });
    setPlayerData({ ...playerData, prestigeLevel: 1 });
    function run(speed, frames) {
      resetField(); setVFXEnabled(false);
      assert.equal(setBattleSpeed(speed), true);
      const gun = place(), healer = place("healer", 140);
      const zombie = new Zombie("ground", 1e9, 0, 1, 0, false, "melee", 0, 0, 0, "ground_melee");
      zombie.x = gun.x; zombie.y = gun.y - 30; state.zombies = [zombie];
      for (let frame = 0; frame < frames; frame++) advanceBattleSimulation(1 / 60);
      return { elapsed: state.waveElapsed, hp: gun.hp, healerHp: healer.hp, shots: gun.shotIndex,
        enemyHp: zombie.hp, attackTimer: zombie.attackTimer, bullets: state.bullets.length };
    }
    assert.deepEqual(run(1, 120), run(2, 60));
    // Invalid time and accumulated backlog must not create combat steps.
    resetField(); place("healer"); state.zombiesPendingSpawn = 1;
    setPlayerData({ ...playerData, prestigeLevel: 0 });
    playerData.settings.gameSpeed = Infinity;
    state.simulationAccumulator = 1000000;
    assert.equal(advanceBattleSimulation(NaN), 0);
    close(advanceBattleSimulation(.1), .1, "locked 1x ignores invalid speed and injected backlog");
    close(state.waveElapsed, .1, "bounded ticks");
    close(state.totalPlayTime, .1, "unscaled real time");
  });

  test("the live frame clock limits independent clock acceleration, pauses and jitter without altering saves", () => {
    function replay(monoScale, wallScale, quantize = false) {
      const clock = createFrameClock();
      assert.equal(clock.sample(0, 0), 0);
      let total = 0;
      for (let frame = 1; frame <= 120; frame++) {
        const ms = frame * 1000 / 60;
        total += clock.sample(ms * monoScale, quantize ? Math.floor(ms * wallScale / 2) * 2 : ms * wallScale);
      }
      return total;
    }
    close(replay(1, 1), 2, "normal 60Hz");
    assert.ok(replay(10, 1) <= 2.00001, "accelerated monotonic clock");
    assert.ok(replay(1, 10) <= 2.00001, "accelerated wall clock");
    assert.ok(replay(1, 1, true) >= 1.98, "rounded wall clock");
    const clock = createFrameClock();
    clock.sample(0, 0);
    assert.equal(clock.sample(10000, 10000), 0, "no catch-up after suspension");
    close(clock.sample(10016, 10016), .016, "resumes on next frame");
    assert.equal(clock.sample(9990, 10030), 0, "clock reversal reanchors");
    assert.equal(clock.sample(NaN, 10040), 0, "non-finite readings reanchor");
    assert.equal(clock.sample(20000, 20000), 0, "rebaseline after invalid clock");
    clock.reset();
    assert.equal(clock.sample(30000, 30000), 0, "pause consumes no time");
  });
});
