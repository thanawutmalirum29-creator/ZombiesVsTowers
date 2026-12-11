import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { before, beforeEach, describe, test } from "node:test";
import { BOSS_ROAR, ROAR_END, zombieAttackProfile } from "../scr/data/zombieCombat.js";
import { ENEMY_BASE } from "../scr/data/waveConfig.js";
import { state } from "../scr/core/state.js";
import { Zombie, setZombieMapConfig } from "../scr/entities/Zombie.js";
import { ZombieBullet, ZombieLightning } from "../scr/entities/ZombieProjectiles.js";
import { ZOMBIE_ART } from "../scr/render/zombieMotion.js";
import { zombieTypeOf } from "../scr/render/zombieSkins/index.js";
import { getZombieAttackClip, loadZombieAttackManifest, zombieAttackSockets } from "../scr/render/zombieAttacks.js";
import { playerData } from "../scr/systems/playerData.js";

const manifest = JSON.parse(await readFile(new URL("../assets/art/zombie-attacks/manifest.json", import.meta.url)));
const DAMAGE = 17;
const HEALTH = 1000;
const COOLDOWNS = { melee: .5, ranged: 1.5, lightning: 2.1 };
let updateProjectiles;

function close(actual, expected, label = "number") {
  assert.ok(Math.abs(actual - expected) < 1e-8, `${label}: ${actual} != ${expected}`);
}

function encounter(type, skin = "default", facing = 1) {
  const base = ENEMY_BASE[type];
  const zombie = new Zombie(base.type, 150, base.baseSpeed, DAMAGE, 1,
    type.startsWith("boss_"), base.attackMode, base.armorBase, null, 0, type);
  zombie.x = 300;
  zombie.y = 300;
  const target = { x: 300 + facing * (base.attackMode === "melee" ? 30 : 120),
    y: base.attackMode === "melee" ? 300 : 324, hp: HEALTH, maxHp: HEALTH,
    dead: false, destroying: false };
  playerData.zombieSkin.equipped[type] = skin;
  state.towers = [target];
  zombie.update(.001);
  return { zombie, target, clip: getZombieAttackClip(type, skin) };
}

function assertOneEvent(zombie, target) {
  if (zombie.attackMode === "ranged") {
    assert.equal(target.hp, HEALTH, "release cannot apply damage before impact");
    assert.equal(state.zombieProjectiles.length, 1);
    assert.ok(state.zombieProjectiles[0] instanceof ZombieBullet);
    assert.equal(state.zombieProjectiles[0].damage, DAMAGE);
  } else {
    assert.equal(target.hp, HEALTH - DAMAGE);
    assert.equal(state.zombieProjectiles.length, zombie.attackMode === "lightning" ? 1 : 0);
    if (zombie.attackMode === "lightning") assert.ok(state.zombieProjectiles[0] instanceof ZombieLightning);
  }
}

