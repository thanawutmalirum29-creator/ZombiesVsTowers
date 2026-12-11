import { build, transform } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { TOWER_TYPES, MAX_TOWER_LEVEL } from '../scr/data/towerTypes.js';
import { BATTLE_RULESET_VERSION, BATTLE_MATH_VERSION, KERNEL_SNAPSHOT_VERSION,
  BATTLE_MATH_LIMITS, createBattleMath } from './battle-math.mjs';
const root = new URL('../', import.meta.url);
const rootPath = fileURLToPath(root);
const stubs = {
  'scr/systems/damageSystem.js': "import {emitPresentation as emit} from '../../scripts/battle-kernel-bridge.mjs'; export const spawnDamage=(...args)=>emit('damage',...args); export function addExp(){}",
  'scr/systems/bloodSystem.js': "import {emitPresentation as emit} from '../../scripts/battle-kernel-bridge.mjs'; export const spawnBlood=(...args)=>emit('blood',...args);",
  'scr/systems/soundSystem.js': "import {emitPresentation as emit} from '../../scripts/battle-kernel-bridge.mjs'; export const playSFX=(...args)=>emit('sound',...args);",
  'scr/systems/vfxSystem.js': "import {emitPresentation as emit} from '../../scripts/battle-kernel-bridge.mjs'; export const spawnRing=(...args)=>emit('ring',...args),spawnImpact=(...args)=>emit('impact',...args),addScreenShake=(...args)=>emit('shake',...args),spawnDeathBurst=(...args)=>emit('burst',...args); export function getVFXEnabled(){return true}",
  'scr/systems/playerData.js': 'export const playerData={level:1,exp:0,totalMoneyEarned:0,skins:{equipped:{}},zombieSkin:{equipped:{}}}; export function savePlayerData(){}',
  'scr/systems/api.js': "import {recordKill} from '../../scripts/battle-kernel-bridge.mjs'; export const api={killZombie:(group,ordinal)=>{recordKill(group,ordinal);return new Promise(()=>{})}};",
  'scr/ui/hud.js': 'export function updateUI(){}',
  'scr/ui/fieldLoot.js': 'export function showFieldLoot(){}',
  'scr/render/towerSkins/index.js': "import {TOWER_MUZZLE} from '../../data/towerWeapons.js'; import {playerData} from '../../systems/playerData.js'; export const equippedTowerSkin=t=>playerData.skins.equipped[t]||'default'; export function drawTowerUnit(){} export const towerPort=(t,s)=>TOWER_MUZZLE[t.type](t,s,s!=='obsidian');",
  'scr/render/zombieSkins/index.js': "import {ENEMY_BASE} from '../../data/waveConfig.js'; import {playerData} from '../../systems/playerData.js'; export const equippedZombieSkin=t=>playerData.zombieSkin.equipped[t]||'default'; export function renderZombie(){} export const zombieTypeOf=z=>z.subtype&&ENEMY_BASE[z.subtype]?z.subtype:z.isBoss?'boss_'+z.moveType+'_'+z.attackMode:z.moveType+'_'+z.attackMode;",
};
const permittedMath = new Set(['PI', 'abs', 'asin', 'atan2', 'ceil', 'cos', 'floor', 'hypot', 'max', 'min', 'random', 'round', 'sin', 'sqrt']);
// Reviewed emitted expressions, including duplicate sites. A new exponent
// expression needs review even when its values happen to fit today's bound.
const reviewedPowers = [
  'const front = 12 + (radius - 12) * (1 - (1 - phase) ** 2);',
  'const front = 12 + (radius - 12) * (1 - (1 - phase) ** 2);',
  'damage *= 1.204 ** early * 1.1075 ** late;',
  'hp *= 1.158 ** early * 1.1075 ** late;',
  'cooldown *= 0.968 ** early * 0.975 ** late;',
  'damage *= 1.0295 ** early * 1.0471 ** late;',
  'hp *= 1.029 ** early * 1.035 ** late;',
  'cooldown *= 0.9925 ** (level - 1);',
  'if (cfg.hpGrowth) hp = cfg.hp * cfg.hpGrowth ** (level - 1);',
  'return (tower.x - pool.x) ** 2 + (tower.y - pool.y) ** 2 <= radius2 ** 2;',
].sort();

