// scr/render/towerSkins/newRoster.js
// ROADMAP.md หัวข้อ 7 เฟซ 1 — ลายวาด 8 ป้อมใหม่ (sentinel, coil, flak, cryo, artillery, seismic,
// breacher, prism_cannon) ใช้เทคนิค/สไตล์เดียวกับ base.js ทั้งหมด (primitive shapes บน canvas,
// หมุน/สั่นตาม tower.fireAnim, ไม่มี state ของตัวเอง) ผู้เรียก (Tower.draw()) เป็นคน translate+rotate
// ไปตำแหน่ง/มุมของป้อมให้ก่อนแล้ว ฟังก์ชันด้านล่างวาดโดยถือว่า (0,0) คือกึ่งกลางป้อม แกน +x คือทิศยิง

export function drawSentinelTower(ctx, tower) {
  ctx.save();

  const t = Date.now() * 0.0025;
  const glow = 0.35 + Math.sin(t) * 0.15;

  // ===== แผ่นเกราะหกเหลี่ยมหนา (ตัวใหญ่/หนาสุดในรุ่นนี้ สื่อถึงบทบาทแนวหน้า) =====
  ctx.fillStyle = "#39414c";
  ctx.beginPath();
  ctx.moveTo(-13, -11);
  ctx.lineTo(6, -11);
  ctx.lineTo(14, 0);
  ctx.lineTo(6, 11);
  ctx.lineTo(-13, 11);
  ctx.lineTo(-13, -11);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "#1b1f24";
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // ===== ไฮไลต์โลหะมันวาวตามขอบบน (สื่อความหนา) =====
  ctx.strokeStyle = "rgba(200, 215, 230, 0.5)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-12, -10.3);
  ctx.lineTo(6, -10.3);
  ctx.lineTo(12.5, -1);
  ctx.stroke();

  // ===== รอยต่อแผ่นเหล็กแนวนอน 2-3 เส้น (สื่อความหนา/ประกอบจากหลายแผ่น) =====
  ctx.strokeStyle = "#222831";
  ctx.lineWidth = 1;
  for (const y of [-6, 0, 6]) {
    ctx.beginPath();
    ctx.moveTo(-12, y);
    ctx.lineTo(y === 0 ? 12 : 8, y);
    ctx.stroke();
  }

  // ===== สัญลักษณ์โล่ตรงกลาง — เรืองแสงจางๆ ตลอดเวลา (มั่นคงแม้ไม่ยิง) =====
  ctx.save();
  ctx.shadowColor = `rgba(169, 196, 222, ${glow})`;
  ctx.shadowBlur = 6;
  ctx.strokeStyle = "#a9c4de";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-4, -6);
  ctx.lineTo(2, -6);
  ctx.lineTo(2, 3);
  ctx.lineTo(-1, 7);
  ctx.lineTo(-4, 3);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();

  // ===== ป้อมปืนเล็กด้านหน้า (จงใจให้ดูเล็ก/ไม่ใช่จุดเด่น) =====
  const fire = tower.fireAnim > 0 ? tower.fireAnim / 0.08 : 0;
  ctx.fillStyle = "#242a30";
  ctx.fillRect(10, -2.5, 8, 5);

  if (fire > 0) {
    ctx.fillStyle = `rgba(180,210,255,${fire * 0.7})`;
    ctx.beginPath();
    ctx.arc(18, 0, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function drawCoilTower(ctx, tower) {
  ctx.save();

  const t = Date.now() * 0.006;
  const fire = tower.fireAnim > 0 ? tower.fireAnim / 0.08 : 0;

  // ===== ฐานกลม =====
  ctx.fillStyle = "#1e2b33";
  ctx.beginPath();
  ctx.arc(0, 0, 10, 0, Math.PI * 2);
  ctx.fill();

  // ===== คอยล์ลวดซ้อนกัน — glow บางๆ ตลอดเวลาแทนเส้นทึบ (แทนขดลวดเทสลาเล็กๆ ราคาประหยัด ต่างจาก lightning/storm ที่เป็นวงแหวนหมุนใหญ่) =====
  ctx.save();
  ctx.shadowColor = "rgba(127, 212, 255, 0.7)";
  ctx.shadowBlur = 4 + Math.sin(t * 2) * 2;
  ctx.strokeStyle = "#7fd4ff";
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 3; i++) {
    const ry = 5 - i * 1.1;
    ctx.beginPath();
    ctx.ellipse(0, -i * 3, 6 - i * 0.8, ry * 0.5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // ===== ปลายยอดกระพริบ =====
  ctx.fillStyle = "#c9f3ff";
  ctx.beginPath();
  ctx.arc(0, -9, 2, 0, Math.PI * 2);
  ctx.fill();

  // ===== ส่วนโค้งไฟฟ้าสั้นๆ พุ่งไปทิศที่ยิงตอนยิงจริง (เดิมสุ่มไม่มีทิศทาง) =====
  if (fire > 0) {
    ctx.strokeStyle = `rgba(255,255,255,${fire})`;
    ctx.lineWidth = 1.4;
    let px = 0, py = -9;
    ctx.beginPath();
    ctx.moveTo(px, py);
    for (let i = 1; i <= 3; i++) {
      px += 5 + Math.random() * 2;
      py += (Math.random() - 0.5) * 4;
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  } else if (Math.sin(t * 3) > 0.5) {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(2 + Math.random() * 2, -6 + Math.random() * 2);
    ctx.stroke();
  }

  ctx.restore();
}

export function drawFlakTower(ctx, tower) {
  ctx.save();

  const t = Date.now() * 0.001;
  const fire = tower.fireAnim > 0 ? tower.fireAnim / 0.08 : 0;
  const activeBarrel = Math.floor(t * 8) % 2; // สลับยิงทีละกระบอก สมกับอัตรายิงไว 0.24s/นัด

  // ===== ฐานเอียงเล็กน้อย (เล็งฟ้า) =====
  ctx.fillStyle = "#3a3020";
  ctx.fillRect(-11, -8, 20, 16);
  ctx.strokeStyle = "#1a1610";
  ctx.lineWidth = 2;
  ctx.strokeRect(-11, -8, 20, 16);

  // ===== สายป้อนกระสุนเล็กๆ ด้านหลังลำกล้อง (คล้าย rapid) =====
  ctx.strokeStyle = "#8a7442";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-10, -6);
  ctx.lineTo(-15, -9);
  ctx.moveTo(-10, 6);
  ctx.lineTo(-15, 9);
  ctx.stroke();

  // ===== ลำกล้องคู่ (twin-barrel ต่อต้านอากาศยาน) — สลับยิงทีละกระบอก =====
  for (const oy of [-4, 4]) {
    const isActive = (oy === -4 ? 0 : 1) === activeBarrel && fire > 0;
    ctx.save();
    ctx.translate(0, oy);
    ctx.rotate(-0.12 * Math.sign(oy || 1));
    ctx.fillStyle = isActive ? "#3a2f20" : "#221c14";
    ctx.fillRect(6, -1.6, 18, 3.2);

    if (isActive) {
      ctx.fillStyle = `rgba(255,220,140,${fire})`;
      ctx.beginPath();
      ctx.arc(24, 0, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ===== จานเรดาร์เล็กด้านบน — หมุนช้าๆ ตลอดเวลา (กำลังสแกนหาเป้าหมายฟ้า) =====
  ctx.save();
  ctx.translate(-4, -10);
  ctx.rotate(t * 1.5);
  ctx.strokeStyle = "#ffcc66";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(0, 0, 3, Math.PI, 0);
  ctx.stroke();
  ctx.fillStyle = "#ffcc66";
  ctx.beginPath();
  ctx.arc(3, 0, 0.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.restore();
}

export function drawCryoTower(ctx, tower) {
  ctx.save();

  const t = Date.now() * 0.0015;
  const fire = tower.fireAnim > 0 ? tower.fireAnim / 0.08 : 0;

  // ===== ฐานผลึกน้ำแข็งหกเหลี่ยม =====
  ctx.fillStyle = "rgba(150, 220, 255, 0.35)";
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 6;
    const px = Math.cos(a) * 11, py = Math.sin(a) * 11;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#bfeeff";
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // ===== หนามน้ำแข็งรอบตัว — มีเหลี่ยมมุม/ไฮไลต์ขาวสะท้อนแสง =====
  ctx.fillStyle = "#dff6ff";
  for (let i = 0; i < 5; i++) {
    const a = (Math.PI * 2 / 5) * i;
    const bx = Math.cos(a) * 6, by = Math.sin(a) * 6;
    const tx = Math.cos(a) * 13, ty = Math.sin(a) * 13;
    const mx = Math.cos(a) * 9.5, my = Math.sin(a) * 9.5; // จุดเหลี่ยมกลาง ให้หนามมีมุมหักแทนเรียบ
    const nsx = -Math.sin(a), nsy = Math.cos(a);

    ctx.beginPath();
    ctx.moveTo(bx - nsx * 2, by - nsy * 2);
    ctx.lineTo(mx - nsx * 1, my - nsy * 1);
    ctx.lineTo(tx, ty);
    ctx.lineTo(mx + nsx * 1, my + nsy * 1);
    ctx.lineTo(bx + nsx * 2, by + nsy * 2);
    ctx.closePath();
    ctx.fill();

    // ไฮไลต์ขาวบางๆ ตามสันหนามด้านหนึ่ง
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(mx - nsx * 1, my - nsy * 1);
    ctx.lineTo(tx, ty);
    ctx.stroke();
  }

  // ===== อนุภาคน้ำแข็งเล็กๆ ลอยวนรอบฐานตลอดเวลา (idle) =====
  for (let i = 0; i < 4; i++) {
    const a = t * 0.8 + (Math.PI / 2) * i;
    const r = 15 + Math.sin(t * 2 + i) * 2;
    ctx.fillStyle = "rgba(230, 250, 255, 0.75)";
    ctx.beginPath();
    ctx.arc(Math.cos(a) * r, Math.sin(a) * r, 1, 0, Math.PI * 2);
    ctx.fill();
  }

  // ===== ไอเย็นตอนโจมตี — หมอกจางลอยค้างสั้นๆ (สื่อ "สโลว์" ที่ค้างอยู่กับเป้าหมาย) =====
  if (fire > 0) {
    ctx.fillStyle = `rgba(220,250,255,${fire * 0.55})`;
    for (let i = 0; i < 3; i++) {
      const fx = 10 + i * 5;
      ctx.beginPath();
      ctx.arc(fx, (Math.random() - 0.5) * 4, 3 + fire * 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

export function drawArtilleryTower(ctx, tower) {
  ctx.save();

  const fire = tower.fireAnim > 0 ? tower.fireAnim / 0.08 : 0;
  const recoil = -6 * fire;

  // ===== ฐานปืนใหญ่ทรงคางหมู (กว้าง มั่นคง) =====
  ctx.fillStyle = "#454f38";
  ctx.beginPath();
  ctx.moveTo(-13, 10);
  ctx.lineTo(-8, -9);
  ctx.lineTo(8, -9);
  ctx.lineTo(13, 10);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#20260f";
  ctx.lineWidth = 2;
  ctx.stroke();

  // ===== ขาตั้ง bipod-style ด้านหน้า (สื่อ "ตั้งมั่น" สมกับยิงไกลสุดในกลุ่ม ground-only) =====
  ctx.strokeStyle = "#2a3020";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(4, -2);
  ctx.lineTo(14, 12);
  ctx.moveTo(4, 4);
  ctx.lineTo(16, 12);
  ctx.stroke();

  // ===== ลำกล้องยาวมาก พร้อมวงแหวนเสริมแรง (สื่อ "ลำกล้องหนัก") และสไลด์ถอยหลังตอนยิง =====
  ctx.save();
  ctx.translate(recoil, 0);
  ctx.fillStyle = "#1c1f16";
  ctx.fillRect(2, -3.4, 30, 6.8);

  ctx.strokeStyle = "#0f110b";
  ctx.lineWidth = 1.6;
  for (const rx of [10, 18, 26]) {
    ctx.beginPath();
    ctx.moveTo(rx, -3.6);
    ctx.lineTo(rx, 3.6);
    ctx.stroke();
  }

  ctx.fillStyle = "#0f110b";
  ctx.fillRect(30, -4.4, 6, 8.8);
  ctx.restore();

  // ===== กล่องกระสุนข้างลำตัว =====
  ctx.fillStyle = "#5a6a42";
  ctx.fillRect(-10, -4, 6, 8);

  if (fire > 0) {
    ctx.strokeStyle = `rgba(255,210,140,${fire})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(36, -4);
    ctx.lineTo(58, 0);
    ctx.lineTo(36, 4);
    ctx.stroke();
  }

  ctx.restore();
}

export function drawSeismicTower(ctx, tower) {
  ctx.save();

  const fire = tower.fireAnim > 0 ? tower.fireAnim / 0.08 : 0;
  const recoil = -5 * fire;
  const shake = fire * 2;
  ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);

  // ===== แถบไฟบอกสถานะชาร์จรอบฐาน — ไล่สีมืด→แดงสว่างตามสัดส่วน cooldown ที่เหลือ =====
  const chargeRatio = tower.cooldownMax > 0 ? 1 - Math.min(1, Math.max(0, tower.cooldown / tower.cooldownMax)) : 1;
  ctx.strokeStyle = `rgba(${Math.round(90 + chargeRatio * 165)}, ${Math.round(30 + chargeRatio * 30)}, 20, 0.9)`;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(0, 0, 17, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * chargeRatio);
  ctx.stroke();

  // ===== ฐานวงกลมใหญ่สุดในรุ่นนี้ (แท่นยิงหนัก) =====
  ctx.fillStyle = "#4a3423";
  ctx.beginPath();
  ctx.arc(0, 0, 15, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#241a10";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 15, 0, Math.PI * 2);
  ctx.stroke();

  // ===== ลำกล้องสั้นหนามาก เอียงเงยขึ้น (มอร์ตาร์ ไม่ใช่ปืนแนวราบแบบ artillery) =====
  ctx.save();
  ctx.rotate(-0.4);
  ctx.translate(recoil, 0);
  ctx.fillStyle = "#20160c";
  ctx.fillRect(0, -6.5, 17, 13);
  ctx.fillStyle = "#120c07";
  ctx.beginPath();
  ctx.arc(17, 0, 7, -Math.PI / 2, Math.PI / 2);
  ctx.fill();
  ctx.restore();

  // ===== แฟลชใหญ่/ดราม่าตอนยิง (คูลดาวน์ยาว ควรรู้สึกว่า "หนัก" ทุกนัด) =====
  if (fire > 0) {
    ctx.fillStyle = `rgba(255,170,90,${fire * 0.85})`;
    ctx.beginPath();
    ctx.arc(20, -7, 8 * fire, 0, Math.PI * 2);
    ctx.fill();

    // ===== วงคลื่นกระแทกขยายออกจากฐาน (สื่อ "แผ่นดินไหว" ตามชื่อ) =====
    ctx.strokeStyle = `rgba(255,140,70,${fire * 0.5})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 15 + (1 - fire) * 22, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
}

export function drawBreacherTower(ctx, tower) {
  ctx.save();

  const t = Date.now() * 0.001;
  const fire = tower.fireAnim > 0 ? tower.fireAnim / 0.08 : 0;
  const recoil = -5 * fire;

  // เป้าหมาย ≤20% HP = execute กำลังทำงาน → กระพริบแดงสว่าง (ภาษาภาพร่วมกับ executioner)
  const target = tower.currentTarget;
  const executeReady = !!(target && !target.dead && target.hp / target.maxHp <= 0.2);
  const executePulse = executeReady ? 0.5 + Math.sin(t * 14) * 0.5 : 0;

  // ===== ฐานเหลี่ยมแหลมก้าวร้าว =====
  ctx.fillStyle = "#3a1414";
  ctx.beginPath();
  ctx.moveTo(-12, 0);
  ctx.lineTo(-4, -10);
  ctx.lineTo(8, -6);
  ctx.lineTo(8, 6);
  ctx.lineTo(-4, 10);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#160707";
  ctx.lineWidth = 2;
  ctx.stroke();

  // ===== ลำกล้อง =====
  ctx.save();
  ctx.translate(recoil, 0);
  ctx.fillStyle = "#1a1010";
  ctx.fillRect(6, -2.6, 26, 5.2);
  ctx.fillStyle = "#d94040";
  ctx.fillRect(30, -2.6, 4, 5.2);
  ctx.restore();

  // ===== เรติเคิลล็อกเป้า — หมุนช้าๆ ตลอดเวลา (กำลังล็อกเป้า) กระพริบแดงสว่างเมื่อ execute พร้อม =====
  ctx.save();
  ctx.translate(2, 0);
  ctx.rotate(t * 1.4);
  ctx.strokeStyle = executeReady
    ? `rgb(255, ${Math.round(60 + executePulse * 150)}, ${Math.round(60 + executePulse * 150)})`
    : "#ff8080";
  ctx.lineWidth = 1.3;
  ctx.setLineDash([3, 2.5]);
  ctx.beginPath();
  ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(-4.5, 0); ctx.lineTo(-7.5, 0);
  ctx.moveTo(4.5, 0); ctx.lineTo(7.5, 0);
  ctx.stroke();
  ctx.restore();

  if (fire > 0) {
    ctx.strokeStyle = `rgba(255,120,110,${fire})`;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(34, -3);
    ctx.lineTo(41, 0);
    ctx.lineTo(34, 3);
    ctx.stroke();
  }

  ctx.restore();
}

export function drawPrismCannonTower(ctx, tower) {
  ctx.save();

  const t = Date.now() * 0.003;
  const fire = tower.fireAnim > 0 ? tower.fireAnim / 0.08 : 0;

  // ===== ฐานโลหะเข้มรองรับคริสตัล (ให้ดูเป็นตระกูลเดียวกับ diamond_cannon/pomegranate_storm) =====
  ctx.fillStyle = "#2a2a2a";
  ctx.beginPath();
  ctx.arc(0, 0, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#111";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 13, 0, Math.PI * 2);
  ctx.stroke();

  // ===== แกนคริสตัลเหลี่ยม (เพชรตัด) =====
  ctx.fillStyle = "#b98cf0";
  ctx.beginPath();
  ctx.moveTo(-6, -12);
  ctx.lineTo(9, -6);
  ctx.lineTo(9, 6);
  ctx.lineTo(-6, 12);
  ctx.lineTo(-12, 0);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "#5a2f9e";
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // ===== เส้นเหลี่ยมมุมภายใน (ผิวเพชรสะท้อนแสง) =====
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-12, 0); ctx.lineTo(9, -6);
  ctx.moveTo(-12, 0); ctx.lineTo(9, 6);
  ctx.moveTo(-6, -12); ctx.lineTo(-2, 0);
  ctx.lineTo(-6, 12);
  ctx.stroke();

  // ===== แสงพัลส์วนรอบ (เรืองแสงตลอดเวลา ไม่ใช่แค่ตอนยิง) =====
  ctx.strokeStyle = `rgba(201,166,255,${0.4 + Math.sin(t * 2) * 0.2})`;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(0, 0, 15, 0, Math.PI * 2);
  ctx.stroke();

  // ===== ลำแสงหักเหตอนยิง — แตกเป็นหลายสีเล็กน้อย (สื่อ "ปริซึม" ตามชื่อจริงๆ) =====
  if (fire > 0) {
    const beams = [
      { dy: -2.5, color: "255,120,140" },
      { dy: 0, color: "255,255,255" },
      { dy: 2.5, color: "150,180,255" },
    ];
    for (const b of beams) {
      const grad = ctx.createLinearGradient(9, b.dy, 26, b.dy);
      grad.addColorStop(0, `rgba(${b.color},${fire})`);
      grad.addColorStop(1, `rgba(${b.color},0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(9, b.dy - 1.4, 17, 2.8);
    }
  }

  ctx.restore();
}
