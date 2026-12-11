const tau = Math.PI * 2;

// Five rounded petals and a saffron centre, like the flowers in the scented water.
export function drawWaterFlower(ctx, x, y, size, angle, pink = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size, size);
  ctx.fillStyle = pink ? "#ff95b7" : "#fff1d8";
  ctx.strokeStyle = pink ? "#bc517d" : "#d69a71";
  ctx.lineWidth = .12;
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-.95, -.51, -.48, -1.36, .05, -.98);
    ctx.bezierCurveTo(.48, -.69, .24, -.24, 0, 0);
    ctx.rotate(tau / 5);
  }
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#ffc343";
  ctx.beginPath(); ctx.arc(0, 0, .30, 0, tau); ctx.fill();
  ctx.restore();
}

// Draw in world units. The trailing water, breaking lip and thrown spray travel together.
export function drawSplashWave(ctx, radius, width, rotation) {
  ctx.save();
  ctx.rotate(rotation);
  ctx.lineCap = "round";
  ctx.strokeStyle = "#087eacb0";
  ctx.lineWidth = width;
  ctx.beginPath(); ctx.arc(0, 0, radius - width * .45, 0, tau); ctx.stroke();
  ctx.strokeStyle = "#76e8ee";
  ctx.lineWidth = width * .24;
  ctx.beginPath(); ctx.arc(0, 0, radius, 0, tau); ctx.stroke();
  for (let i = 0; i < 8; i++) {
    ctx.save();
    ctx.translate(radius, 0);
    const lip = width * (i % 2 ? .65 : .85);
    const span = Math.min(radius * .31, width * 2.4);
    ctx.fillStyle = "#36cee2";
    ctx.beginPath();
    ctx.moveTo(-lip, -span);
    ctx.quadraticCurveTo(lip * .32, -span * .52, lip, -span * .14);
    ctx.quadraticCurveTo(lip * 1.32, span * .18, lip * .70, span * .34);
    ctx.quadraticCurveTo(lip * .83, 0, lip * .34, span * .04);
    ctx.quadraticCurveTo(-lip * .72, span * .32, -lip, span);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "#e7ffff";
    ctx.lineWidth = Math.max(1, width * .21);
    ctx.beginPath();
    ctx.moveTo(-lip * .48, -span * .74);
    ctx.quadraticCurveTo(lip * 1.55, -.18 * span, lip * .75, span * .25);
    ctx.stroke();
    ctx.fillStyle = "#bcfaff";
    ctx.beginPath();
    ctx.ellipse(lip * 1.75, -span * .20, lip * .46, lip * .23, -.45, 0, tau);
    ctx.fill();
    ctx.restore();
    ctx.rotate(tau / 8);
  }
  ctx.restore();
}
