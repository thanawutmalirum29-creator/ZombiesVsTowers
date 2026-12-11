// src/entities/Tower.js
import { state } from "../core/state.js";
import { TOWER_TYPES, MAX_TOWER_LEVEL } from "../data/towerTypes.js";
import { drawTowerUnit, equippedTowerSkin, towerPort } from "../render/towerSkins/index.js";
import { drawPoisonedTower } from "../render/brutePoison.js";
import { FIRE_DURATION, rotatePort, towerShotPaint } from "../data/towerWeapons.js";
import { Bullet, LightningBullet } from "./Bullet.js";
import { spawnDamage } from "../systems/damageSystem.js";
import { emitSlowPulse, emitBarrier } from "../systems/relays.js";
import { castSpecialTower } from "../systems/specialTowers.js";
import { playSFX } from "../systems/soundSystem.js";
import { spawnRing, spawnImpact, addScreenShake } from "../systems/vfxSystem.js";
import { SURVIVAL_RULES, queueHealerPulse, flushHealerPulses, resetRebuildAssist } from "../systems/survival.js";

export function getTowerTarget(tower) {
  let candidates = state.zombies.filter(z => {
    if (z.hp <= 0) return false;
    const dist = Math.hypot(z.x - tower.x, z.y - tower.y);
    if (dist > tower.aimRange) return false;
    if (tower.targetType === "ground") return z.moveType === "ground";
    if (tower.targetType === "air") return z.moveType === "air";
    return true;
  });

  if (candidates.length === 0) return null;

  if (state.focusedZombie && state.focusedZombie.hp > 0 && candidates.includes(state.focusedZombie)) {
    return state.focusedZombie;
  }

  candidates = candidates.filter(z => z.hp > (z.incomingDamage || 0));
  if (!candidates.length) return null;
  if (tower.targetMode !== "maxHpHigh") {
    const bossFirst = tower.targetMode === "bossFirst";
    const preferred = candidates.filter(z => Boolean(z.isBoss) === bossFirst);
    if (preferred.length) candidates = preferred;
  }

  if (tower.targetType === "both") {
    if (tower.targetPriority === "air") {
      candidates.sort((a, b) => (a.moveType === b.moveType ? 0 : a.moveType === "air" ? -1 : 1));
    }
    if (tower.targetPriority === "ground") {
      candidates.sort((a, b) => (a.moveType === b.moveType ? 0 : a.moveType === "ground" ? -1 : 1));
    }
  }

  switch (tower.targetMode) {
    case "nearest":
      candidates.sort((a, b) => Math.hypot(a.x - tower.x, a.y - tower.y) - Math.hypot(b.x - tower.x, b.y - tower.y));
      break;
    case "maxHpLow":
      candidates.sort((a, b) => a.maxHp - b.maxHp);
      break;
    case "maxHpHigh":
      candidates.sort((a, b) => b.maxHp - a.maxHp);
      break;
    case "bossFirst":
    case "hpPercentLow":
      candidates.sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp));
      break;
  }

  return candidates[0];
}

