// src/entities/Zombie.js
import { state, makeMapConfig } from "../core/state.js";
import { equippedZombieSkin, renderZombie, zombieTypeOf } from "../render/zombieSkins/index.js";
import { ZOMBIE_ART } from "../render/zombieMotion.js";
import { getZombieAttackClip, zombieAttackSockets } from "../render/zombieAttacks.js";
import { addScreenShake, spawnImpact } from "../systems/vfxSystem.js";
import { destroyTower, hitTower } from "./Tower.js";
import { ZombieBullet, ZombieLightning } from "./ZombieProjectiles.js";
import { isOperational } from "../systems/survival.js";
import { playSFX } from "../systems/soundSystem.js";
import { drawRoarRadius } from "../render/bossRoar.js";
import { BOSS_ROAR, ROAR_END, zombieAttackProfile } from "../data/zombieCombat.js";
import { newStatus, movementFactor, advanceStatus } from "../systems/statusEffects.js";
import { drawZombieGroundEffects, drawZombieStatus } from "../render/elementalEffects.js";
import { spawnDamage } from "../systems/damageSystem.js";

let mapConfig = null;
export function setZombieMapConfig(canvas) {
  mapConfig = makeMapConfig(canvas);
}

export class Zombie {
  constructor(type, hp, speed, damage, reward, isBoss = false, attackMode = "melee", armor = 0, groupIndex = null, regenPercent = 0, subtype = null) {
    this.type = type;
    this.moveType = type;
    this.isBoss = isBoss;
    this.dead = false;
    // ART_PLAN.md ข้อ 3 — "ชนิดย่อย" จริง (เช่น swarm_fast/armored_ground) ให้ฟังก์ชันวาดใน zombieSkins/base.js
    // ปรับ สี/ขนาด/ลาย ต่างจากตัวฐานในกลุ่มเดียวกัน (moveType/attackMode อย่างเดียวไม่พอ เพราะซอมบี้หลายชนิด
    // ใช้ค่าคู่นี้ซ้ำกัน) null = ไม่มีชนิดย่อย ใช้ภาพฐานของกลุ่มตามปกติ
    this.subtype = subtype;
    this.armor = armor; // ลดดาเมจที่ได้รับจากป้อมแบบ flat ต่อนัด (ดู Bullet.js) — กลไกใหม่สำหรับ hardcore
    // ROADMAP.md หัวข้อ 7 เฟซ 2 — brute_ground: ฟื้น hp ทุกเฟรมเป็นสัดส่วนของ maxHp/วิ (ดู update() ด้านล่าง)
    // 0 = ไม่มีผลอะไรเลย (ซอมบี้เดิมทุกตัวส่งค่านี้เป็น 0 พฤติกรรมเดิมไม่เปลี่ยน)
    this.regenPercent = regenPercent;

    // index ของกลุ่มศัตรูใน active_wave.enemies ฝั่ง server (ดู scr/systems/waveController.js)
    // ใช้ตอนตายจริงเพื่อขอเครดิตเงิน/เพชร/exp จาก /wave/kill ให้ตรงกับกลุ่มที่ server ออกให้
    // null = ตัวอย่างภาพหรือ fixture ที่ไม่ได้อยู่ในเวฟจริง ไม่ได้รับรางวัล
    this.groupIndex = groupIndex;

    this.x = 180 + (Math.random() * 100 - 50);
    this.y = -20;
    this.spawnX = this.x;
    this.spawnY = this.y;
    this.status = newStatus();
    this.vx = 0;
    this.vy = 0;

    this.baseSpeed = speed; // ห้ามเปลี่ยนตรงนี้
    this.speedMult = 1;
    this.cryoFactor = 1;
    this.pulse = null;
    this.speed = speed;

    this.retargetDelay = 0;

    this.hp = hp;
    this.maxHp = hp;
    this.attackDamage = damage;
    this.reward = reward;
    this.bossPhase = 1;
    this.roar = null;
    this.roarCooldown = isBoss ? BOSS_ROAR.firstDelay : 0;

    this.attackMode = attackMode;
    // v2 หมายเหตุ: ของเดิม lightning ระยะ 280 แต่ป้อมแรงสุด (aimRange = range*1.25) ในเกมได้แค่ pomegranate_storm
    // ที่ 287.5 เท่านั้น (ป้อมอื่นที่ตี ground/both ได้ทุกตัวไม่ถึง 280 เลย สูงสุดคือ storm ที่ 262.5)
    // แปลว่า ground_lightning/air_lightning ยืนยิงจากระยะที่ป้อมแทบทุกตัวสวนกลับไม่ได้เลย กลายเป็นตัวปั่นดาเมจฟรี
    // ที่ไม่มีทางสู้ตั้งแต่เวฟ 70 เป็นต้นไป — เดิมลดเหลือ 170 และปรับเป็น 185 ให้ไกลกว่า "ranged"(160)
    // แต่ป้อมสาย both เกรดกลางๆ (diamond_cannon/lightning/storm/vanguard aimRange 200-262.5) ยิงโต้ได้จริง
    const attackProfile = zombieAttackProfile(attackMode);
    this.attackRange = attackProfile.range;
    this.stopRange = this.attackRange;
    this.attackCooldown = attackProfile.cooldown;
    this.attackTimer = 0;
    this.attackAnimation = null;
    this.attackSequence = 0;

    this.critChance = isBoss ? 0.10 : 0.05;
    this.critDamage = 1.8;

    this.targetTower = null;

    this.inWanderZone = false;
    this.wanderAngle = Math.random() * Math.PI * 2;
    this.wanderTimer = 0;

    this.electricTime = 0;
    this.electricColor = "#88f";

    this.animTime = Math.random() * Math.PI * 2;
    this.aimAngle = 0;
    this.moving = false;
    this.motionPeriod = ZOMBIE_ART[zombieTypeOf(this)]?.period ?? .86;
  }

