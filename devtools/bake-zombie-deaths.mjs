// Bake one 48-cel sheet per model and costume. The drawn landing keys live in
// devtools/art. The first pose and all moving limbs come from the gameplay art.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { ZOMBIE_ART, SOURCE_TILE, POSE_TILE, POSE_COLUMNS, POSES } from "../scr/render/zombieMotion.js";
import { DEATH_TILE, DEATH_FRAMES_48 as DEATH_FRAMES, DEATH_COLUMNS_48 as DEATH_COLUMNS, DEATH_CLIPS_48 as DEATH_CLIPS } from "../scr/render/zombieDeaths.js";
import { drawSpriteMesh } from "./sprite-mesh.mjs";

const artDir = new URL("../assets/art/", import.meta.url);
const keyDir = new URL("./art/", import.meta.url);
const ground = (angles, knees, slide, weight, effect) => ({ angles, knees, slide, weight, effect });
const flight = (angles, wings, slide, weight, effect) => ({ angles, wings, slide, weight, effect });
const rigs = {
  // Recoil, loss of balance and final roll, in degrees. Slide is in native pixels.
  ground_melee:     ground([-13, 33, 79], 16,  7, .80, "dust"),
  swarm_fast:       ground([ 14, 58, 94], 10, 25, .58, "skid"),
  armored_ground:   ground([  9,-34,-81], 17,-10, 1.12,"metal"),
  ground_ranged:    ground([ 12,-48,-84], 12,-11, .76, "metal"),
  siege_ground:     ground([-18, 39, 80], 19, 10, 1.20,"metal"),
  ground_lightning: ground([ 15,-31,-78], 16, -5, .84, "arc"),
  boss_ground:      ground([-19, 27, 72], 25,  6, 1.55,"dust"),
  // Organic flyers hinge their two wings independently. Rotorcraft take their
  // actual moving blades from the flight atlas and spin them down during the fall.
  air_melee:        flight([-18, 39, 76], [35,61], 11, .72, "wing"),
  air_swarm:        flight([-32, 92, 87], [37,58], 23, .53, "skid"),
  air_ranged:       flight([ 13,-35, 31], null,   -9, 1.00,"rotor"),
  air_gunship:      flight([ -9, 34, 52], null,   15, 1.24,"engine"),
  air_lightning:    flight([-20, 42, 72], [36,61], 10, .80, "arc"),
  boss_air:         flight([-16, 23, 68], [32,64],  8, 1.48,"wing"),
};