export class Tower {
  constructor(x, y, type = "normal") {
    const cfg = TOWER_TYPES[type];

    this.x = x; this.y = y;
    this.type = type;
    this.level = 1;
    this.color = cfg.color;

    this.targetType = cfg.target;
    this.targetPriority = "air";
    this.targetMode = "hpPercentLow";
    this.currentTarget = null;

    this.range = cfg.range;
    this.aimRange = cfg.range * 1.25;

    this.turnSpeed = 8;
    this.angle = 0;
    this.targetAngle = 0;

    this.damage = cfg.damage;
    this.cooldownMax = cfg.cooldown;
    this.cooldown = 0;

    this.critChance = cfg.critChance || 0.05;
    this.critDamage = cfg.critDamage || 2.0;
    this.executeBonus = cfg.executeBonus || 0; // ป้อม executioner: โบนัสดาเมจใส่ศัตรูเลือดต่ำกว่า 20%
    // ROADMAP.md หัวข้อ 7 เฟซ 1 — ป้อม cryo: ทำให้ศัตรูช้าลงชั่วคราวทุกนัดที่โดน (ดู Bullet.js)
    this.slowFactor = cfg.slowFactor || 0; // 0 = ไม่มีผล, เช่น 0.4 = เหลือความเร็ว 40% ชั่วคราวแล้วค่อยฟื้น
    // ป้อม prism_cannon: เจาะเกราะเต็ม (ข้ามการหักดาเมจจาก armor ทั้งหมด ดู Bullet.js)
    this.armorPierce = !!cfg.armorPierce;

    this.maxHp = cfg.hp;
    this.hp = cfg.hp;
    this.barrier = null;
    this.poison = null;
    this.shieldCap = cfg.shield?.cap ?? 0;
    this.pulseSlow = cfg.pulse?.slow ?? 0;

    this.healPercent = cfg.healPercent || 0;
    this.healCount = cfg.healCount || 0;
    this.isHealer = this.healPercent > 0;
    this.healFx = 0; // ART_PLAN.md ข้อ 9 — จับเวลาเรืองแสง/เส้นแสงตอนฮีลจริง
    this.healFxTargets = []; // ตำแหน่งสัมพัทธ์ของป้อมที่กำลังฮีล (สำหรับวาดเส้นแสง)

    this.totalInvest = 0;
    this.modules = {};
    this.bossDamageFactor = 1;
    this.rebuildTimeFactor = 1;

    this.spawnAnim = 1;
    this.spawnAngle = -Math.PI / 2;
    this.fireAnim = 0;
    this.shotIndex = -1;
    this.destroyAnim = 0;

    this.spawnTime = Date.now();
    this.dead = false;
    this.destroying = false;
    this.waitingRespawn = false;
    this.respawnProgress = 1;
    resetRebuildAssist(this);
  }

  getMaxLevel() {
    return TOWER_TYPES[this.type].maxLevel || MAX_TOWER_LEVEL;
  }

  getBulletColor(skin = equippedTowerSkin(this.type)) {
    return towerShotPaint(this.type, skin).color;
  }

  muzzlePosition(skin, port = towerPort(this, skin)) {
    const offset = rotatePort(port, this.angle);
    return { x: this.x + offset.x, y: this.y + offset.y };
  }