  findTarget() {
    const towers = state.towers;
    if (towers.length === 0) return null;
    let closest = null;
    let minDist = Infinity;
    for (const t of towers) {
      if (t.dead || t.destroying || t.hp <= 0) continue;
      const dist = Math.hypot(t.x - this.x, t.y - this.y);
      if (dist < minDist) { minDist = dist; closest = t; }
    }
    return closest;
  }

  updateSpeed() {
    const oldSpeed = Math.max(0.0001, this.speed);
    this.speed = this.baseSpeed * this.speedMult * movementFactor(this);
    const scale = this.speed / oldSpeed;
    this.vx *= scale;
    this.vy *= scale;
  }

  applyPulseSlow(factor, duration, gap, skin = "default") {
    if (this.pulse?.factor === 1) return; // All emitters share this target's recovery window.
    if (this.pulse) {
      if (factor <= this.pulse.factor) this.pulse.skin = skin;
      this.pulse.factor = Math.min(this.pulse.factor, factor);
    } else {
      this.pulse = { factor, timeLeft: duration + gap, gap, skin };
    }
    this.updateSpeed();
  }

  update(dt) {
    if (this.dead || this.hp <= 0) {
      this.attackAnimation = null;
      this.roar = null;
      return;
    }
    const activeDt = advanceStatus(this, dt, (z, hit) => spawnDamage(z.x,z.y,Math.max(1,Math.round(hit)),"zombie"));
    if (this.hp <= 0) return;
    // Regeneration and the original slows use simulation time even when frozen/attacking.
    if (this.regenPercent > 0) this.hp = Math.min(this.maxHp,this.hp+this.maxHp*this.regenPercent*dt);
    if (this.electricTime > 0) this.electricTime -= dt;
    if (this.cryoFactor < 1) {
      this.cryoFactor = Math.min(1,this.cryoFactor+dt*1.2);
      this.updateSpeed();
    }
    const x = this.x, y = this.y;
    if (activeDt > 1e-9) {
      this.attackTimer = Math.max(0, this.attackTimer - activeDt);
      // Pause the committed attack/roar itself during the frozen portion.
      this.advanceAttack(activeDt);
      this.updateBehavior(activeDt);
    }
    if (this.pulse) {
      this.pulse.timeLeft -= dt;
      if (this.pulse.factor < 1 && this.pulse.timeLeft <= this.pulse.gap + 1e-9) {
        this.pulse.factor = 1;
        this.updateSpeed();
      }
      if (this.pulse.timeLeft <= 1e-9) this.pulse = null;
    }
    if (activeDt <= 1e-9) { this.moving = false; return; }
    // Wander and entry movement change position directly without setting vx/vy.
    const dx = this.x - x, dy = this.y - y;
    const distance = Math.hypot(dx, dy);
    this.moving = distance > 4 * activeDt;
    if (this.moving && !this.targetTower) this.aimAngle = Math.atan2(dy, dx);
    const strideTime = this.moving ? distance / Math.max(1, this.baseSpeed) : 0;
    const motionTime = this.moveType === "air" ? Math.max(.85 * activeDt, strideTime) : strideTime;
    this.animTime += 2 * Math.PI * motionTime / this.motionPeriod;
  }

