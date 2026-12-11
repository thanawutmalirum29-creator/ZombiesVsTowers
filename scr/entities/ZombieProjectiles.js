// src/entities/ZombieProjectiles.js
import { state } from "../core/state.js";
import { hitTower } from "./Tower.js";

export class ZombieBullet {
  constructor(x, y, target, damage, angle, skin) {
    this.x = x; this.y = y;
    this.target = target;
    this.damage = damage;
    this.speed = 220;
    // เดิมมีการคำนวณ targetVx/targetVy (ไล่เป้าหมายที่ขยับ) แต่ไม่เคยถูกใช้จริง — เอาโค้ดตายทิ้ง
    // (ดู AUDIT.md ข้อ 8) กระสุนยิงตรงไปตามมุมตอนยิงเหมือนของเดิมจริง ๆ
    this.vx = Math.cos(angle) * this.speed;
    this.vy = Math.sin(angle) * this.speed;
    this.sprayAngle = skin === "Songkran" ? angle : null;
    this.hit = false;
  }

  update(dt) {
    if (this.hit) return;
    if (!this.target || this.target.dead || this.target.destroying || this.target.hp <= 0 ||
        !state.towers.includes(this.target)) { this.hit = true; return; }

    const dx = this.target.x - this.x;
    const dy = this.target.y - this.y;
    const stepX = this.vx * dt;
    const stepY = this.vy * dt;
    const distanceSquared = stepX * stepX + stepY * stepY;
    const along = distanceSquared > 0
      ? Math.max(0, Math.min(1, (dx * stepX + dy * stepY) / distanceSquared)) : 0;
    const reachesTarget = Math.hypot(dx - stepX * along, dy - stepY * along) < 10;
    // Swept collision retains impact damage even if a slow frame crosses the target.
    this.x += stepX * (reachesTarget ? along : 1);
    this.y += stepY * (reachesTarget ? along : 1);

    if (reachesTarget) {
      this.hit = true;
      let finalDamage = this.damage;
      let isCrit = false;
      if (Math.random() < 0.05) { finalDamage *= 1.6; isCrit = true; }

      hitTower(this.target, finalDamage, isCrit);
    }
  }

  draw(ctx) {
    if (this.sprayAngle !== null) {
      ctx.fillStyle = "#ff806f";
      ctx.beginPath();
      ctx.ellipse(this.x, this.y, 5, 2.8, this.sprayAngle, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#e0f9ff";
      ctx.fillRect(this.x - 1, this.y - 1, 2, 1.5);
      return;
    }
    ctx.fillStyle = "#ff6666";
    ctx.beginPath();
    ctx.arc(this.x, this.y, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

export class ZombieLightning {
  constructor(x, y, target, damage, skin) {
    this.x = x; this.y = y;
    this.damage = damage;
    this.life = 0.12;
    this.hit = false;
    this.chainRange = 120;
    this.maxChains = 2;
    this.chainTargets = [];
    this.color = skin === "Songkran" ? "#ffb9ab" : "#ff88ff";
    this.calculateChains(target);
  }

  calculateChains(startTarget) {
    let current = startTarget;
    let chainsLeft = this.maxChains;

    while (current && chainsLeft >= 0) {
      if (current.dead || current.hp <= 0) break;
      this.chainTargets.push(current);

      let finalDamage = this.damage * (chainsLeft === this.maxChains ? 1 : 0.5);
      let isCrit = false;
      if (Math.random() < 0.07) { finalDamage *= 1.7; isCrit = true; }

      hitTower(current, finalDamage, isCrit);

      let next = null;
      let minDist = Infinity;
      for (const t of state.towers) {
        if (t.dead || t.hp <= 0) continue;
        if (this.chainTargets.includes(t)) continue;
        const dist = Math.hypot(t.x - current.x, t.y - current.y);
        if (dist < this.chainRange && dist < minDist) { minDist = dist; next = t; }
      }

      current = next;
      chainsLeft--;
    }
  }

  update(dt) {
    this.life -= dt;
    if (this.life <= 0) this.hit = true;
  }

  draw(ctx) {
    if (this.chainTargets.length === 0) return;
    ctx.strokeStyle = this.color;
    ctx.lineWidth = 3;
    ctx.shadowColor = this.color;
    ctx.shadowBlur = 12;
    let prev = { x: this.x, y: this.y };
    for (const t of this.chainTargets) {
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(t.x, t.y);
      ctx.stroke();
      prev = t;
    }
    ctx.shadowBlur = 0;
  }
}
