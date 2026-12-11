// Real local engines; no provider, live Cloudflare or production reward claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { chromium, webkit } from 'playwright';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rm, mkdtemp } from 'node:fs/promises';
import { dirname, resolve, extname, sep, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { runFixture, mathCorpus } from './helpers/battle-parity-runtime.mjs';
import { fixtures } from './helpers/battle-parity-fixtures.mjs';
import { KERNEL_SOURCE_HASH, BATTLE_RULESET_VERSION, BATTLE_MATH_VERSION } from '../scr/shared/battleKernel.generated.js';

test('versioned kernel is exact across real local engines and server JSON restart', { timeout: 180000 }, async t => {
  const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
  const requested=(process.env.BATTLE_PARITY_BROWSER||'chromium,webkit').split(',');
  assert(requested.length>0&&requested.every(name=>['chromium','webkit'].includes(name)),'unknown parity browser');
  const selected=fixtures(true).filter(row=>process.env.BATTLE_PARITY_EXTENDED==='1'||!/^tower-|^enemy-/.test(row.name));
  const modules={};
  for(const path of ['scr/shared/battleKernel.generated.js','scripts/battle-math.mjs','tests/helpers/battle-parity-runtime.mjs'])
    modules[path]={type:'esm',contents:await readFile(resolve(root,path),'utf8')};
  modules['parity-entry.mjs']={type:'esm',contents:`import {runFixture,mathCorpus} from './tests/helpers/battle-parity-runtime.mjs';export default{async fetch(r){const b=await r.json();return Response.json(b.operation==='math'?await mathCorpus(b):await runFixture(b));}};`};
  const path=await mkdtemp(join(tmpdir(),'zvt-math-parity-'));
  const mf=new Miniflare({host:'127.0.0.1',port:0,resourcePersistencePath:path,cf:false,telemetry:{enabled:false},enableDevRegistry:false,
    workers:[{config:{name:'battle-math-parity-local',compatibilityDate:'2026-12-01',manifest:{mainModule:'parity-entry.mjs',modules}},
      dev:{outboundService:{type:'fetcher',handler:()=>new Response('Outbound disabled',{status:502})}}}]});
  const browsers=[];
  const server=createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://localhost');
      if(url.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><title>Local parity test</title>');return;}
      const file=resolve(root,'.'+decodeURIComponent(url.pathname));
      if(!file.startsWith(root+sep))throw Error('Invalid test path');
      const body=await readFile(file);
      res.writeHead(200,{'Content-Type':extname(file)==='.json'?'application/json':'text/javascript','Cache-Control':'no-store'});res.end(body);
    }catch{res.writeHead(404);res.end();}
  });
  t.after(async()=>{for(const browser of browsers)await browser.close();await mf.dispose();
    await new Promise(done=>server.close(done));await rm(path,{recursive:true,force:true});});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const base='http://127.0.0.1:'+server.address().port;
  const engines={node:body=>body.operation==='math'?mathCorpus(body):runFixture(body),workerd:async body=>{
    const response=await mf.dispatchFetch('https://parity.internal/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    assert.equal(response.status,200);return response.json();
  }};
  const report={scope:'Local shared-kernel parity only; no live CPU/provider/public-launch attestation',createdAt:new Date().toISOString(),
    kernelHash:KERNEL_SOURCE_HASH,rulesetVersion:BATTLE_RULESET_VERSION,mathVersion:BATTLE_MATH_VERSION,
    engines:{node:{version:process.version,v8:process.versions.v8},workerd:{package:JSON.parse(await readFile(resolve(root,'node_modules/workerd/package.json'),'utf8')).version}},
    math:[],cases:[]};
  for(const name of requested){
    const browser=await(name==='chromium'?chromium:webkit).launch(name==='chromium'
      ?{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']}
      :{executablePath:process.env.WEBKIT_PATH,headless:true});
    browsers.push(browser);const page=await browser.newPage();await page.goto(base);
    engines[name]=body=>page.evaluate(async body=>{const m=await import('/tests/helpers/battle-parity-runtime.mjs');
      return body.operation==='math'?m.mathCorpus(body):m.runFixture(body);},body);
    report.engines[name]={version:browser.version()};
  }
  await t.test('14,032 primitive results including boundaries match float64 bits',async()=>{
    for(const[engine,run]of Object.entries(engines))report.math.push({engine,...await run({operation:'math',count:2000})});
    for(const row of report.math)assert.equal(row.hash,report.math[0].hash,row.engine);
  });
  for(const fixture of selected)await t.test(fixture.name,async()=>{
    const rows=[];
    for(const[engine,run]of Object.entries(engines))rows.push({engine,...await run({fixture,wireEveryCheckpoint:engine==='workerd'})});
    const reference=rows[0].checkpoints.map(row=>row.hash);
    const passed=rows.every(row=>JSON.stringify(row.checkpoints.map(c=>c.hash))===JSON.stringify(reference));
    report.cases.push({name:fixture.name,passed,checkpoints:reference.length,results:rows});
    for(const row of rows){
      assert.equal(row.globalMathUntouched,true,row.engine+' changed global Math');
      assert.deepEqual(row.checkpoints.map(c=>c.hash),reference,row.engine+' full snapshot/summary/ledger bits');
      if(fixture.exactAxisProjectile){
        assert.equal(row.axisProjectileBits,'8000000000000000',row.engine+' raw signed zero before any response JSON');
        assert(row.checkpoints[0].projectileVelocityBits.includes('8000000000000000'));
        assert(row.checkpoints[1].projectileVelocityBits.includes('8000000000000000'));
      }
    }
  });
  report.summary={scenarios:report.cases.length,runtimes:Object.keys(engines).length,
    checkpointComparisons:report.cases.reduce((n,row)=>n+row.checkpoints*(Object.keys(engines).length-1),0),
    failedCases:report.cases.filter(row=>!row.passed).length};
  if(process.env.BATTLE_PARITY_REPORT){
    await mkdir(dirname(resolve(process.env.BATTLE_PARITY_REPORT)),{recursive:true});
    await writeFile(process.env.BATTLE_PARITY_REPORT,JSON.stringify(report,null,2)+'\n');
  }
  t.diagnostic(JSON.stringify(report.summary));
});
