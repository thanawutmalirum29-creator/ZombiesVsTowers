// src/entities/Bullet.js
import { state } from "../core/state.js";
import { spawnDamage } from "../systems/damageSystem.js";
import { spawnBlood } from "../systems/bloodSystem.js";
import { applyElectricEffect } from "./Zombie.js";
import { playSFX } from "../systems/soundSystem.js";
import { spawnImpact, addScreenShake, getVFXEnabled } from "../systems/vfxSystem.js";

function projectilePaint(color, fallback) {
  return color && typeof color === "object" ? color : { color: color || fallback, core: "#fff6d9", shape: "round" };
}

export class Bullet {
  constructor(x, y, target, damage, color, radius = 2.5, critChance = 0, critDamage = 2, executeBonus = 0, slowFactor = 0, armorPierce = false, skin = "default") {
    this.x = x; this.y = y;
    this.target = target;
    this.baseDamage = damage;
    this.damage = damage;
    this.speed = 420; // world units per second
    this.hit = false;
    this.paint = projectilePaint(color, "#efbd58");
    this.color = this.paint.color;
    this.heading = Math.atan2(target.y - y, target.x - x);
    this.trail = 0;
    this.radius = radius;
    this.critChance = critChance;
    this.critDamage = critDamage;
    this.executeBonus = executeBonus; // ป้อม executioner: โบนัสดาเมจใส่ศัตรูเลือดต่ำ (ดูด้านล่าง)
    // ROADMAP.md หัวข้อ 7 เฟซ 1 — ป้อม cryo/prism_cannon: ดูการใช้ทั้งสองตัวนี้ใน update() ด้านล่าง
    this.skin = skin;
    this.slowFactor = slowFactor; // 0 = ไม่มีผล
    this.armorPierce = armorPierce;
    // Count only guaranteed damage while this homing shot is in flight.
    this.incomingDamage = this.afterArmor(damage);
    target.incomingDamage = (target.incomingDamage || 0) + this.incomingDamage;
  }

  afterArmor(damage) {
    return this.target.armor > 0 && !this.armorPierce ? Math.max(1, damage - this.target.armor) : damage;
  }

  finish() {
    this.target.incomingDamage = Math.max(0, this.target.incomingDamage - this.incomingDamage);
    this.hit = true;
  }

  update(dt) {
    if (this.hit) return;
    if (!state.zombies.includes(this.target)) { this.finish(); return; }

    const dx = this.target.x - this.x;
    const dy = this.target.y - this.y;
    const dist = Math.hypot(dx, dy);
    const travel = this.speed * dt;
    if (dist > travel + 8) {
      this.heading = Math.atan2(dy, dx);
      this.trail = Math.min(this.radius * 4, this.trail + travel);
      this.x += (dx / dist) * travel;
      this.y += (dy / dist) * travel;
    } else {
      let finalDamage = this.damage;
      let isCrit = false;
      if (Math.random() < this.critChance) { finalDamage *= this.critDamage; isCrit = true; }

      // execute bonus: คิดก่อนหักเกราะ (โบนัส %เลือดต่ำ ควรช่วยเจาะเกราะได้ด้วยถึงจะใช้ปิดจ๊อบบอสได้จริง)
      if (this.executeBonus > 0 && this.target.hp / this.target.maxHp <= 0.2) {
        finalDamage *= (1 + this.executeBonus);
      }

      // armor: ลดดาเมจแบบ flat หลัง crit/execute (ให้คริทเป็นตัวเจาะเกราะจริงจัง สมกับ hardcore)
      // พื้นดาเมจขั้นต่ำ 1 กันป้อมอ่อนแอโดนเกราะบล็อกจนทำอะไรไม่ได้เลย
      // armorPierce (ป้อม prism_cannon): ข้ามการหักเกราะทั้งหมด
      finalDamage = this.afterArmor(finalDamage);

      this.target.hp -= finalDamage;
      if (this.target.hp > 0) playSFX("hit");
      spawnImpact(this.target.x, this.target.y, { color: isCrit ? this.paint.core : this.color, count: isCrit ? 10 : 5, speed: isCrit ? 58 : 38 });
      if (isCrit) addScreenShake(0.35);
      if (this.target.hp <= 0) this.target.defeatColor ??= this.color;
      if (this.target.hp <= 0 && state.focusedZombie === this.target) state.focusedZombie = null;
      if (this.target.hp < 0) this.target.hp = 0;

      if (this.target.hp > 0) {
        spawnDamage(this.target.x, this.target.y, Math.floor(finalDamage), isCrit ? "crit" : "zombie");
        // Cryo recovers gradually. Zombie.updateSpeed combines it with the strongest active pulse.
        if (this.slowFactor > 0) {
          if (this.slowFactor <= this.target.cryoFactor) this.target.cryoSkin = this.skin;
          this.target.cryoFactor = Math.min(this.target.cryoFactor, this.slowFactor);
          this.target.updateSpeed();
        }
      }

      spawnBlood(this.target.x, this.target.y);
      this.finish();
    }
  }