  startAttack() {
    const type = zombieTypeOf(this);
    const clip = getZombieAttackClip(type, equippedZombieSkin(type));
    if (!clip) return; // The manifest is loaded before the battle can start.
    this.attackAnimation = {
      clip,
      elapsed: 0,
      frame: 0,
      eventFired: false,
      target: this.targetTower,
      facing: Math.cos(this.aimAngle) < -.18 ? -1 : 1,
      socketIndex: this.attackSequence++ % clip.sockets.length,
      damage: this.attackDamage,
    };
    this.vx = 0;
    this.vy = 0;
    this.attackTimer = this.attackCooldown;
  }

  advanceAttack(dt) {
    const attack = this.attackAnimation;
    if (!attack) return;
    const { clip } = attack;
    const previous = attack.elapsed * clip.fps;
    attack.elapsed += dt;
    const next = attack.elapsed * clip.fps;
    attack.frame = Math.min(clip.layout.frameCount - 1, Math.floor(next + 1e-9));

    if (!attack.eventFired && previous <= clip.event.frame && next + 1e-9 >= clip.event.frame) {
      // Consume even a cancelled event: a new target must never inherit this windup.
      attack.eventFired = true;
      this.resolveAttack(attack, Math.max(0, attack.elapsed - clip.event.frame / clip.fps));
    }
    // Check the event first, including when one update skips the entire remaining clip.
    if (next + 1e-9 >= clip.layout.frameCount) this.attackAnimation = null;
  }

  resolveAttack(attack, elapsedSinceEvent) {
    const target = attack.target;
    if (!target || target.dead || target.destroying || target.hp <= 0 || !state.towers.includes(target)) return;
    const { clip, damage } = attack;
    const socket = zombieAttackSockets(this, attack)[attack.socketIndex];
    const skin = clip.skin;
    switch (clip.event.type) {
      case "hit": {
        let finalDamage = damage;
        let isCrit = false;
        if (Math.random() < this.critChance) { finalDamage *= this.critDamage; isCrit = true; }
        hitTower(target, finalDamage, isCrit);
        spawnImpact(socket.x, socket.y, { color: skin === "Songkran" ? "#ffb9ab" : "#e6a059", count: 4, speed: 24 });
        break;
      }
      case "release": {
        // Dual muzzles alternate one projectile per attack. Aim from that socket, not
        // the body centre: the old centre angle would miss with an off-axis muzzle.
        const angle = Math.atan2(target.y - socket.y, target.x - socket.x);
        const bullet = new ZombieBullet(socket.x, socket.y, target, damage, angle, skin);
        bullet.spawnRemainder = elapsedSinceEvent;
        state.zombieProjectiles.push(bullet);
        break;
      }
      case "discharge": {
        const lightning = new ZombieLightning(socket.x, socket.y, target, damage, skin);
        lightning.spawnRemainder = elapsedSinceEvent;
        state.zombieProjectiles.push(lightning);
        break;
      }
    }
    if (target.hp <= 0) {
      destroyTower(target);
      if (this.targetTower === target) this.targetTower = null;
      this.retargetDelay = 0.25;
    }
  }

