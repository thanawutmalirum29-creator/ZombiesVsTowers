// Synchronous fallback while the painted head decodes (or if offline).
export function drawSpecialFallback(ctx,tower,skin) {
  const color=tower.type==="glacial_core"?"#78e8ff":tower.type==="chrono_rift"?"#c39aff":"#ff9a49";
  ctx.save();
  ctx.fillStyle=skin==="Songkran"?"#20636a":"#283844";
  ctx.strokeStyle=color;ctx.lineWidth=2;
  ctx.beginPath();ctx.arc(0,0,19,0,Math.PI*2);ctx.fill();ctx.stroke();
  ctx.fillStyle=color;ctx.strokeStyle=color;
  if(tower.type==="glacial_core") {
    ctx.beginPath();ctx.moveTo(0,-20);ctx.lineTo(11,0);ctx.lineTo(0,20);ctx.lineTo(-11,0);ctx.closePath();ctx.fill();
    ctx.strokeStyle="#edffff";ctx.beginPath();ctx.moveTo(-17,0);ctx.lineTo(17,0);ctx.moveTo(0,-20);ctx.lineTo(0,20);ctx.stroke();
  } else if(tower.type==="chrono_rift") {
    ctx.beginPath();ctx.arc(0,0,12,0,Math.PI*2);ctx.stroke();
    ctx.beginPath();ctx.moveTo(0,-9);ctx.lineTo(0,0);ctx.lineTo(-7,5);ctx.stroke();
  } else {
    ctx.beginPath();ctx.moveTo(-12,12);ctx.quadraticCurveTo(-18,-1,-4,-15);ctx.lineTo(0,-5);ctx.lineTo(9,-21);ctx.quadraticCurveTo(22,2,12,12);ctx.closePath();ctx.fill();
  }
  ctx.restore();
}