  draw(ctx) {
    const r = this.radius;
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.heading);
    if (this.trail && getVFXEnabled()) {
      ctx.save();
      ctx.globalAlpha *= .4;
      ctx.fillStyle = this.color;
      ctx.beginPath();
      ctx.moveTo(-this.trail, 0); ctx.lineTo(0, -r * .85); ctx.lineTo(0, r * .85);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = this.color;
    ctx.beginPath();
    if (this.paint.shape === "shard") {
      ctx.moveTo(2 * r, 0); ctx.lineTo(0, -r); ctx.lineTo(-1.7 * r, 0); ctx.lineTo(0, r);
    } else if (this.paint.shape === "slug") {
      ctx.moveTo(-1.3 * r, -r); ctx.lineTo(.5 * r, -r);
      ctx.quadraticCurveTo(2.5 * r, 0, .5 * r, r);
      ctx.lineTo(-1.3 * r, r); ctx.closePath();
    } else if (this.paint.shape === "water") {
      ctx.moveTo(-2.4 * r, 0);
      ctx.quadraticCurveTo(.8 * r, -2.1 * r, 1.3 * r, 0);
      ctx.quadraticCurveTo(.8 * r, 2.1 * r, -2.4 * r, 0);
    } else {
      ctx.ellipse(0, 0, r * (this.paint.shape === "dart" ? 2.4 : 1.45), r, 0, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.fillStyle = this.paint.core;
    ctx.beginPath();
    ctx.ellipse(.25 * r, -.22 * r, .75 * r, .34 * r, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

export class LightningBullet {
  constructor(x, y, target, damage, cfg, color, muzzlePosition = null, bossDamageFactor = 1) {
    this.x = x; this.y = y;
    this.target = target;
    this.damage = damage;
    this.paint = projectilePaint(color, "#88f");
    this.color = this.paint.color;
    this.life = 0.15;
    this.muzzlePosition = muzzlePosition;
    this.bossDamageFactor = bossDamageFactor;
    this.chainLeft = cfg.chainCount;
    this.chainRange = cfg.chainRange;
    this.chainDecay = cfg.chainDecay;
    this.chainType = target.type;
    this.hitTargets = [];
    this.hit = false;
    this.strikes = [];
    this.applyChain(target);
  }

  applyChain(target) {
    if (!target || this.chainLeft < 0) return;

    // chain lightning หักเกราะแค่ครึ่งเดียว (ไม่งั้นซอมบี้เกราะหนากลายเป็นด่านที่ป้อมสายชนโดนบล็อกสนิท
    // ทั้งที่จุดเด่นของสายชนคือกวาดหลายตัว ไม่ใช่เจาะเกราะ — งั้นก็ให้พอไหวแต่ไม่คุ้มสุด)
    let dmg = this.damage * (target.isBoss ? this.bossDamageFactor : 1);
    if (target.armor > 0) dmg = Math.max(1, dmg - target.armor * 0.5);

    target.hp -= dmg;
    if (target.hp <= 0) target.defeatColor ??= this.color;
    if (target.hp <= 0 && state.focusedZombie === target) state.focusedZombie = null;
    if (target.hp < 0) target.hp = 0;

    if (target.hp > 0) {
      spawnDamage(target.x, target.y, Math.floor(dmg), "zombie");
    }
    applyElectricEffect(target, this.color);
    if (target.hp < 0) target.hp = 0;

    this.hitTargets.push(target);
    this.strikes.push({ x1: this.x, y1: this.y, x2: target.x, y2: target.y });

    this.chainLeft--;
    this.damage *= this.chainDecay;

    let next = null;
    let minDist = Infinity;
    for (const z of state.zombies) {
      if (this.hitTargets.includes(z)) continue;
      if (z.hp <= 0) continue;
      if (z.type !== this.chainType) continue;
      const d = Math.hypot(z.x - target.x, z.y - target.y);
      if (d <= this.chainRange && d < minDist) { minDist = d; next = z; }
    }

    if (next) {
      this.x = target.x; this.y = target.y;
      this.applyChain(next);
    }
  }

  update(dt) {
    this.life -= dt;
    if (this.life <= 0) this.hit = true;
  }

  draw(ctx) {
    ctx.save();
    ctx.globalAlpha *= Math.min(1, this.life / .06);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const muzzle = this.muzzlePosition?.();
    for (const [index, s] of this.strikes.entries()) {
      const x1 = !index && muzzle ? muzzle.x : s.x1;
      const y1 = !index && muzzle ? muzzle.y : s.y1;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      for (let i = 1; i < 6; i++) {
        const t = i / 6;
        ctx.lineTo(x1 + (s.x2 - x1) * t + (Math.random() - .5) * 8,
          y1 + (s.y2 - y1) * t + (Math.random() - .5) * 8);
      }
      ctx.lineTo(s.x2, s.y2);
      ctx.strokeStyle = this.color;
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = this.paint.core;
      ctx.stroke();
    }
    ctx.restore();
  }
}