export function auditKernelMath(bundle, { lowered = false } = {}) {
  const permitted = new Set([...permittedMath, ...(lowered ? ['pow'] : [])]);
  // Only unqualified direct references are allowed. Computed properties,
  // globalThis.Math, destructuring and bare Math aliases fail closed.
  const residual = bundle.replace(/(?<![\w$.])Math\.([A-Za-z_$][\w$]*)\b/g, (match, name) => {
    if (!permitted.has(name)) throw Error('Unreviewed kernel Math member: ' + name);
    return '__reviewed_math_member__';
  });
  if (/\bMath\b/.test(residual)) throw Error('Unreviewed kernel Math reference');
  if (lowered) {
    if (bundle.includes('**')) throw Error('Native exponentiation survived kernel lowering');
  } else {
    const powers = bundle.split('\n').filter(line => line.includes('**')).map(line => line.trim()).sort();
    if (JSON.stringify(powers) !== JSON.stringify(reviewedPowers)) throw Error('Unreviewed kernel exponent expression');
  }
}

export function validateBattleMathCatalog(types = TOWER_TYPES, fallback = MAX_TOWER_LEVEL) {
  const caps = Object.entries(types).map(([type, tower]) => {
    const cap = tower.maxLevel || fallback;
    if (!Number.isSafeInteger(cap) || cap < 1 || cap - 1 > BATTLE_MATH_LIMITS.maxIntegerExponent)
      throw Error('Tower level exceeds reviewed battle math domain: ' + type);
    return cap;
  });
  if (!caps.length || Math.max(...caps) - 1 !== BATTLE_MATH_LIMITS.maxIntegerExponent)
    throw Error('Battle math exponent bound must match the server tower catalog');
  return Math.max(...caps);
}