describe("manifest-driven zombie attacks", () => {
  before(async () => {
    globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
    ({ updateProjectiles } = await import("../scr/core/gameLoop.js"));
    const fetch = globalThis.fetch;
    globalThis.fetch = async url => {
      assert.ok(String(url).endsWith("/assets/art/zombie-attacks/manifest.json"));
      return new Response(JSON.stringify(manifest), { headers: { "Content-Type": "application/json" } });
    };
    try { await loadZombieAttackManifest(); }
    finally { globalThis.fetch = fetch; }
    setZombieMapConfig({ width: 400, height: 775 });
  });

  beforeEach(t => {
    t.mock.method(Math, "random", () => .99);
    state.towers = [];
    state.zombies = [];
    state.bullets = [];
    state.zombieProjectiles = [];
    state.waveOutcome = null;
    state.effects.damage = [];
    state.effects.particles = [];
    state.effects.rings = [];
    playerData.zombieSkin.equipped = {};
  });

  test("ground and air lightning share range 185 without changing other attack profiles", () => {
    assert.deepEqual(zombieAttackProfile("melee"), { range: 40, cooldown: .5 });
    assert.deepEqual(zombieAttackProfile("ranged"), { range: 160, cooldown: 1.5 });
    assert.deepEqual(zombieAttackProfile("lightning"), { range: 185, cooldown: 2.1 });
    for (const type of ["ground_lightning", "air_lightning"]) {
      const base = ENEMY_BASE[type];
      for (const distance of [185, 200]) {
        const zombie = new Zombie(base.type, 150, base.baseSpeed, DAMAGE, 1,
          false, base.attackMode, base.armorBase, null, 0, type);
        zombie.x = 100;
        zombie.y = 300;
        const target = { x: 100 + distance, y: 300, hp: HEALTH, maxHp: HEALTH,
          dead: false, destroying: false };
        state.towers = [target];
        assert.equal(zombie.attackRange, 185, type);
        assert.equal(zombie.stopRange, 185, type);
        assert.equal(zombie.attackCooldown, 2.1, type);
        zombie.update(.001);
        if (distance === 185) assert.ok(zombie.attackAnimation, type + " attacks at 185");
        else {
          assert.equal(zombie.attackAnimation, null, type + " approaches from outside its range");
          assert.ok(zombie.x > 100);
        }
      }
    }
  });

  test("the asset package covers the live roster and fits every original cooldown", () => {
    assert.deepEqual(Object.keys(manifest.clips).sort(), Object.keys(ENEMY_BASE).sort());
    assert.equal(Object.keys(manifest.clips).length, 14);
    assert.deepEqual(manifest.layout, { frameWidth: 192, frameHeight: 192, columns: 5,
      rows: 4, frameCount: 20, order: "row-major", firstFrame: 0,
      pivot: { x: 96, y: 96 }, referenceTile: 96 });
    const eventModes = { hit: "melee", release: "ranged", discharge: "lightning" };
    for (const [type, clip] of Object.entries(manifest.clips)) {
      assert.equal(eventModes[clip.event.type], ENEMY_BASE[type].attackMode, type);
      assert.ok(20 / clip.fps < COOLDOWNS[clip.attackMode], type);
      assert.ok(clip.event.frame > 0 && clip.event.frame < 20, type);
      for (const skin of manifest.skins) {
        assert.ok(clip.skins[skin].sockets.length > 0, `${type}/${skin}`);
        assert.equal(getZombieAttackClip(type, skin).sheet, clip.skins[skin].sheet);
      }
    }
  });

  for (const skin of manifest.skins) {
    for (const type of Object.keys(manifest.clips)) {
      test(`${type}/${skin}: one event at its frame, 20 frames once, original cooldown and damage`, () => {
        const { zombie, target, clip } = encounter(type, skin, -1);
        assert.equal(zombieTypeOf(zombie), type);
        assert.equal(zombie.attackAnimation.clip, clip);
        assert.equal(zombie.attackAnimation.frame, 0);
        assert.equal(zombie.attackAnimation.facing, -1);
        assert.equal(zombie.attackAnimation.target, target);
        assert.equal(zombie.attackTimer, COOLDOWNS[zombie.attackMode]);
        assert.equal(zombie.attackDamage, DAMAGE);
        assert.equal(target.hp, HEALTH);
        assert.equal(state.zombieProjectiles.length, 0);

        const eventTime = clip.event.frame / clip.fps;
        zombie.update(eventTime - .00001);
        assert.equal(target.hp, HEALTH, "wind-up must not deal damage");
        assert.equal(state.zombieProjectiles.length, 0);
        assert.equal(zombie.attackAnimation.eventFired, false);
        zombie.update(.00002);
        assert.equal(zombie.attackAnimation.eventFired, true);
        assertOneEvent(zombie, target);

        zombie.update(19.5 / clip.fps - zombie.attackAnimation.elapsed);
        assert.equal(zombie.attackAnimation.frame, 19);
        assertOneEvent(zombie, target);
        zombie.update(.6 / clip.fps);
        assert.equal(zombie.attackAnimation, null, "the clip must not loop");
        assertOneEvent(zombie, target);
        assert.ok(zombie.attackTimer > 0, "finishing animation must not reset or remove cooldown");
        const remaining = zombie.attackTimer;
        zombie.update(remaining - .00001);
        assert.equal(zombie.attackAnimation, null);
        zombie.update(.00002);
        assert.equal(zombie.attackAnimation.frame, 0);
        assert.equal(zombie.attackAnimation.eventFired, false);
        assert.equal(zombie.attackTimer, COOLDOWNS[zombie.attackMode]);
      });
    }
  }

  for (const type of ["boss_ground", "boss_air"]) {
    test(`${type} warns, pulses all live towers in radius four times, and recharges`, () => {
      const { zombie, target, clip } = encounter(type);
      target.respawnProgress = 1;
      const edge = { ...target, x: zombie.x - BOSS_ROAR.radius, y: zombie.y };
      const outside = { ...edge, y: zombie.y + 1 };
      const building = { ...target, respawnProgress: .5 };
      state.towers.push(edge, outside, building);
      zombie.roarCooldown = 0;
      zombie.update(20 / clip.fps);
      assert.ok(zombie.roar, "a finished swing can hand over to the charged ultimate");
      assert.equal(zombie.attackAnimation, null);
      const hpAfterSwing = target.hp;
      const pulseDamage = DAMAGE * BOSS_ROAR.damageFactor;
      const origin = [zombie.x, zombie.y];
      zombie.update(BOSS_ROAR.windup - .0001);
      assert.deepEqual([target.hp, edge.hp], [hpAfterSwing, HEALTH]);
      zombie.update(.0001);
      close(target.hp, hpAfterSwing - pulseDamage);
      close(edge.hp, HEALTH - pulseDamage);
      edge.barrier = { remaining: pulseDamage, capacity: pulseDamage };
      const fragile = { ...target, hp: 1 };
      state.towers.push(fragile);
      state.waveTowerDeaths = 0;
      for (let n = 2; n <= 4; n++) {
        zombie.update(BOSS_ROAR.interval - .0001);
        assert.equal(zombie.roar.pulses, n - 1);
        zombie.update(.0001);
        assert.equal(zombie.roar.pulses, n);
        close(target.hp, hpAfterSwing - n * pulseDamage);
        close(edge.hp, HEALTH - (n - 1) * pulseDamage);
      }
      assert.equal(fragile.destroying, true);
      assert.equal(state.waveTowerDeaths, 1);
      assert.deepEqual([outside.hp, building.hp], [HEALTH, HEALTH]);
      assert.deepEqual([zombie.x, zombie.y], origin);
      zombie.update(ROAR_END - zombie.roar.elapsed);
      assert.equal(zombie.roar, null);
      for (let n = 0; n < (BOSS_ROAR.cooldown - .5) * 60; n++) {
        zombie.update(1 / 60);
        assert.equal(zombie.roar, null);
      }
      assert.ok(zombie.attackSequence > 1, "regular attacks resume between casts");
      for (let n = 0; n < 90 && !zombie.roar; n++) zombie.update(1 / 60);
      assert.equal(zombie.roar.pulses, 0, "the next roar has its own windup");
    });
  }

  test("a skipped step consumes each due roar beat once and killing the boss cancels the rest", () => {
    const { zombie, target, clip } = encounter("boss_ground");
    target.respawnProgress = 1;
    zombie.roarCooldown = 0;
    zombie.update(20 / clip.fps);
    const hp = target.hp;
    zombie.update(BOSS_ROAR.windup + 2 * BOSS_ROAR.interval + .01);
    close(target.hp, hp - 3 * DAMAGE * BOSS_ROAR.damageFactor);
    zombie.hp = 0;
    zombie.update(ROAR_END);
    assert.equal(zombie.roar, null);
    close(target.hp, hp - 3 * DAMAGE * BOSS_ROAR.damageFactor);
  });

  test("a dropped frame crossing both the event and the clip end still resolves exactly once", () => {
    for (const skin of manifest.skins) {
      for (const type of Object.keys(manifest.clips)) {
        state.zombieProjectiles = [];
        const { zombie, target, clip } = encounter(type, skin);
        zombie.update(20 / clip.fps + .001);
        assert.equal(zombie.attackAnimation, null, `${type}/${skin}`);
        assertOneEvent(zombie, target);
        zombie.update(.001);
        assertOneEvent(zombie, target);
      }
    }
  });

  test("the event also fires when simulation lands exactly on the event time", () => {
    for (const type of Object.keys(manifest.clips)) {
      state.zombieProjectiles = [];
      const { zombie, target, clip } = encounter(type);
      zombie.update(clip.event.frame / clip.fps);
      assertOneEvent(zombie, target);
    }
  });

  test("every skin socket uses the same centered scale and horizontal reflection as the sprite", () => {
    for (const skin of manifest.skins) {
      for (const type of Object.keys(manifest.clips)) {
        const clip = getZombieAttackClip(type, skin);
        const scale = ZOMBIE_ART[type].size / 96;
        for (const facing of [1, -1]) {
          const sockets = zombieAttackSockets({ x: 231, y: 187 }, { clip, facing });
          const source = manifest.clips[type].skins[skin].sockets;
          assert.equal(sockets.length, source.length);
          sockets.forEach((socket, i) => {
            close(socket.x, 231 + facing * (source[i].x - 96) * scale, `${type}/${skin} x`);
            close(socket.y, 187 + (source[i].y - 96) * scale, `${type}/${skin} y`);
            const angle = source[i].angleDeg * Math.PI / 180;
            close(Math.cos(socket.angle), facing * Math.cos(angle), "socket angle cosine");
            close(Math.sin(socket.angle), Math.sin(angle), "socket angle sine");
          });
        }
      }
    }
  });

  test("ranged and lightning emissions start at an equipped socket even when facing left", () => {
    for (const skin of manifest.skins) {
      for (const type of Object.keys(manifest.clips).filter(key => ENEMY_BASE[key].attackMode !== "melee")) {
        for (const facing of [1, -1]) {
          state.zombieProjectiles = [];
          const { zombie, target, clip } = encounter(type, skin, facing);
          const sockets = zombieAttackSockets(zombie);
          zombie.update(clip.event.frame / clip.fps + .00001);
          const shot = state.zombieProjectiles[0];
          assert.ok(sockets.some(socket => Math.hypot(shot.x - socket.x, shot.y - socket.y) < 1e-8), `${type}/${skin}/${facing}`);
          if (shot instanceof ZombieBullet) {
            const angle = Math.atan2(target.y - shot.y, target.x - shot.x);
            close(shot.vx, Math.cos(angle) * 220);
            close(shot.vy, Math.sin(angle) * 220);
            const travel = Math.hypot(target.x - shot.x, target.y - shot.y) / 220;
            shot.update(travel * .25);
            assert.equal(target.hp, HEALTH);
            shot.update(travel);
            assert.equal(target.hp, HEALTH - DAMAGE, "swept arrival must deal exactly the original damage");
            shot.update(1);
            assert.equal(target.hp, HEALTH - DAMAGE, "an already hit bullet cannot damage twice");
          }
        }
      }
    }
  });

  test("two visual muzzles never double the projectile count or damage budget", () => {
    for (const type of ["air_ranged", "air_gunship"]) {
      for (const skin of manifest.skins) {
        state.zombieProjectiles = [];
        const { zombie, target, clip } = encounter(type, skin, -1);
        assert.equal(clip.sockets.length, 2);
        zombie.update(20 / clip.fps + .001);
        assert.equal(state.zombieProjectiles.length, 1);
        zombie.update(zombie.attackTimer + .00001);
        zombie.update(20 / clip.fps + .001);
        assert.equal(state.zombieProjectiles.length, 2);
        for (const shot of state.zombieProjectiles) shot.update(1);
        assert.equal(target.hp, HEALTH - 2 * DAMAGE);
      }
    }
  });

  test("the game loop advances new projectiles only for time after their release frame", () => {
    for (const skin of manifest.skins) {
      for (const type of ["ground_ranged", "air_gunship", "ground_lightning"]) {
        for (const remainder of [0, .06]) {
          state.zombieProjectiles = [];
          const { zombie, target, clip } = encounter(type, skin, -1);
          const eventTime = clip.event.frame / clip.fps;
          const step = remainder ? .1 : eventTime;
          if (remainder) zombie.update(eventTime - step + remainder);
          zombie.update(step);
          const projectile = state.zombieProjectiles[0];
          const origin = { x: projectile.x, y: projectile.y };
          updateProjectiles(step);
          if (projectile instanceof ZombieBullet) {
            close(Math.hypot(projectile.x - origin.x, projectile.y - origin.y), 220 * remainder);
            assert.equal(target.hp, HEALTH, "the bullet must not inherit pre-release travel time");
            updateProjectiles(.025);
            close(Math.hypot(projectile.x - origin.x, projectile.y - origin.y), 220 * (remainder + .025));
          } else {
            close(projectile.life, .12 - remainder);
            assert.equal(projectile.hit, false, "a frame jump must not consume a newly emitted bolt's whole lifetime");
            updateProjectiles(.025);
            close(projectile.life, .12 - remainder - .025);
          }
        }
      }
    }
  });

  for (const invalid of ["dead", "destroying", "zero-hp", "removed"]) {
    test(`a ${invalid} target during wind-up receives no effect and cannot redirect that attack`, () => {
      for (const skin of manifest.skins) {
        for (const type of ["ground_melee", "ground_ranged", "air_lightning"]) {
          state.zombieProjectiles = [];
          const { zombie, target, clip } = encounter(type, skin);
          const replacement = { ...target, x: zombie.x - (type === "ground_melee" ? 30 : 120) };
          state.towers.push(replacement);
          zombie.update(2 / clip.fps);
          if (invalid === "zero-hp") target.hp = 0;
          else if (invalid === "removed") state.towers = [replacement];
          else target[invalid] = true;
          const oldHp = target.hp;
          zombie.update(18 / clip.fps + .001);
          assert.equal(target.hp, oldHp);
          assert.equal(replacement.hp, HEALTH, "the old attack cannot damage a newly acquired target");
          assert.equal(state.zombieProjectiles.length, 0, "the old attack cannot emit at a new target");
          assert.equal(zombie.attackAnimation, null);
          assert.ok(zombie.attackTimer > 0);
          zombie.update(zombie.attackTimer + .00001);
          assert.equal(zombie.attackAnimation.target, replacement);
          zombie.update(clip.event.frame / clip.fps + .00001);
          assertOneEvent(zombie, replacement);
        }
      }
    });
  }

  test("the last target can disappear without freezing the attack or the next movement cycle", () => {
    for (const type of ["ground_melee", "air_melee"]) {
      const { zombie, clip } = encounter(type);
      state.towers = [];
      zombie.update(20 / clip.fps + .001);
      assert.equal(zombie.attackAnimation, null);
      assert.equal(state.zombieProjectiles.length, 0);
      const phase = zombie.animTime;
      zombie.update(.1);
      assert.ok(zombie.animTime > phase);
    }
  });

  test("changing equipped skin during a swing does not change the latched clip or release origin", () => {
    const { zombie, target, clip } = encounter("ground_ranged", "default", -1);
    const [socket] = zombieAttackSockets(zombie);
    playerData.zombieSkin.equipped.ground_ranged = "Songkran";
    zombie.update(clip.event.frame / clip.fps + .00001);
    assert.equal(zombie.attackAnimation.clip.skin, "default");
    assert.equal(state.zombieProjectiles[0].sprayAngle, null);
    close(state.zombieProjectiles[0].x, socket.x);
    close(state.zombieProjectiles[0].y, socket.y);
    zombie.update(20 / clip.fps);
    zombie.update(zombie.attackTimer + .00001);
    assert.equal(zombie.attackAnimation.clip.skin, "Songkran");
    assert.equal(target.hp, HEALTH);
  });

  test("a zombie killed while winding up cannot release its pending event", () => {
    for (const type of ["ground_melee", "ground_ranged", "ground_lightning"]) {
      state.zombieProjectiles = [];
      const { zombie, target, clip } = encounter(type);
      zombie.hp = 0;
      zombie.update(20 / clip.fps);
      assert.equal(target.hp, HEALTH);
      assert.equal(state.zombieProjectiles.length, 0);
    }
  });

  test("bullet sweep checks its actual path and cancels invalid targets without applying damage", () => {
    const missed = { x: 100, y: 30, hp: HEALTH };
    state.towers = [missed];
    const miss = new ZombieBullet(0, 0, missed, DAMAGE, 0, "default");
    miss.update(1);
    assert.equal(missed.hp, HEALTH, "crossing the same x coordinate is not an impact");
    for (const invalid of ["dead", "destroying", "zero-hp", "removed"]) {
      const target = { x: 100, y: 0, hp: HEALTH };
      state.towers = [target];
      const bullet = new ZombieBullet(0, 0, target, DAMAGE, 0, "default");
      bullet.update(.1);
      if (invalid === "zero-hp") target.hp = 0;
      else if (invalid === "removed") state.towers = [];
      else target[invalid] = true;
      const hp = target.hp;
      bullet.update(1);
      assert.equal(bullet.hit, true, invalid);
      assert.equal(target.hp, hp, invalid);
    }
  });

  test("lightning keeps its original first-hit and chain damage at the discharge event", () => {
    const { zombie, target, clip } = encounter("ground_lightning");
    const second = { ...target, x: target.x + 60 };
    const third = { ...target, x: target.x + 120 };
    state.towers.push(second, third);
    zombie.update(clip.event.frame / clip.fps + .00001);
    assert.deepEqual([target.hp, second.hp, third.hp], [HEALTH - DAMAGE, HEALTH - DAMAGE / 2, HEALTH - DAMAGE / 2]);
    assert.equal(state.zombieProjectiles.length, 1);
    state.zombieProjectiles[0].update(1);
    assert.deepEqual([target.hp, second.hp, third.hp], [HEALTH - DAMAGE, HEALTH - DAMAGE / 2, HEALTH - DAMAGE / 2]);
  });

  test("all three enemy attack paths always apply their ordinary damage", () => {
    for (const type of ["ground_melee", "ground_ranged", "ground_lightning"]) {
      state.zombieProjectiles = [];
      const { zombie, target, clip } = encounter(type);
      zombie.update(20 / clip.fps + .001);
      for (const shot of state.zombieProjectiles) shot.update(1);
      assert.equal(target.hp, HEALTH - DAMAGE, type);
    }
  });

  test("a non-wave enemy has death visuals but cannot grant currency, EXP or kill credit", async () => {
    const { resolveZombieDeaths } = await import("../scr/systems/zombieRuntime.js");
    const { zombie } = encounter("ground_melee");
    assert.equal(zombie.groupIndex, null);
    state.zombies = [zombie];
    state.effects.zombieDeaths = [];
    const before = [state.money, state.diamonds, state.totalZombiesKilled, playerData.exp, playerData.totalMoneyEarned];
    zombie.hp = 0;
    resolveZombieDeaths();
    assert.equal(state.zombies.length, 0);
    assert.equal(state.effects.zombieDeaths.length, 1);
    assert.deepEqual([state.money, state.diamonds, state.totalZombiesKilled, playerData.exp, playerData.totalMoneyEarned], before);
  });

  test("the original melee, bullet and lightning critical damage multipliers are retained", t => {
    t.mock.method(Math, "random", () => 0);
    for (const [type, multiplier] of [["boss_ground", 1.8], ["ground_ranged", 1.6], ["ground_lightning", 1.7]]) {
      state.zombieProjectiles = [];
      const { zombie, target, clip } = encounter(type);
      zombie.update(clip.event.frame / clip.fps + .00001);
      for (const projectile of state.zombieProjectiles) projectile.update(1);
      close(target.hp, HEALTH - DAMAGE * multiplier, type);
    }
  });
});
