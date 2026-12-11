// src/data/waveConfig.js
// รื้อใหม่ทั้งหมดสำหรับบาลานซ์แบบ hardcore (ดู GAME_DESIGN.md สำหรับเหตุผลเบื้องหลังตัวเลข)
//
// เดิม: ตาราง REWARD_TABLE คงที่ + สูตร dmg/hp เชิงเส้นง่ายๆ ทำให้ทุกอย่างดูแบนราบ ไม่มีจังหวะกดดัน
// ใหม่: ทุกอย่างเป็นสูตรทวีคูณ (compound growth) ปรับจูนทีหลังง่ายแค่ขยับตัวเลขเดียว ไม่ต้องแก้ตาราง
//
// ฟิลด์ต่อประเภทศัตรู:
//   baseHp/hpGrowth      HP(wave) = baseHp * hpGrowth^wave
//   baseDmg/dmgGrowth    DMG(wave) = baseDmg * dmgGrowth^wave
//   baseSpeed/speedMax   ความเร็วไต่ขึ้นทีละน้อยจนถึงเพดาน (ดู waveScaling.calcSpeed)
//   armorBase/armorPer10 เกราะเริ่มต้น + เพิ่มทุก 10 เวฟ (ดูกลไก armor ใน Bullet.js)
//   unlockWave           เวฟที่เริ่มเจอศัตรูประเภทนี้
//   countBase/countEvery/countMax  จำนวนตัวต่อเวฟ ไต่ขึ้นทีละตัวทุกกี่เวฟ จนถึงเพดาน
export const ENEMY_BASE = {
  ground_melee: {
    name: "ซอมบี้เดินเท้า", type: "ground", attackMode: "melee",
    unlockWave: 1, baseHp: 40, hpGrowth: 1.028, baseDmg: 6, dmgGrowth: 1.014,
    baseSpeed: 70, speedMax: 220, armorBase: 0, armorPer10: 0,
    countBase: 3, countEvery: 10, countMax: 14,
  },
  swarm_fast: {
    name: "ฝูงวิ่งเร็ว", type: "ground", attackMode: "melee",
    unlockWave: 10, baseHp: 16, hpGrowth: 1.022, baseDmg: 4, dmgGrowth: 1.010,
    baseSpeed: 145, speedMax: 340, armorBase: 0, armorPer10: 0,
    countBase: 4, countEvery: 8, countMax: 16,
  },
  air_melee: {
    name: "ซอมบี้บิน", type: "air", attackMode: "melee",
    unlockWave: 12, baseHp: 55, hpGrowth: 1.030, baseDmg: 9, dmgGrowth: 1.014,
    baseSpeed: 85, speedMax: 235, armorBase: 0, armorPer10: 0,
    countBase: 1, countEvery: 15, countMax: 8,
  },
  armored_ground: {
    name: "ซอมบี้หุ้มเกราะ", type: "ground", attackMode: "melee",
    unlockWave: 18, baseHp: 220, hpGrowth: 1.026, baseDmg: 14, dmgGrowth: 1.012,
    baseSpeed: 45, speedMax: 140, armorBase: 8, armorPer10: 1,
    countBase: 1, countEvery: 12, countMax: 5,
  },
  // ROADMAP.md หัวข้อ 7 เฟซ 2 — 4 ซอมบี้ใหม่ (รายละเอียด/ผลทดสอบเต็มดู GAME_DESIGN.md หัวข้อ v4)
  // ทุกตัวใช้ moveType(ground/air)+attackMode(melee/ranged/lightning) ที่มีสไปรต์วาดอยู่แล้ว
  // (ดูข้อมูล type และ attackMode ในตารางนี้) ต่างกันแค่ตัวเลข/กลไกเสริม ตามแพทเทิร์นเดิม
  // ของ swarm_fast/armored_ground ที่ก็ใช้สไปรต์ ground_melee ร่วมกันมาก่อนแล้ว
  //   brute_ground   ฟื้นเลือด 2%maxHP/วิ (this.regen ใน Zombie.js) เกราะแทบไม่มี — ตรงข้ามกับ armored_ground
  //                  ที่เกราะหนาแต่ไม่ฟื้น งานคือลงโทษป้อมดาเมจ/นัดต่ำที่ต้องยิงถี่ๆ (ฟื้นตามทัน) ป้อมดาเมจ/นัด
  //                  สูงอย่าง seismic/crusher/soldier เจาะเข้าเนื้อได้เร็วกว่าฟื้น
  brute_ground: {
    name: "ยักษ์ฟื้นพลัง", type: "ground", attackMode: "melee",
    unlockWave: 25, baseHp: 260, hpGrowth: 1.027, baseDmg: 12, dmgGrowth: 1.013,
    baseSpeed: 40, speedMax: 130, armorBase: 2, armorPer10: 0,
    countBase: 1, countEvery: 14, countMax: 5, regenPercent: 0.02,
  },
  ground_ranged: {
    name: "พลยิงภาคพื้น", type: "ground", attackMode: "ranged",
    unlockWave: 30, baseHp: 70, hpGrowth: 1.032, baseDmg: 7, dmgGrowth: 1.015,
    baseSpeed: 60, speedMax: 190, armorBase: 1, armorPer10: 1,
    countBase: 2, countEvery: 20, countMax: 8,
  },
  air_ranged: {
    name: "พลยิงเวหา", type: "air", attackMode: "ranged",
    unlockWave: 45, baseHp: 60, hpGrowth: 1.032, baseDmg: 10, dmgGrowth: 1.015,
    baseSpeed: 90, speedMax: 235, armorBase: 1, armorPer10: 1,
    countBase: 1, countEvery: 25, countMax: 6,
  },
  //   air_swarm      swarm_fast เวอร์ชันบิน — บินเร็ว เลือดบาง ไม่มีเกราะ ผลทดสอบจริง (devtools/
  //                  topic7_validation.js): ป้อม target:air/both ที่ระยะ+เลือดพอตัวรับมือได้ใกล้เคียงกันหมด
  //                  (flak/sharpshooter1/vanguard) ตัวที่แย่ชัดเจนคือ rapid เพราะ HP ต่ำ(104) โดนฝูงบิน
  //                  ประชิดตีตายซ้ำๆ ทั้งที่ดาเมจ/นัดไม่ได้แย่ — บทเรียน: กับฝูง melee ความอึดของป้อมสำคัญกว่า
  //                  ที่คิดไว้ตอนแรก ไม่ใช่แค่ยิงไวอย่างเดียว
  air_swarm: {
    name: "ฝูงบินเร็ว", type: "air", attackMode: "melee",
    unlockWave: 50, baseHp: 18, hpGrowth: 1.023, baseDmg: 5, dmgGrowth: 1.011,
    baseSpeed: 150, speedMax: 350, armorBase: 0, armorPer10: 0,
    countBase: 3, countEvery: 9, countMax: 14,
  },
  //   siege_ground   ground_ranged ที่มีเกราะหนา (6+1/10 เวฟ) หยุดยิงไกลจากป้อม 160 หน่วยเท่าเดิม — ป้อมเจาะเกราะ
  //                  ระยะสั้นอย่าง soldier(aimRange~131)/crusher(~150) ไล่ไม่ทัน ต้องใช้ artillery (aimRange
  //                  250, ดาเมจ/นัดสูง) หรือป้อม target:both ระยะไกล/ดาเมจสูงอย่าง diamond_cannon/prism_cannon
  siege_ground: {
    name: "หน่วยล้อมฐาน", type: "ground", attackMode: "ranged",
    unlockWave: 65, baseHp: 150, hpGrowth: 1.033, baseDmg: 10, dmgGrowth: 1.016,
    baseSpeed: 50, speedMax: 165, armorBase: 6, armorPer10: 1,
    countBase: 1, countEvery: 18, countMax: 4,
  },
  ground_lightning: {
    name: "สายฟ้าภาคพื้น", type: "ground", attackMode: "lightning",
    unlockWave: 70, baseHp: 90, hpGrowth: 1.035, baseDmg: 12, dmgGrowth: 1.017,
    baseSpeed: 65, speedMax: 210, armorBase: 2, armorPer10: 1,
    countBase: 1, countEvery: 30, countMax: 4,
  },
  air_lightning: {
    name: "สายฟ้าเวหา", type: "air", attackMode: "lightning",
    unlockWave: 90, baseHp: 85, hpGrowth: 1.035, baseDmg: 14, dmgGrowth: 1.017,
    baseSpeed: 88, speedMax: 225, armorBase: 2, armorPer10: 1,
    countBase: 1, countEvery: 30, countMax: 4,
  },
  //   air_gunship    air_ranged ที่มีเกราะหนา (7+1/10 เวฟ) — คู่กับ siege_ground แต่ย้ายไปฝั่งฟ้า ลงโทษป้อม
  //                  อากาศดาเมจ/นัดต่ำ (flak) เพราะเกราะหักดาเมจแบบคงที่ ยิ่งนัดเล็กยิ่งเจ็บสัดส่วนสูง ในขณะที่
  //                  sharpshooter1/2/executioner (ดาเมจ/นัดสูงอยู่แล้ว) หรือ prism_cannon (เจาะเกราะเต็ม) รับมือได้ดีกว่ามาก
  air_gunship: {
    name: "เรือปืนบิน", type: "air", attackMode: "ranged",
    unlockWave: 95, baseHp: 130, hpGrowth: 1.034, baseDmg: 11, dmgGrowth: 1.016,
    baseSpeed: 55, speedMax: 170, armorBase: 7, armorPer10: 1,
    countBase: 1, countEvery: 20, countMax: 4,
  },
  // v2 หมายเหตุ: hpGrowth/dmgGrowth ของบอสเดิม (1.042/1.020) สูงกว่าศัตรูปกติทุกตัวเยอะเกินไป
  // (ศัตรูปกติสูงสุดอยู่แค่ 1.035/1.017) พอ compound ยาวๆ เป็นร้อยเวฟ บอสเลยแซงหน้าศัตรูปกติแบบไม่หยุด:
  // สัดส่วน HP ของบอสเทียบกับ HP รวมทั้งเวฟ ไต่จาก ~60% ช่วงกลางเกมไปเป็น ~90%+ ตอนเวฟ 280-300
  // และ "อัตราส่วนความยากเวฟบอส เทียบกับเวฟปกติก่อนหน้า" ก็ไต่ไม่หยุดตาม (2.9 เท่าที่เวฟ 60 -> 9.7 เท่าที่เวฟ 300)
  // กลายเป็นว่าเวฟบอสยิ่งเล่นยิ่งเป็นกำแพงที่ทำนายไม่ได้ ไม่ใช่ความยากที่ไต่ขึ้นสม่ำเสมอแบบตั้งใจ
  // แก้โดยลดอัตราทบต้นของบอสให้ใกล้เคียงศัตรูปกติที่โหดสุดแทน (แต่ยังสูงกว่านิดหน่อยเพื่อให้ยังรู้สึกว่าบอสพิเศษ)
  // ผลคือสัดส่วน HP บอส/เวฟรวม จะนิ่งอยู่ ~35-45% และอัตราส่วนความยาก นิ่งอยู่ ~1.6-2 เท่าตลอดเกม แทนที่จะพุ่งไม่หยุด
  boss_ground: {
    name: "บอสภาคพื้น", type: "ground", attackMode: "melee",
    firstEncounter: { hp: 1000, armor: 4, damage: 22 },
    unlockWave: 10, baseHp: 1500, hpGrowth: 1.034, baseDmg: 32, dmgGrowth: 1.018,
    baseSpeed: 55, speedMax: 200, armorBase: 6, armorPer10: 1,
    countBase: 1, countEvery: 999, countMax: 1,
  },
  boss_air: {
    name: "บอสเวหา", type: "air", attackMode: "melee",
    unlockWave: 30, baseHp: 1100, hpGrowth: 1.034, baseDmg: 40, dmgGrowth: 1.018,
    baseSpeed: 65, speedMax: 210, armorBase: 3, armorPer10: 1,
    countBase: 1, countEvery: 999, countMax: 1,
  },
};