export async function buildBattleKernel({ write = true } = {}) {
  validateBattleMathCatalog();
  const result = await build({ absWorkingDir: rootPath, entryPoints: [fileURLToPath(new URL('scripts/battle-kernel-entry.mjs', root))],
    bundle: true, format: 'iife', globalName: 'KernelRuntime', platform: 'neutral', target: 'es2022', write: false,
    legalComments: 'none', define: { 'import.meta.url': JSON.stringify('https://kernel.invalid/') },
    plugins: [{ name: 'presentation-adapters', setup(builder) {
      builder.onLoad({ filter: /\.js$/ }, async args => {
        const relative = args.path.startsWith(rootPath) ? args.path.slice(rootPath.length) : '';
        if (Object.hasOwn(stubs, relative)) return { contents: stubs[relative], resolveDir: args.path.slice(0, args.path.lastIndexOf('/')), loader: 'js' };
      });
    } }],
  });
  const manifest = JSON.parse(await readFile(new URL('assets/art/zombie-attacks/manifest.json', root), 'utf8'));
  const originalBundle = result.outputFiles[0].text;
  auditKernelMath(originalBundle);
  // Lower inside the factory scope: generated Math.pow resolves to our private
  // fixed-order integer implementation, never the host exponentiation routine.
  const bundle = (await transform(originalBundle, { loader: 'js', target: 'es2022',
    supported: { 'exponent-operator': false }, legalComments: 'none' })).code;
  auditKernelMath(bundle, { lowered: true });
  const factory = (await transform('(' + createBattleMath.toString() + ')', { loader: 'js', target: 'es2022', legalComments: 'none' })).code;
  if (/\bMath\b/.test(factory.replace(/globalThis\.Math\.(?:floor|round)\b/g, '__reviewed_host_primitive__')))
    throw Error('Unreviewed host Math use in deterministic arithmetic');
  const mathSource = await readFile(new URL('scripts/battle-math.mjs', root), 'utf8');
  // Ongoing battles also depend on loot/progression formulas. Hash their
  // transitive production bundle without embedding a second economy copy.
  const economy = await build({ absWorkingDir: rootPath, entryPoints: [fileURLToPath(new URL('scr/systems/gameService.js', root))],
    bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', write: false, legalComments: 'none' });
  const hash = createHash('sha256').update(bundle).update(economy.outputFiles[0].text).update(JSON.stringify(manifest)).update(mathSource)
    .update(await readFile(new URL(import.meta.url), 'utf8')).digest('hex');
  const code = `// Generated by scripts/build-battle-kernel.mjs. Do not edit.
// Online-only versioned arithmetic; Legacy/global Math is never modified.
export const KERNEL_SOURCE_HASH=${JSON.stringify(hash)};
export const BATTLE_RULESET_VERSION=${JSON.stringify(BATTLE_RULESET_VERSION)};
export const BATTLE_MATH_VERSION=${JSON.stringify(BATTLE_MATH_VERSION)};
export const KERNEL_SNAPSHOT_VERSION=${KERNEL_SNAPSHOT_VERSION};
export function isCurrentKernelSnapshot(saved){
 return !!saved&&typeof saved==='object'&&!Array.isArray(saved)&&
  Object.keys(saved).sort().join(',')==='graph,kernelHash,mathVersion,randomState,rulesetVersion,schemaVersion'&&
  saved.schemaVersion===KERNEL_SNAPSHOT_VERSION&&saved.rulesetVersion===BATTLE_RULESET_VERSION&&
  saved.mathVersion===BATTLE_MATH_VERSION&&saved.kernelHash===KERNEL_SOURCE_HASH&&
  Number.isSafeInteger(saved.randomState)&&saved.randomState>=0&&saved.randomState<=4294967295&&
  !!saved.graph&&Array.isArray(saved.graph.nodes);
}
const attackManifest=${JSON.stringify(manifest)};
export async function createBattleKernel(seed){
 if(!Number.isSafeInteger(seed)||seed<0||seed>4294967295)throw Error('Invalid kernel seed');
 let randomState=seed>>>0;
 const Math=Object.create(globalThis.Math);
 const BATTLE_MATH_LIMITS=${JSON.stringify(BATTLE_MATH_LIMITS)};
 Object.assign(Math,(${createBattleMath.toString()})(BATTLE_MATH_LIMITS));
 Math.random=()=>{randomState=(Math.imul(randomState,1664525)+1013904223)>>>0;return randomState/4294967296;};
 const Date=class extends globalThis.Date{static now(){return 0;}};
 const Image=undefined;
 const fetch=async()=>({ok:true,json:async()=>attackManifest});
 ${bundle}
 await KernelRuntime.initialize();
 return {...KernelRuntime,
  reset:(seed,spec)=>{if(!Number.isSafeInteger(seed)||seed<0||seed>4294967295)throw Error('Invalid kernel seed');randomState=seed>>>0;KernelRuntime.start(spec);},
  snapshot:()=>({schemaVersion:KERNEL_SNAPSHOT_VERSION,rulesetVersion:BATTLE_RULESET_VERSION,mathVersion:BATTLE_MATH_VERSION,kernelHash:KERNEL_SOURCE_HASH,randomState,graph:KernelRuntime.snapshot()}),
  restore:saved=>{if(!isCurrentKernelSnapshot(saved)){const error=new Error('Battle kernel checkpoint version mismatch');error.code='BATTLE_KERNEL_VERSION_MISMATCH';throw error;}KernelRuntime.restore(saved.graph);randomState=saved.randomState>>>0;}};
}
`;
  if (write) {
    await mkdir(new URL('scr/shared/', root), { recursive: true });
    await writeFile(new URL('scr/shared/battleKernel.generated.js', root), code);
  }
  return { hash, bytes: Buffer.byteLength(code), ...(!write ? { code } : {}) };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log(JSON.stringify(await buildBattleKernel()));