  update(dt) {
    // HP-zero projectile victims cannot take one last shot before the normal
    // damage-phase resolver runs. Destruction remains idempotent.
    if (this.hp <= 0 && !this.destroying && !this.dead) destroyTower(this);
    if (this.destroying) {
      this.destroyAnim -= dt;

      if (this.destroyAnim <= 0) {
        this.destroying = false;
        this.dead = true;
        this.hp = 0;
        this.waitingRespawn = true;
        this.respawnProgress = 0;

        this.respawnDelay = 0.1;
      }
      return;
    }

    if (this.waitingRespawn) {
      this.respawnDelay -= dt;
      if (this.respawnDelay > 0) return;
      this.waitingRespawn = false;
      this.spawnAnim = 0;
    }

    if (this.respawnProgress < 1) {
      const speed = SURVIVAL_RULES.naturalRebuildProgressPerSecond;
      this.respawnProgress += dt * speed;
      if (this.respawnProgress > 1) this.respawnProgress = 1;
      this.spawnAnim = this.respawnProgress;
      this.hp = this.maxHp * this.respawnProgress;
      return;
    }

    this.dead = false;

    if (this.fireAnim > 0) {
      this.fireAnim -= dt;
      if (this.fireAnim < 0) this.fireAnim = 0;
    }

    if (this.healFx > 0) {
      this.healFx -= dt;
      if (this.healFx < 0) this.healFx = 0;
    }

    const cfg = TOWER_TYPES[this.type];
    if (cfg.special) {
      if (this.cooldown > 0) { this.cooldown = Math.max(0, this.cooldown - dt); return; }
      if (castSpecialTower(this)) {
        this.fireAnim = .08;
        this.cooldown = this.cooldownMax;
      }
      return;
    }
    if (this.isHealer || cfg.pulse || cfg.shield) {
      if (this.cooldown > 0) { this.cooldown -= dt; return; }
      if (cfg.pulse) emitSlowPulse(this, cfg.pulse, this.getBulletColor(), equippedTowerSkin(this.type));
      else if (cfg.shield) emitBarrier(this, cfg.shield, this.getBulletColor());
      else queueHealerPulse(this);
      // Each support pulse spends its cooldown even if no target is in range.
      this.cooldown = this.cooldownMax;
      return;
    }

    if (this.cooldown <= 0) this.currentTarget = getTowerTarget(this);
    const target = this.currentTarget;

    if (target) {
      this.targetAngle = Math.atan2(target.y - this.y, target.x - this.x);
      let diff = this.targetAngle - this.angle;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.angle += diff * Math.min(1, this.turnSpeed * dt);
    }

    if (this.cooldown > 0) { this.cooldown -= dt; return; }

    if (target) {
      const skin = equippedTowerSkin(this.type);
      const paint = towerShotPaint(this.type, skin);
      this.shotIndex++;
      this.fireAnim = FIRE_DURATION;
      const port = towerPort(this, skin);
      // Sight down the active barrel, including its lateral offset on multi-gun heads.
      const distance = Math.hypot(target.x - this.x, target.y - this.y);
      const correction = distance > Math.abs(port.y) ? Math.asin(port.y / distance) : 0;
      this.angle = this.targetAngle - correction;
      const { x: bx, y: by } = this.muzzlePosition(skin, port);
      if (cfg.chainCount) {
        state.bullets.push(new LightningBullet(bx, by, target, this.damage, cfg, paint, () => this.muzzlePosition(skin), this.bossDamageFactor));
        spawnRing(target.x, target.y, 18, .18, paint.color);
      } else {
        const damage = this.damage * (target.isBoss ? this.bossDamageFactor : 1);
        state.bullets.push(new Bullet(bx, by, target, damage, paint, port.r,
          this.critChance, this.critDamage, this.executeBonus, this.slowFactor, this.armorPierce, skin));
      }
      this.cooldown = this.cooldownMax;
      const sound = skin === "Songkran" ? "splash" : cfg.chainCount ? "zap" : port.r >= 3 ? "heavyShot" : "shoot";
      playSFX(sound);
    }
  }

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    drawTowerUnit(ctx, this, this.angle, equippedTowerSkin(this.type), state.waveElapsed);
    if (this.poison) drawPoisonedTower(ctx, this, state.waveElapsed);
    ctx.restore();

    // Keep the slot number, level and health on one fixed plate, clear of the rotating head.
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.fillStyle = "#19251bf2";
    ctx.fillRect(-22, 20, 44, 16);
    ctx.fillStyle = "#4a5842";
    ctx.fillRect(-20, 21, 40, 3);
    ctx.fillStyle = this.dead ? "#d79555" : "#b2d977";
    const health = Math.max(0, Math.min(1, this.hp / this.maxHp));
    ctx.fillRect(-20, 21, Math.round(40 * health), 3);
    if (this.barrier?.remaining > 0) {
      ctx.fillStyle = "#85abff";
      ctx.fillRect(-20, 24, Math.ceil(40 * this.barrier.remaining / this.barrier.capacity), 2);
    }
    if (this.dead && this.rebuildAssistUsed > 0) {
      // Green marks progress supplied by Healers; the orange segment is natural
      // construction. A full bar never waits for a hidden minimum-time gate.
      const assisted = Math.min(health, this.rebuildAssistUsed);
      const naturalWidth = Math.round(40 * (health - assisted));
      ctx.fillStyle = "#3cff9e";
      ctx.fillRect(-20 + naturalWidth, 21, Math.round(40 * health) - naturalWidth, 3);
    }
    ctx.font = "bold 9px monospace";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillStyle = "#b7c7a9";
    if (this.slot) ctx.fillText(String(this.slot.index + 1).padStart(2, "0"), -18, 30);
    ctx.textAlign = "right";
    ctx.fillStyle = "#eff5cc";
    ctx.fillText(this.level >= this.getMaxLevel() ? "MAX" : `L${this.level}`, 18, 30);

