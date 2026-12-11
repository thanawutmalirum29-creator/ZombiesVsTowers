import { ZOMBIE_ART } from "./zombieMotion.js";

const assetRoot = new URL("../../assets/art/zombie-attacks/", import.meta.url);
const clips = new Map();
const sheets = new Map();
let manifestReady;

export function loadZombieAttackManifest({ signal } = {}) {
  signal?.throwIfAborted();
  manifestReady ??= (async () => {
    const response = await fetch(new URL("manifest.json", assetRoot), { signal });
    signal?.throwIfAborted();
    if (!response.ok) throw new Error("Cannot load zombie attack manifest");
    const manifest = await response.json();
    signal?.throwIfAborted();
    const { layout } = manifest;
    if (layout.frameCount !== 20 || layout.columns !== 5 || layout.rows !== 4 ||
        layout.frameWidth !== 192 || layout.frameHeight !== 192 || layout.firstFrame !== 0 ||
        layout.order !== "row-major" || manifest.playback !== "once" ||
        layout.pivot.x !== 96 || layout.pivot.y !== 96 || layout.referenceTile !== 96) {
      throw new Error("Invalid zombie attack layout");
    }
    const loaded = [];
    for (const type of Object.keys(ZOMBIE_ART)) {
      const clip = manifest.clips[type];
      if (!(clip?.fps > 0) || !Number.isFinite(clip.fps) || !Number.isInteger(clip.event?.frame) ||
          clip.event.frame < 0 || clip.event.frame >= layout.frameCount ||
          !["hit", "release", "discharge"].includes(clip.event.type)) {
        throw new Error(`Invalid zombie attack clip: ${type}`);
      }
      for (const skin of ["default", "Songkran"]) {
        const variant = clip.skins[skin];
        if (!variant?.sheet || !variant.sockets?.length || variant.sockets.some(socket =>
          ![socket.x, socket.y, socket.angleDeg].every(Number.isFinite))) {
          throw new Error(`Invalid zombie attack skin: ${type}/${skin}`);
        }
        loaded.push([`${type}/${skin}`, {
          type, skin, fps: clip.fps, event: clip.event, layout,
          sockets: variant.sockets, sheet: variant.sheet,
        }]);
      }
    }
    for (const [key, clip] of loaded) clips.set(key, clip);
    return manifest;
  })().catch(error => {
    manifestReady = undefined;
    throw error;
  });
  return manifestReady;
}

export function getZombieAttackClip(type, skin = "default") {
  return clips.get(`${type}/${skin}`) ?? clips.get(`${type}/default`) ?? null;
}

function attackSheet(clip) {
  let sheet = sheets.get(clip.sheet);
  if (!sheet) {
    sheet = { image: null };
    sheets.set(clip.sheet, sheet);
    sheet.ready = (async () => {
      try {
        const image = new Image();
        image.src = new URL(clip.sheet, assetRoot).href;
        await image.decode();
        sheet.image = image;
      } catch {
        // Missing art uses the walking/flying renderer; combat still follows the manifest.
      }
    })();
  }
  return sheet;
}

export async function loadZombieAttackSprites(skin = "default") {
  await loadZombieAttackManifest();
  await Promise.all(Object.keys(ZOMBIE_ART).map(type => attackSheet(getZombieAttackClip(type, skin)).ready));
}

export function zombieAttackReady(clip) {
  return Boolean(clip && attackSheet(clip).image);
}

export function zombieAttackSockets(z, attack = z.attackAnimation) {
  if (!attack) return [];
  const { clip } = attack;
  const { pivot, referenceTile } = clip.layout;
  const scale = ZOMBIE_ART[clip.type].size / referenceTile;
  const facing = attack.facing < 0 ? -1 : 1;
  return clip.sockets.map(socket => {
    const angle = socket.angleDeg * Math.PI / 180;
    return {
      x: z.x + facing * (socket.x - pivot.x) * scale,
      y: z.y + (socket.y - pivot.y) * scale,
      angle: facing < 0 ? Math.PI - angle : angle,
    };
  });
}

// The caller translates to the character centre. No walk bob, recoil, or air lift is added:
// this exact transform is also used by zombieAttackSockets for the gameplay event.
export function drawZombieAttackFrame(ctx, z) {
  const attack = z.attackAnimation;
  if (!attack) return false;
  const { clip } = attack;
  const image = attackSheet(clip).image;
  if (!image) return false;
  const { frameWidth, frameHeight, columns, frameCount, pivot, referenceTile } = clip.layout;
  const frame = Math.min(frameCount - 1, Math.max(0, Math.floor(attack.frame)));
  const scale = ZOMBIE_ART[clip.type].size / referenceTile;
  ctx.save();
  ctx.scale((attack.facing < 0 ? -1 : 1) * scale, scale);
  ctx.drawImage(image, (frame % columns) * frameWidth, Math.floor(frame / columns) * frameHeight,
    frameWidth, frameHeight, -pivot.x, -pivot.y, frameWidth, frameHeight);
  ctx.restore();
  return true;
}
