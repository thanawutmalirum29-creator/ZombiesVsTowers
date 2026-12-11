import test from 'node:test';
import assert from 'node:assert/strict';
import {createBattleMath} from '../scripts/battle-math.mjs';
import {createBattleKernel} from '../scr/shared/battleKernel.generated.js';
import {fixtures} from './helpers/battle-parity-fixtures.mjs';

test('the defined axis and signed-zero cases are exact', () => {
  const m=createBattleMath();
  assert(Object.is(m.atan2(-0,1),-0));
  assert(Object.is(m.atan2(0,1),0));
  assert.equal(m.atan2(0,-1),Math.PI);
  assert.equal(m.atan2(-0,-1),-Math.PI);
  assert.equal(m.atan2(1,0),Math.PI/2);
  assert.equal(m.atan2(-1,0),-Math.PI/2);
  assert(Object.is(m.sin(-0),-0));
  assert(Object.is(m.sqrt(-0),-0));
  assert(Object.is(m.asin(-0),-0));
  assert.equal(m.cos(0),1);
});

test('sqrt and hypot cover finite boundary values without overflow', () => {
  const m=createBattleMath();
  assert.equal(m.sqrt(4),2);
  assert.equal(m.sqrt(9),3);
  assert.equal(m.hypot(3,4),5);
  assert.equal(m.hypot(),0);
  assert(Number.isFinite(m.sqrt(Number.MAX_VALUE)));
  assert(m.sqrt(Number.MIN_VALUE)>0);
  assert(Number.isFinite(m.hypot(1e308,1e308)));
  assert(Number.isNaN(m.sqrt(-1)));
  assert.equal(m.hypot(NaN,Infinity),Infinity);
});

test('nonfinite and opposite-axis cases have explicit results', () => {
  const m=createBattleMath();
  assert.equal(m.sqrt(Infinity),Infinity);
  assert(Number.isNaN(m.sqrt(-Infinity)));
  assert(Number.isNaN(m.sqrt(NaN)));
  assert(Number.isNaN(m.hypot(1,NaN)));
  assert.equal(m.atan2(Infinity,Infinity),Math.PI/4);
  assert.equal(m.atan2(Infinity,-Infinity),3*Math.PI/4);
  assert.equal(m.atan2(-Infinity,Infinity),-Math.PI/4);
  assert.equal(m.atan2(-0,-0),-Math.PI);
  assert(Number.isNaN(m.atan2(NaN,1)));
  assert(Number.isNaN(m.sin(Infinity)));
  assert(Number.isNaN(m.cos(-Infinity)));
  assert(Number.isNaN(m.asin(Infinity)));
});

test('integer exponent domain and exact simple powers are part of the rule', () => {
  const m=createBattleMath();
  assert.equal(m.pow(2,10),1024);
  assert.equal(m.pow(2,-10),1/1024);
  assert.equal(m.pow(-2,5),-32);
  assert.equal(m.pow(0,0),1);
  assert.throws(()=>m.pow(2,.5),/defined domain/);
  assert.throws(()=>m.pow(2,30),/defined domain/);
  assert.throws(()=>m.pow(2,-30),/defined domain/);
});

test('out-of-domain angles fail explicitly instead of native fallback', () => {
  const m=createBattleMath();
  for(const name of ['sin','cos']){
    assert(Number.isFinite(m[name](1048576)));
    assert(Number.isFinite(m[name](-1048576)));
    assert.throws(()=>m[name](1048577),/defined domain/);
    assert.throws(()=>m[name](-1048577),/defined domain/);
  }
  assert(Number.isNaN(m.asin(1.000001)));
  assert.equal(m.asin(1),Math.PI/2);
});

test('native transcendental functions and native pow cannot be used as fallback', () => {
  const m=createBattleMath(), names=['sqrt','hypot','atan2','sin','cos','asin','pow'];
  const originals=Object.fromEntries(names.map(name=>[name,Math[name]]));
  try{
    for(const name of names)Math[name]=()=>{throw Error('Native fallback '+name);};
    for(const value of [m.sqrt(2),m.hypot(3.5,4.5),m.atan2(2,3),m.sin(1.2),m.cos(1.2),m.asin(.4),m.pow(1.12,20)])
      assert(Number.isFinite(value));
  }finally{Object.assign(Math,originals);}
});

test('the private generated kernel also runs without host math or host exponentiation', async () => {
  const fixture=fixtures().find(value=>value.name==='mixed-140');
  const names=['sqrt','hypot','atan2','sin','cos','asin','pow'];
  const originals=Object.fromEntries(names.map(name=>[name,Math[name]]));
  try{
    for(const name of names)Math[name]=()=>{throw Error('Kernel host fallback '+name);};
    const kernel=await createBattleKernel(fixture.seed);
    kernel.start(fixture.spec);kernel.step(120);
    assert.equal(kernel.summary().tick,120);
    assert(kernel.snapshot().graph.nodes.length>0);
  }finally{Object.assign(Math,originals);}
});