    if (!this.dead && Date.now() - this.spawnTime <= 10000) {
      // Ground is a track, air is a wing. The dual-target badge shows both.
      ctx.fillStyle = "#d0dbaf";
      if (this.isHealer) {
        ctx.fillStyle = "#a1eab0";
        ctx.fillRect(-3, 29, 7, 2);
        ctx.fillRect(0, 26, 2, 8);
      }
      if (this.targetType === "ground" || this.targetType === "both") ctx.fillRect(-3, 32, 6, 2);
      if (this.targetType === "air" || this.targetType === "both") {
        ctx.beginPath();
        ctx.moveTo(-4, 30); ctx.lineTo(3, 25); ctx.lineTo(1, 30);
        ctx.closePath(); ctx.fill();
      }
    }
    ctx.restore();
  }
}

// Melee, ranged impact and every lightning hop share the same shield pool.
export function hitTower(tower, damage, isCrit, source = isCrit ? "zombieCrit" : "tower") {
  if (source !== "poison") playSFX("towerHit");
  let hpDamage = damage;
  if (tower.barrier?.remaining > 0) {
    const absorbed = Math.min(damage, tower.barrier.remaining);
    tower.barrier.remaining -= absorbed;
    hpDamage -= absorbed;
    spawnDamage(tower.x, tower.y - 12, `โล่ −${Math.ceil(absorbed)}`, "shield");
  }
  tower.hp -= hpDamage;
  if (hpDamage > 0) spawnDamage(tower.x, tower.y, Math.floor(hpDamage), source);
}

export function destroyTower(tower) {
  if (tower.destroying || tower.dead) return;
  tower.hp = 0;
  tower.barrier = null;
  tower.poison = null;
  resetRebuildAssist(tower);
  tower.currentTarget = null;
  tower.fireAnim = 0;
  tower.healFx = 0;
  tower.healFxTargets = [];
  tower.destroying = true;
  state.waveTowerDeaths++;
  tower.destroyAnim = SURVIVAL_RULES.destructionSeconds;
  playSFX("towerDestroy");
  const color = tower.getBulletColor?.() ?? tower.color;
  spawnImpact(tower.x, tower.y, { color, count: 14, speed: 55, gravity: 32 });
  spawnRing(tower.x, tower.y, 24, 0.35, color);
  addScreenShake(1.2);
}

// Called once after all Tower updates, before Zombie attack events.
export function resolveHealerPulses(towers = state.towers) {
  const effects = flushHealerPulses(towers, {
    onEffect: ({ target, kind, amount }) => {
      const text = kind === "rebuild"
        ? `ฟื้น +${Math.round(amount * 1000) / 10}%`
        : `+${Math.floor(amount)}`;
      spawnDamage(target.x, target.y - 10, text, "heal");
    },
  });
  if (effects.length) playSFX("heal");
  const byHealer = new Map();
  for (const { healer, target } of effects) {
    if (!byHealer.has(healer)) byHealer.set(healer, []);
    byHealer.get(healer).push({ dx: target.x - healer.x, dy: target.y - healer.y });
  }
  for (const [healer, targets] of byHealer) {
    healer.healFxTargets = targets;
    healer.healFx = 0.4;
  }
  return effects;
}

// หมายเหตุ: ของเดิมมีฟังก์ชัน respawnTower(slot) ที่ไม่เคยถูกเรียกใช้จริงและจะพังทันทีถ้าเรียก
// (อ้างตัวแปร `type` ที่ไม่มีอยู่ในสโคป — ดู AUDIT.md) ตัดทิ้งเพราะเป็น dead code ที่พังอยู่แล้ว
// การรีสปอว์นป้อมจริงทำงานผ่าน Tower.update() (respawnProgress) อยู่แล้ว ไม่ได้ใช้ฟังก์ชันนี้เลย