  updateBehavior(dt) {
    if (this.isBoss) {
      if (this.roar) {
        this.advanceRoar(dt);
        return;
      }
      this.roarCooldown = Math.max(0, this.roarCooldown - dt);
    }

    if (this.attackAnimation) {
      // Keep the committed pose and sockets planted through windup and recovery.
      this.vx = 0;
      this.vy = 0;
      this.retargetDelay = Math.max(0, this.retargetDelay - dt);
      return;
    }

    if (this.retargetDelay > 0) {
      this.retargetDelay -= dt;
      this.vx *= 0.85; this.vy *= 0.85;
      this.x += this.vx * dt; this.y += this.vy * dt;
      return;
    }

    if (!this.targetTower || this.targetTower.dead || this.targetTower.destroying ||
        this.targetTower.hp <= 0 || !state.towers.includes(this.targetTower)) {
      this.targetTower = this.findTarget();
      if (this.targetTower) {
        this.inWanderZone = false;
        this.vx = 0; this.vy = 0;
      }
    }

    if (!this.targetTower) {
      const { WANDER_MIN_X, WANDER_MAX_X, WANDER_MIN_Y, WANDER_MAX_Y } = mapConfig;

      if (!this.inWanderZone) {
        const targetY = (WANDER_MIN_Y + WANDER_MAX_Y) / 2;
        this.vx = 0; this.vy = 0;
        if (this.y < targetY) {
          this.y += this.speed * 0.4 * dt;
          return;
        }
        this.inWanderZone = true;
        this.wanderTimer = 0;
      }

      this.wanderTimer -= dt;
      if (this.wanderTimer <= 0) {
        this.wanderTimer = 1.5 + Math.random() * 1.5;
        this.wanderAngle = Math.random() * Math.PI * 2;
      }

      const idleSpeed = this.speed * 0.25;
      this.vx = 0; this.vy = 0;
      this.x += Math.cos(this.wanderAngle) * idleSpeed * dt;
      this.y += Math.sin(this.wanderAngle) * idleSpeed * dt;

      if (this.x < WANDER_MIN_X || this.x > WANDER_MAX_X) this.wanderAngle = Math.PI - this.wanderAngle;
      if (this.y < WANDER_MIN_Y || this.y > WANDER_MAX_Y) this.wanderAngle = -this.wanderAngle;
      return;
    }

    const dx = this.targetTower.x - this.x;
    const dy = this.targetTower.y - this.y;
    const dist = Math.hypot(dx, dy);
    this.aimAngle = Math.atan2(dy, dx);

    if (this.isBoss && this.roarCooldown <= 1e-9 && dist <= BOSS_ROAR.engageRange) {
      const skin = equippedZombieSkin(zombieTypeOf(this));
      this.roar = { elapsed: 0, pulses: 0, damage: this.attackDamage * BOSS_ROAR.damageFactor, skin };
      this.vx = this.vy = 0;
      playSFX("inhale");
      return;
    }

    const approachBuffer = 6;
    if (dist > this.stopRange + approachBuffer) {
      const targetVx = (dx / dist) * this.speed;
      const targetVy = (dy / dist) * this.speed;
      this.vx += (targetVx - this.vx) * 0.15;
      this.vy += (targetVy - this.vy) * 0.15;
      const v = Math.hypot(this.vx, this.vy);
      if (v > this.speed) {
        const k = this.speed / v;
        this.vx *= k; this.vy *= k;
      }
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      return;
    }

    this.vx *= 0.8; this.vy *= 0.8;
    this.x += this.vx * dt; this.y += this.vy * dt;

    if (this.attackTimer > 1e-9) return;
    this.startAttack();
  }

  advanceRoar(dt) {
    const roar = this.roar;
    roar.elapsed += dt;
    // Consume each beat exactly once, even when an update crosses several beats.
    while (roar.pulses < BOSS_ROAR.pulses &&
           roar.elapsed + 1e-9 >= BOSS_ROAR.windup + roar.pulses * BOSS_ROAR.interval) {
      roar.pulses++;
      playSFX(roar.skin === "Songkran" ? "songkranRoar" : "roar");
      addScreenShake(.65);
      for (const tower of state.towers) {
        if (!isOperational(tower) || Math.hypot(tower.x - this.x, tower.y - this.y) > BOSS_ROAR.radius) continue;
        hitTower(tower, roar.damage, false);
        if (tower.hp <= 0) destroyTower(tower);
      }
    }
    if (roar.elapsed + 1e-9 >= ROAR_END) {
      this.roar = null;
      this.roarCooldown = BOSS_ROAR.cooldown;
    }
  }

  draw(ctx) {
    if (this.hp <= 0) return;
    if (this.roar) drawRoarRadius(ctx, this);
    const size = ZOMBIE_ART[zombieTypeOf(this)]?.size ?? 40;
    drawZombieGroundEffects(ctx, this, size, state.waveElapsed);
    renderZombie(ctx, this);
    drawZombieStatus(ctx, this, size, state.waveElapsed);

    if (this.electricTime > 0) {
      ctx.save();
      ctx.strokeStyle = this.electricColor;
      ctx.lineWidth = 2;
      ctx.shadowColor = this.electricColor;
      ctx.shadowBlur = 12;
      const radius = (this.isBoss ? 22 : 14) + Math.sin(Date.now() * 0.03) * 3;
      ctx.beginPath();
      const points = 10;
      for (let i = 0; i <= points; i++) {
        const a = (i / points) * Math.PI * 2;
        const r = radius + (Math.random() - 0.5) * 6;
        const x = this.x + Math.cos(a) * r;
        const y = this.y + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    if (state.focusedZombie === this && this.hp > 0) {
      const size = this.isBoss ? 26 : 18;
      const yOffset = this.isBoss ? 50 : 34;
      ctx.save();
      const pulse = 1 + Math.sin(Date.now() * 0.01) * 0.15;
      ctx.translate(this.x, this.y - yOffset);
      ctx.scale(pulse, pulse);
      ctx.strokeStyle = "#ff4444";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-size * 0.4, 0); ctx.lineTo(size * 0.4, 0);
      ctx.moveTo(0, -size * 0.4); ctx.lineTo(0, size * 0.4);
      ctx.stroke();
      ctx.restore();
    }
  }
}

export function applyElectricEffect(zombie, color) {
  zombie.electricTime = 0.25;
  zombie.electricColor = color || "#88f";
}