export const REWARD_CONFIG = {
  expRatio: 0.35,
  milestoneDiamonds: 4,
  bossDiamonds: 20,
  trainingGold: { 10: 300, 20: 600, 30: 900 },
};


// Substitute a single walker so the early lessons keep the same kill budget.
export const ARMOR_SCOUT_WAVE = 8;
export const SCOUT_WAVES = {
  5: { key: "swarm_fast" },
  [ARMOR_SCOUT_WAVE]: { key: "armored_ground", stats: { hp: 68, armor: 2, damage: 7 } },
};

// Calibrated against ten-slot teams at the first Prestige. Hold the peak adjustment as raw stats keep growing.
export const CORE_WAVE_CURVE = {
  start: 40, peak: 100,
  enemy: { hp: 0.55, damage: 0.75 },
  boss: { hp: 0.36, damage: 0.60 },
};

// S2 survival pacing. These are wave-based curves, never elapsed-time enrage.
export const SURVIVAL_WAVE_CURVE = {
  hpGrowthStart: 100, hpGrowthCap: 1.02,
  damageStart: 60, damageEnd: 100, damageMultiplier: 0.70,
  countStart: 100, countEnd: 140, ordinaryCount: 0.85, bossEscortCount: 0.75,
};

// Once per account, including across retries and Prestige. Copies enter inventory at level 1.
export const HEALER_SUPPLY_MILESTONES = [15, 35];


// Early campaign encounters are calibrated against owned starter towers. Arena bosses use their own curve.
export const TUTORIAL_BOSSES = {
  10: { hp: 900, damage: 20, armor: 3 },
  20: { hp: 1450, damage: 23, armor: 4 },
};

export const CAMPAIGN_BOSS = {
  statsFromWave: 30, formationFromWave: 100, spawnAt: 10, hp: 0.65, damage: 0.85, minionCount: 0.7,
};

// Practice the most recent boss, or the last cleared wave before the first boss.
export function practiceWave(currentWave) {
  const cleared = currentWave - 1;
  return cleared < 10 ? Math.max(0, cleared) : Math.floor(cleared / 10) * 10;
}
