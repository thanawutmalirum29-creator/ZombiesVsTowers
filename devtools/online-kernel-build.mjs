// Compile production imports into a lexical factory at BUILD time. Each call
// creates independent module state and an RNG. No eval/Function/VM is used by
// the generated module, and no runtime global is replaced. Research only.
import { build } from "esbuild";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, relative, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const noop = "()=>{}";
const stubs = {
  "scr/systems/damageSystem.js": `export const spawnDamage=${noop},addExp=${noop};`,
  "scr/systems/bloodSystem.js": `export const spawnBlood=${noop};`,
  "scr/systems/soundSystem.js": `export const playSFX=${noop};`,
  "scr/systems/vfxSystem.js": `export const spawnRing=${noop},spawnImpact=${noop},addScreenShake=${noop},spawnDeathBurst=${noop};export const getVFXEnabled=()=>false;`,
  "scr/systems/playerData.js": `export const playerData={level:1,exp:0,totalMoneyEarned:0,skins:{equipped:{}},zombieSkin:{equipped:{}}};export const savePlayerData=${noop};`,
  "scr/systems/api.js": "export const api={killZombie:()=>new Promise(()=>{})};",
  "scr/ui/hud.js": `export const updateUI=${noop};`,
  "scr/ui/fieldLoot.js": `export const showFieldLoot=${noop};`,
  "scr/render/towerSkins/index.js": `import{TOWER_MUZZLE}from'../../data/towerWeapons.js';import{playerData}from'../../systems/playerData.js';export const equippedTowerSkin=t=>playerData.skins.equipped[t]||'default',drawTowerUnit=${noop};export const towerPort=(t,s)=>TOWER_MUZZLE[t.type](t,s,s!=='obsidian');`,
  "scr/render/zombieSkins/index.js": `import{ENEMY_BASE}from'../../data/waveConfig.js';import{playerData}from'../../systems/playerData.js';export const equippedZombieSkin=t=>playerData.zombieSkin.equipped[t]||'default',renderZombie=${noop};export function zombieTypeOf(z){return z.subtype&&Object.hasOwn(ENEMY_BASE,z.subtype)?z.subtype:z.isBoss?'boss_'+z.moveType:z.moveType+'_'+z.attackMode;}`,
};

export async function buildProbe() {
  const directory = await mkdtemp(join(tmpdir(), "zvt-battle-probe-"));
  try {
    const result = await build({
      entryPoints: [resolve(root, "devtools/online-kernel-entry.mjs")], bundle: true,
      format: "iife", globalName: "ProbeRuntime", write: false, platform: "neutral",
      target: "es2022", logLevel: "silent",
      define: { "import.meta.url": JSON.stringify(pathToFileURL(resolve(root, "devtools/online-kernel-entry.mjs")).href) },
      plugins: [{ name: "presentation-only-adapter", setup(builder) {
        builder.onLoad({ filter: /\.js$/ }, async args => {
          const name = relative(root, args.path).replaceAll("\\", "/");
          if (Object.hasOwn(stubs, name)) return { contents: stubs[name], resolveDir: resolve(args.path, ".."), loader: "js" };
        });
      } }],
    });
    const manifest = await readFile(resolve(root, "assets/art/zombie-attacks/manifest.json"), "utf8");
    const source = `const attackManifest=${manifest};
export async function createProbe(seed) {
  let randomState=seed>>>0;
  const Math=Object.create(globalThis.Math);
  Math.random=()=>{randomState=(Math.imul(randomState,1664525)+1013904223)>>>0;return randomState/4294967296;};
  const fetch=async()=>({ok:true,json:async()=>attackManifest});
  ${result.outputFiles[0].text}
  await ProbeRuntime.initialize();
  return { ...ProbeRuntime,
    snapshot:()=>({randomState,graph:ProbeRuntime.snapshot()}),
    restore:saved=>{randomState=saved.randomState;ProbeRuntime.restore(saved.graph);},
  };
}
`;
    const path = join(directory, "probe.mjs");
    await writeFile(path, source);
    const module = await import(pathToFileURL(path).href);
    return { createProbe: module.createProbe, bytes: Buffer.byteLength(source), cleanup: () => rm(directory, { recursive: true, force: true }) };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