function bake({ type, art, rig, contact, wet, native, tile, count, columns, motionTile, motionColumns, stride }) {
  const canvas = (w, h = w) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    return c.getContext("2d", { willReadFrequently: true });
  };
  const clamp = n => Math.max(0, Math.min(1, n));
  const smooth = n => { const t = clamp(n); return t*t*(3-2*t); };
  const mix = (a,b,t) => a + (b-a)*t;
  const tau = Math.PI * 2;
  const pad = (tile - native) / 2;
  const half = native / 2, row = art.row;
  const air = !rig.knees, machine = air && !rig.wings;
  const side = Math.sign(rig.angles[2]);
  const body = canvas(native), high = canvas(native * 3), deformed = canvas(tile);
  const cel = canvas(tile), atlas = canvas(columns * tile, Math.ceil(count / columns) * tile);
  const [neutral, motion, keys] = window.deathSources;
  body.drawImage(neutral, row%4*native, Math.floor(row/4)*native, native, native, 0,0,native,native);
  const alpha = body.getImageData(0,0,native,native).data;
  const outline = [];
  let sole = 0;
  for (let y = 0; y < native; y++) for (let x = 0; x < native; x++) {
    const at = (y*native+x)*4 + 3;
    if (alpha[at] < 48) continue;
    sole = Math.max(sole, y);
    if (!x || !y || x === native-1 || y === native-1 || alpha[at-4] < 48 || alpha[at+4] < 48 ||
        alpha[at-4*native] < 48 || alpha[at+4*native] < 48) outline.push([x,y]);
  }
  const floor = air ? half + native*art.halfHeight + 3 : sole;
  function texture() {
    high.clearRect(0,0,native*3,native*3);
    high.drawImage(body.canvas,0,0,native*3,native*3);
    return high.getImageData(0,0,native*3,native*3);
  }
  const original = texture();
  function rotorTexture(f) {
    const t = clamp(f / contact);
    const spin = Math.round((1 - (1-t)**2) * (rig.effect === "rotor" ? 25 : 31)) % stride;
    const index = row*stride+spin, inset = (motionTile-native)/2;
    body.clearRect(0,0,native,native);
    body.drawImage(motion, index%motionColumns*motionTile+inset, Math.floor(index/motionColumns)*motionTile+inset,
      native,native,0,0,native,native);
    return texture();
  }
  function pose(f) {
    const t = clamp(f/contact), h = Math.sin(t*Math.PI);
    const [recoil, stumble, landing] = rig.angles;
    // Continuous velocity through the stumble: do not hold the same
    // silhouette at each key. Recoil is a brief reversal, then gravity wins.
    const hermite = (a,b,va,vb,u) => {
      const u2=u*u,u3=u2*u;
      return (2*u3-3*u2+1)*a+(u3-2*u2+u)*va+(-2*u3+3*u2)*b+(u3-u2)*vb;
    };
    const quick = type === "swarm_fast" || type === "air_swarm";
    const turn = quick ? .12 : rig.weight > 1.1 ? .22 : .17;
    const pivot = quick ? .43 : rig.weight > 1.1 ? .63 : .53;
    const tangent = (landing-recoil)*.8;
    const degrees = t < turn ? hermite(0,recoil,recoil*.5,0,t/turn) : t < pivot ?
      hermite(recoil,stumble,0,tangent*(pivot-turn),(t-turn)/(pivot-turn)) :
      hermite(stumble,landing,tangent*(1-pivot),(landing-stumble)*.68,(t-pivot)/(1-pivot));
    const a = degrees*Math.PI/180, cos = Math.cos(a), sin = Math.sin(a);
    function project(x, y) {
      let px = x-half, py = y-half;
      if (air) {
        if (rig.wings) {
          const sign = x < half ? -1 : 1;
          const span = Math.max(0,(x-rig.wings[sign<0?0:1])*sign);
          const membrane = smooth((82-y)/30);
          const fold = smooth((t-(sign<0?.07:.26))/.67);
          px -= sign*span*membrane*fold*.53;
          py += span*membrane*(fold*.72 - h*(sign<0?.45:.71));
          py += smooth((y-51)/30)*(4*h-3*t);
        } else {
          py += (x-half)*h*(rig.effect === "rotor" ? -.10 : .16);
        }
      } else {
        const torso = smooth((85-y)/30), feet = smooth((y-65)/24);
        // Heavy units buckle before rolling; runners throw their weight
        // forward and their trailing boot/arm catches up during the skid.
        const collapse = rig.weight > 1.1 ? smooth(t/.55)*Math.cos(t*Math.PI*.42) : h;
        const droop = rig.knees * (.77*collapse + .22*t);
        py += torso*droop;
        px += side*torso*(5*h + 4*t);
        // Boots lag the collapsing hips, hands swing out, and the head tucks.
        px -= side*feet*(type === "swarm_fast" ? 19 : 6)*h;
        py -= feet * (type === "swarm_fast" ? 10 : 3) * Math.sin(t*tau) * h;
        const arm = smooth((Math.abs(x-half)-16)/17)*smooth((y-35)/20);
        px += Math.sign(x-half)*arm*h*(rig.weight<1?10:6);
        py -= arm*h*(type === "ground_lightning" ? 18 : 8);
        px += side*smooth((37-y)/23)*h*4;
      }
      return [half + px*cos - py*sin, half + (px*sin + py*cos)*(1-.27*smooth(t))];
    }
    let minX=Infinity,maxX=-Infinity,bottom=-Infinity;
    for (const [x,y] of outline) {
      const [px,py]=project(x,y);
      minX=Math.min(minX,px);maxX=Math.max(maxX,px);bottom=Math.max(bottom,py);
    }
    const slide = rig.slide*(type === "swarm_fast" || type === "air_swarm" ? .75 : .87);
    const dx = (half-(minX+maxX)/2)*smooth(t) + slide*smooth(t) - side*h*3;
    const dy = air ? mix(-3*native/art.size - 9*h, floor-bottom, t**1.55) : sole-bottom;
    return (x,y) => { const p=project(x,y); return [p[0]+dx,p[1]+dy]; };
  }
  function shadow(x,y,w,h,opacity) {
    cel.save();cel.globalAlpha=opacity;cel.fillStyle="#17201b";
    cel.beginPath();cel.ellipse(x,y,w,h,0,0,tau);cel.fill();cel.restore();
  }
  function bolt(points,opacity) {
    cel.save();cel.globalAlpha=opacity;cel.beginPath();cel.moveTo(...points[0]);
    for(const p of points.slice(1))cel.lineTo(...p);
    cel.strokeStyle=wet?"#3edce1":"#a260dc";cel.lineWidth=2.5;cel.stroke();
    cel.strokeStyle=wet?"#dcffff":"#f6e4ff";cel.lineWidth=.9;cel.stroke();cel.restore();
  }
  function impact(x,y,f) {
    // A longer contact phase gives the fragments / droplets time to
    // travel and fall instead of copying a mostly motionless tail.
    const age=(f-contact)*.52;
    if(age<0)return;
    const strength=rig.weight;
    const debris=machine||rig.effect==="metal";
    const amount=debris?14:rig.weight>1.2?14:rig.effect==="skid"?12:8;
    for(let i=0;i<amount;i++){
      const life=6+i%5, t=age/life;
      if(t>=1)continue;
      const dir=rig.effect==="skid" ? (i%4===0?side:-side) : i%2?1:-1;
      const travel=(8+(i*7+row)%16)*Math.min(1.28,strength);
      const px=x+dir*(10+(i*3)%12+travel*t), py=y-1-4*t*(1-t)*(6+(i*5)%16)*strength;
      cel.save();cel.globalAlpha=(1-t)*.86;cel.translate(px,py);cel.rotate(dir*(.4+2.3*t));
      if(wet){
        cel.fillStyle=i%5===0?"#ef88a7":"#55bcc7";
        cel.beginPath();cel.ellipse(0,0,1.65,3.2,0,0,tau);cel.fill();
        cel.fillStyle="#bcf4eb";cel.fillRect(-.8,-1.7,1.3,1);
      }else if(rig.effect==="wing" && i%3===0){
        cel.fillStyle="#a78b66";cel.beginPath();cel.ellipse(0,0,2.6,.85,0,0,tau);cel.fill();
      }else if(debris){
        cel.fillStyle=i%3?"#9e8866":"#eab15f";cel.fillRect(-2,-1,3,2);cel.fillStyle="#d8bd8c";cel.fillRect(-2,-1,2,.8);
      }else{
        cel.scale(1.1+t, .8+t*.3);cel.fillStyle="#a28f69";
        cel.beginPath();cel.moveTo(-3,1);cel.lineTo(-3,-1);cel.lineTo(-1,-3);cel.lineTo(2,-2);cel.lineTo(3,0);cel.lineTo(1,2);cel.fill();
      }
      cel.restore();
    }
    if(rig.effect==="arc" && age<6)bolt([[x-12,y-6],[x-5,y-10+age],[x-2,y-5],[x+3,y-11],[x+8,y-8]],(6-age)/7);
    if(rig.effect==="engine" && age<9){
      cel.save();cel.globalAlpha=(1-age/9)*.35;cel.fillStyle=wet?"#73d4d9":"#79736b";
      for(let i=0;i<3;i++){cel.beginPath();cel.arc(x+(i-1)*12+side*age*.8,y-8-age*(2+i*.4),2+age*.36,0,tau);cel.fill();}
      cel.restore();
    }
  }
  for(let f=0;f<count;f++){
    const t=clamp(f/contact), age=f-contact;
    // Blend silhouettes over the final four pre-impact cels, rather than
    // snapping from an upright mesh to a flat painted corpse in one frame.
    const blend=smooth((f-(contact-5))/5);
    const after=Math.max(0,age)*.52;
    const skid=rig.effect==="skid";
    const slide=rig.slide*(.87*smooth(t)+.13*smooth(after/(skid?7:4)));
    const cx=half+slide;
    cel.clearRect(0,0,tile,tile);cel.save();cel.translate(pad,pad);
    shadow(cx,floor+1,mix(air?11:19,33* Math.min(1.18,.85+rig.weight*.15),smooth(t)),mix(3.5,5.3,t),mix(air?.28:.43,.53,t));
    if(blend<1){
      const transform=pose(f);
      cel.save();cel.globalAlpha=1-blend;
      window.drawSpriteMesh(deformed, machine?rotorTexture(f):original, transform, native, tile);
      cel.drawImage(deformed.canvas,-pad,-pad);
      if(rig.effect==="arc" && f>0 && f<contact-3 && f%4!==0){
        const a=transform(23,20),b=transform(65,21),mid=(a[0]+b[0])/2;
        bolt([a,[mid-8,(a[1]+b[1])/2-5],[mid,(a[1]+b[1])/2+2],[mid+5,(a[1]+b[1])/2-4],b],(1-t)*.83);
      }
      cel.restore();
    }
    if(blend>0){
      // Change silhouette on contact like a drawn impact cel. The preceding
      // key is still in the air; squash and the small rebound follow it.
      const bounce=Math.sin(after*(rig.weight>1.1?.94:1.28))*Math.exp(-after*.36);
      const compression = age < 0 ? 0 : Math.exp(-after*.80);
      const lift = age < 0 ? (air ? 12 : 5)*(1-blend) : Math.max(0,bounce)*3.6/Math.sqrt(rig.weight);
      cel.save();cel.globalAlpha=blend;cel.translate(cx,floor-lift);
      cel.rotate(side*(age < 0 ? -.18*(1-blend) : bounce*.06));
      cel.scale(age < 0 ? mix(.93,1,blend) : 1+.07*compression+.025*bounce,
        age < 0 ? mix(1.10,1,blend) : 1-.16*compression-.07*bounce);
      // The loose wing tips, boots and barrel settle a beat after the torso.
      for(let x=0;x<112;x+=2){
        const edge=(x-56)/56;
        const ripple=Math.sin(after*.98+edge*2.4)*Math.exp(-after*.31)*edge*edge*(air?3.8:2.8)*Math.sqrt(rig.weight);
        cel.drawImage(keys, row%4*112+x,Math.floor(row/4)*80,2,80,x-56,-72+ripple,2,80);
      }
      cel.restore();
    }
    impact(cx,floor,f);cel.restore();
    atlas.drawImage(cel.canvas,f%columns*tile,Math.floor(f/columns)*tile);
  }
  // Validate the actual new cels before encoding. No blank cells and
  // no repeated-frame padding during the entire falling phase.
  const signatures=new Set(), falling=new Set();
  for(let f=0;f<count;f++){
    const data=atlas.getImageData(f%columns*tile,Math.floor(f/columns)*tile,tile,tile).data;
    let hash=2166136261, visible=0;
    for(let i=0;i<data.length;i+=4){
      if(data[i+3]) visible++;
      hash=Math.imul(hash^data[i],16777619);
      hash=Math.imul(hash^data[i+1],16777619);
      hash=Math.imul(hash^data[i+2],16777619);
      hash=Math.imul(hash^data[i+3],16777619);
    }
    if(visible<100)throw Error(type+" blank cel "+f);
    signatures.add(hash>>>0);
    if(f<=contact)falling.add(hash>>>0);
  }
  if(falling.size!==contact+1 || signatures.size<44)throw Error(type+" repeated cels "+signatures.size);
  return atlas.canvas.toDataURL("image/webp", .92).split(",")[1];
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: "window.drawSpriteMesh = " + drawSpriteMesh.toString() });
  for (const [skin, prefix] of [["default","outpost"],["Songkran","songkran"]]) {
    const paths = [new URL(prefix+"-zombies.webp",artDir),new URL(prefix+"-zombie-motion.webp",artDir),
      new URL("zombie-fallen-"+skin+".webp",keyDir)];
    const sources = await Promise.all(paths.map(async path => "data:image/webp;base64,"+(await readFile(path)).toString("base64")));
    await page.evaluate(async sources=>{
      window.deathSources=await Promise.all(sources.map(async link=>{const img=new Image();img.src=link;await img.decode();return img;}));
    },sources);
    const dest=new URL("zombie-deaths-48f/"+skin+"/",artDir);await mkdir(dest,{recursive:true});
    for(const type of Object.keys(DEATH_CLIPS)){
      const model = ZOMBIE_ART[type];
      const data=await page.evaluate(bake,{ type, art:model, rig:rigs[type], contact:DEATH_CLIPS[type].contact, wet:skin==="Songkran",
        native:SOURCE_TILE,tile:DEATH_TILE,count:DEATH_FRAMES,columns:DEATH_COLUMNS,motionTile:POSE_TILE,motionColumns:POSE_COLUMNS,stride:POSES });
      await writeFile(new URL(type+".webp",dest),Buffer.from(data,"base64"));
    }
    console.log("Baked",skin);
  }
  await writeFile(new URL("../scr/render/zombieDeathAssets.js", import.meta.url),
    "// Generated only after all falling-death atlases have baked successfully.\nexport const HAS_DEATH_48 = true;\n");
} finally { await browser.close(); }
