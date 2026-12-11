import { test } from "node:test";
import assert from "node:assert/strict";
import { specialStats } from "../scr/data/specialTowers.js";
import { newStatus, freezeZombie, advanceStatus, movementFactor, rewindZombie, canRewind, applyBurn } from "../scr/systems/statusEffects.js";
import { stripInterval, pickRandomTargets, advanceFireWalls, castSpecialTower } from "../scr/systems/specialTowers.js";
function enemy(extra={}) {return {x:50,y:400,spawnX:80,spawnY:-20,hp:1000,maxHp:1500,vx:10,vy:20,cryoFactor:1,attackTimer:2,status:newStatus(),rewardOrdinal:8,groupIndex:2,encounterId:"same",...extra};}
test("freeze pauses AI, thaws into slow, shared immunity; bosses resist",()=>{
 const z=enemy(),a=specialStats("glacial_core",5);
 assert.equal(freezeZombie(z,a),true);assert.equal(movementFactor(z),0);
 assert.equal(advanceStatus(z,1),0);assert.equal(freezeZombie(z,a),false);
 assert.ok(Math.abs(advanceStatus(z,1.5)-.5)<1e-9);assert.ok(Math.abs(movementFactor(z)-.4)<1e-9);
 advanceStatus(z,1);assert.equal(movementFactor(z),1);assert.equal(freezeZombie(z,a),false);
 advanceStatus(z,1.5);assert.equal(freezeZombie(z,a),true);
 const boss=enemy({isBoss:true});freezeZombie(boss,a);assert.equal(boss.status.frozen,1);
});
test("rewind preserves HP, identity, phase and active effects; boss only once",()=>{
 const a=specialStats("chrono_rift",5),z=enemy({isBoss:true,bossPhase:3,attackDamage:22,attackAnimation:{elapsed:1}});
 applyBurn(z,12,3);const burn=z.status.burn;
 assert.equal(rewindZombie(z,a),true);
 assert.deepEqual([z.x,z.y,z.hp,z.rewardOrdinal,z.groupIndex,z.encounterId,z.bossPhase,z.attackDamage,z.attackTimer],[80,-20,1000,8,2,"same",3,22,2]);
 assert.equal(z.status.burn,burn);assert.equal(z.attackAnimation,null);
 z.y=400;advanceStatus(z,18);assert.equal(canRewind(z,a),false);
 const normal=enemy();rewindZombie(normal,a);normal.y=400;assert.equal(canRewind(normal,a),false);advanceStatus(normal,18);assert.equal(canRewind(normal,a),true);
 assert.equal(canRewind(enemy({y:10}),a),false);
});
test("fire applies damage for a fast crossing; overlapping walls do not stack",()=>{
 assert.deepEqual(stripInterval(300,500,400,20),[.4,.6]);assert.equal(stripInterval(10,20,400,20),null);
 const z=enemy({y:500}),wall={y:400,half:20,dps:30,burnDps:12,burnDuration:3,remaining:5,color:"#f80"};
 const field={zombies:[z],fireWalls:[wall,{...wall,dps:50,burnDps:20}]};
 advanceFireWalls(1,new Map([[z,300]]),field,()=>{});
 assert.ok(Math.abs(z.hp-990)<1e-9);assert.equal(z.status.burn.dps,20);
 applyBurn(z,10,10);assert.equal(z.status.burn.remaining,3);
 freezeZombie(z,specialStats("glacial_core",1));advanceStatus(z,1);assert.ok(Math.abs(z.hp-970)<1e-9);
 advanceStatus(z,2);assert.equal(z.status.burn,null);assert.ok(Math.abs(z.hp-930)<1e-9);
});
test("random picks are unique and bounded, ability endpoints agree",()=>{
 const a=[1,2,3,4];assert.deepEqual(pickRandomTargets(a,3,()=>0),[1,2,3]);assert.deepEqual(a,[1,2,3,4]);
 assert.equal(specialStats("inferno_wall",15).damage,50);
 assert.equal(specialStats("inferno_wall",15).cooldown,7);
 assert.equal(specialStats("chrono_rift",5).count,3);
});


test("fire waits until a target approaches the middle rather than wasting casts at spawn",()=>{
 const z=enemy({y:0,speed:70}),field={zombies:[z],fireWalls:[]};
 const tower={type:"inferno_wall",level:1,damage:30,color:"#f80",x:0,y:640};
 assert.equal(castSpecialTower(tower,field),false);assert.equal(field.fireWalls.length,0);
 z.y=350;assert.equal(castSpecialTower(tower,field),true);assert.equal(field.fireWalls.length,1);
});

test("ending statuses keep their caster skin and consume the unused part of a simulation step", () => {
  const z = enemy();
  const ice = specialStats("glacial_core", 1);
  freezeZombie(z, ice, "Songkran");
  assert.equal(freezeZombie(z, ice, "default"), false);
  advanceStatus(z, ice.freeze + .1);
  assert.equal(z.status.thaw.skin, "Songkran");
  assert.equal(z.status.freezeSkin, "Songkran");
  assert.ok(Math.abs(z.status.thawFx - .25) < 1e-8);
  rewindZombie(z, specialStats("chrono_rift", 1), 0, "Songkran");
  assert.deepEqual([z.status.rewindFx.skin,z.status.rewindFx.toX,z.status.rewindFx.toY], ["Songkran",80,-20]);
  applyBurn(z, 20, 1, "#f80", "Songkran");
  applyBurn(z, 10, 8, "#fa0", "default");
  advanceStatus(z, 1.1);
  assert.equal(z.status.burn, null);
  assert.equal(z.status.burnEnd.skin, "Songkran");
  assert.ok(Math.abs(z.status.burnEnd.remaining - .35) < 1e-8);
  applyBurn(z, 15, 1, "#f80", "default");
  assert.equal(z.status.burnEnd, null);
  advanceStatus(z, 2);
  assert.equal(z.status.burnEnd, null);
});
