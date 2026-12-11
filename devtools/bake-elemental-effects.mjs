// Bake eight animation cels per row. The transparent art contains no enemy or status badge.
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { ELEMENTAL_ROWS, ELEMENTAL_FRAMES, ELEMENTAL_TILE } from "../scr/data/elementalArt.js";
import { drawWaterFlower } from "../scr/render/songkranWater.js";

function paintSheet({ rows, frames, tile, wet }) {
  const canvas = document.createElement("canvas");
  canvas.width = tile * frames; canvas.height = tile * rows.length;
  const g = canvas.getContext("2d");
  const tau = Math.PI * 2;
  const ice = "#b9f6ff", glint = "#eeffff", water = "#49dfe4", violet = "#c09bff", gold = "#ffd88b";
  const wave = t => Math.sin(t * tau);
  function oval(x, y, rx, ry, fill) {
    g.fillStyle = fill; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, tau); g.fill();
  }
  function arc(x, y, rx, ry, start, span, color, width) {
    g.strokeStyle = color; g.lineWidth = width; g.beginPath();
    g.ellipse(x, y, rx, ry, 0, start, start + span); g.stroke();
  }
  function polygon(points, fill, rim) {
    g.beginPath(); g.moveTo(...points[0]);
    for (const point of points.slice(1)) g.lineTo(...point);
    g.closePath(); g.fillStyle = fill; g.fill();
    if (rim) { g.strokeStyle = rim; g.lineWidth = 1.2; g.stroke(); }
  }
  function line(points, color, width = 2) {
    g.strokeStyle = color; g.lineWidth = width; g.beginPath(); g.moveTo(...points[0]);
    for (const point of points.slice(1)) g.lineTo(...point);
    g.stroke();
  }
  function haze(x, y, rx, ry, color) {
    g.save(); g.translate(x, y); g.scale(rx, ry);
    const gradient = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, color); gradient.addColorStop(1, color.slice(0, 7) + "00");
    oval(0, 0, 1, 1, gradient); g.restore();
  }
  function shard(x, y, size, rotation) {
    g.save(); g.translate(x, y); g.rotate(rotation);
    polygon([[0,-size], [size*.39,-size*.13], [size*.22,size*.61], [-size*.34,size*.32]], "#48afdc", ice);
    polygon([[0,-size],[size*.12,size*.32],[-size*.34,size*.32]], "#d6faff");
    g.restore();
  }
  function drop(x, y, size, rotation) {
    g.save(); g.translate(x, y); g.rotate(rotation); g.scale(size, size);
    g.fillStyle = water; g.strokeStyle = "#b9ffff"; g.lineWidth = .26; g.beginPath();
    g.moveTo(0,-1.3); g.bezierCurveTo(.24,-.60,1.18,.42,.44,.87);
    g.bezierCurveTo(-.66,1.45,-.94,.29,0,-1.3); g.fill(); g.stroke(); g.restore();
  }
  function flower(x, y, size, rotation, pink = true) {
    window.drawWaterFlower(g, x, y, size, rotation, pink);
  }
  function slow(t) {
    haze(64,78,59,25,"#5bdce944");
    arc(64,77,49,15,0,tau,"#267eaaa8",4);
    for (let i=0;i<3;i++) {
      const a = t*tau + i*tau/3;
      arc(64,76,50,16,a,1.40,ice,2.8);
      const x = 64+Math.cos(a)*46, y = 74+Math.sin(a)*14;
      const lift = 5 + 3*wave(t+i/3);
      g.strokeStyle = "#bdf4ffac"; g.lineWidth = 2.3; g.beginPath(); g.moveTo(x,y);
      g.bezierCurveTo(x-11,y-lift,x+6,y-lift-4,x-2,y-lift-10); g.stroke();
      if (wet) { drop(x+3,y-10,3.4,a); if (i===1) flower(x,y,5,a); }
    }
  }
  function freeze(t) {
    const shell=[[23,43],[40,19],[72,12],[100,26],[111,53],[105,94],[81,112],[49,110],[21,90],[16,59]];
    polygon(shell,"#87dfff24","#c4f7ff");
    for (const [indices, color] of [[[0,1,2],"#b5f3ff72"],[[2,3,4],"#7ce6ff5c"],[[4,5,6],"#3798d578"],[[6,7,8],"#55c3df64"],[[8,9,0],"#6ad6ff66"]]) {
      polygon(indices.map(i=>shell[i]),color);
    }
    line([[23,43],[39,48],[52,38],[65,40]],"#e6ffffac",1.6);
    line([[39,48],[43,63],[37,72]],"#86e3ffb8",1.3);
    line([[105,94],[89,88],[86,76],[74,69]],ice,1.6);
    shard(22,80,11,-.30); shard(98,91,14,.35);
    const gleam = (1+wave(t))*.5;
    arc(63,63,45,49,-2.42, .35+gleam*.43,glint,2.5);
    if (wet) { drop(28,46,6,-.40); flower(89,24,6,t*.3); flower(99,33,3.5,-.3,false); }
  }
  function thaw(t) {
    for (let i=0;i<12;i++) {
      const a = i*tau/12 + .18*Math.sin(i*4);
      const r = 17 + (35 + (i%3)*4)*t;
      const x=64+Math.cos(a)*r, y=64+Math.sin(a)*r-8*Math.sin(t*Math.PI);
      g.save(); g.globalAlpha=1-t*.87;
      if (wet && i%3===0) drop(x,y,5.8*(1-.45*t),a+1.5);
      else shard(x,y,(6+i%4)*(1-.57*t),a+t*1.6);
      g.restore();
    }
    if(wet) flower(73+28*t,48-13*t,4.5*(1-t),t*3);
  }
  function freezePulse(t) {
    const r=8+49*t, alpha=1-.65*t;
    g.save(); g.globalAlpha=alpha;
    arc(64,64,r,r,0,tau,"#359fc196",4.8);
    arc(64,64,r+1,r+1,0,tau,glint,1.4);
    for(let i=0;i<8;i++){
      const a=i*tau/8;
      arc(64,64,r*.83,r*.83,a+.04,.42,wet?water:ice,2.2);
      const x=64+Math.cos(a)*r,y=64+Math.sin(a)*r;
      if(wet && i%4===0) flower(x,y,3.9,a+t);
      else shard(x,y,3.5+t,a+Math.PI/2);
    }
    g.restore();
  }
  function clock(t) {
    haze(64,64,55,55,"#9b5cff47");
    arc(64,64,46,46,0,tau,"#7554b7c9",5);
    arc(64,64,47,47,0,tau,wet?water:violet,2);
    for (let i=0;i<12;i++){
      const a=i*tau/12;
      const at=r=>[64+Math.cos(a)*r,64+Math.sin(a)*r];
      line([at(40),at(i%3===0?32:36)],i%3===0?gold:"#e1ccff",i%3===0?3:1.8);
    }
    const a=-Math.PI/2-t*tau;
    line([[64,64],[64+Math.cos(a)*29,64+Math.sin(a)*29]],gold,3.8);
    line([[64,64],[64+Math.cos(a*.48-1)*18,64+Math.sin(a*.48-1)*18]],glint,3);
    oval(64,64,4,4,"#ffe9a5");
    arc(64,64,52,52,a,2.2,wet?water:violet,2.8);
    const x=64+52*Math.cos(a), y=64+52*Math.sin(a);
    if (wet) flower(x,y,5.4,a);
    else polygon([[x-3,y],[x,y-4],[x+3,y],[x,y+4]],gold);
  }
  function trail(t) {
    for(let i=0;i<5;i++){
      const y=43+i*9, x=16+7*Math.sin(i+t*tau), reach=72-i*4;
      const streak=g.createLinearGradient(x,y,x+reach,y);
      streak.addColorStop(0,"#a48aff00");streak.addColorStop(1,i%2? (wet?water:violet):"#e5c6ff");
      polygon([[x,y],[x+reach*.76,y-3],[x+reach,y-4],[x+reach*.89,y+1]],streak);
    }
    if(wet) { drop(93,55,5,1.35); flower(81,75,4.2,t*tau); }
  }
  function portal(t) {
    haze(64,64,50,59,"#9455f982");
    oval(64,65,26,41,"#28165176");
    arc(64,64,32,47,0,tau,"#8e51e2",5);
    for(let i=0;i<3;i++){
      const a=-t*tau+i*tau/3;
      arc(64,64,33,48,a,1.35,wet?water:"#edcfff",3.6);
      arc(64,64,23,36,a+.14,.95,violet,2.6);
      const x=64+37*Math.cos(a),y=64+49*Math.sin(a);
      if(wet && i===0) flower(x,y,5.5,a);
      else polygon([[x,y-3],[x+2.4,y],[x,y+3],[x-2.4,y]],gold);
    }
  }
  function flame(x, y, width, height, bend, shell, core) {
    g.save();g.translate(x,y);g.scale(width,height);
    g.beginPath();g.moveTo(-.95,0);g.bezierCurveTo(-1.38,-.36,-.38,-.62,bend,-1);
    g.bezierCurveTo(bend-.1,-.61,.58,-.59,.46,-.31);
    g.quadraticCurveTo(.86,-.42,.88,-.57);g.bezierCurveTo(1.38,-.23,1.03,.04,.32,.04);
    g.closePath();g.fillStyle=shell;g.fill();
    g.beginPath();g.moveTo(-.52,0);g.quadraticCurveTo(-.61,-.24,bend*.8,-.63);
    g.quadraticCurveTo(-.06,-.26,.46,-.31);g.quadraticCurveTo(.58,-.11,.30,0);g.closePath();
    g.fillStyle=core;g.fill();g.restore();
  }
  function wall(t) {
    const bed=g.createLinearGradient(0,43,0,116);
    bed.addColorStop(0,"#e6402000");bed.addColorStop(.67,"#dc402866");bed.addColorStop(1,"#ef642400");
    g.fillStyle=bed;g.fillRect(0,43,128,73);
    // Wicks repeat at x + 128, including their sway, heat and spray at the tile seam.
    for(let i=-1;i<=8;i++){
      const j=(i+8)%8, u=t+j*3/8, x=8+i*16, h=42+15*wave(u)+7*wave(t+j/8);
      flame(x,92+3*wave(u),12,h,.62*wave(u),"#e7542bdc","#ffb448");
      flame(x+2,93,6,h*.53,-.47*wave(u),"#ffd470","#fff4c7");
      const p=(t+j/8)%1; oval(x+4*wave(u),69-37*p,1.7,2.6,"#ffd580");
      if(wet && j%2===0){drop(x-2,83-11*wave(u),4.5,.7*wave(u));if(j%4===0)flower(x+6,92,4,u);}
    }
  }
  function burning(t) {
    for(const [x,y,u] of [[32,93,t],[92,87,t+.39],[75,106,t+.67]]) {
      const h=24+7*wave(u);
      haze(x,y-7,15,20,"#fa682864");
      flame(x,y,7,h,.68*wave(u),"#f57637","#ffe8a4");
      const p=u%1;oval(x+3*wave(u),y-20-14*p,1.8,2.6,"#ffda85");
    }
    if(wet){drop(26,74,4,.6);flower(89,93,4.8,t*.4);}
  }
  function ashes(t) {
    for(let i=0;i<10;i++){
      const x=39+(i*19)%54 + Math.sin(i+t*3)*9*t, y=94-(i%3)*9-(25+i*2)*t;
      g.save(); g.globalAlpha=(1-t*.94);
      if(i%3===0) haze(x,y,5+8*t,6+9*t,"#a89eaa89");
      else if(wet && i%3===1) drop(x,y,3.3*(1-.4*t),.4*i);
      else polygon([[x,y-3],[x+2,y],[x,y+3],[x-2,y]],t<.52?"#ffc67d":"#bca9a0");
      g.restore();
    }
  }
  const painters={slow,freeze,thaw,freezePulse,rewind:clock,rewindTrail:trail,timePortal:portal,fireWall:wall,burn:burning,burnEnd:ashes};
  const oneShot=new Set(["thaw","freezePulse","burnEnd"]);
  for(const [row,kind] of rows.entries()) for(let frame=0;frame<frames;frame++) {
    g.save();g.translate(frame*tile,row*tile);g.beginPath();g.rect(0,0,tile,tile);g.clip();
    g.lineCap="round";g.lineJoin="round";
    painters[kind](frame/(oneShot.has(kind)?frames-1:frames));g.restore();
  }
  return canvas.toDataURL("image/webp", .93).split(",")[1];
}

const output=new URL("../assets/art/elemental-effects/",import.meta.url);
await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try {
  const page=await browser.newPage();
  await page.addScriptTag({content:"const tau=Math.PI*2; window.drawWaterFlower="+drawWaterFlower.toString()});
  for(const skin of ["default","Songkran"]) {
    const data=await page.evaluate(paintSheet,{rows:ELEMENTAL_ROWS, frames:ELEMENTAL_FRAMES, tile:ELEMENTAL_TILE, wet:skin==="Songkran"});
    await writeFile(new URL(skin+".webp",output),Buffer.from(data,"base64"));
  }
} finally {await browser.close();}
