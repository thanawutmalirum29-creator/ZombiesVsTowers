// Ports are measured on the two 128 px head tiles, facing right. The last set
// uses the procedural head's own canvas units for Obsidian and late/failed art.
function ports(x, ...heights) {
  return heights.map(y => ({ x, y }));
}

function finish(shape, color, core, water, accent) {
  return { default: { shape, color, core }, Songkran: { shape: "water", color: water, core: accent } };
}

const brass = finish("round", "#efb651", "#fff3bf", "#38c6d9", "#fff0a9");
const lime = finish("round", "#c2e34f", "#f6ffd0", "#49ddc0", "#fff1b0");
const copper = finish("slug", "#ef9856", "#ffeac1", "#48c9de", "#ffc884");
const tracer = finish("dart", "#ffce6c", "#fff6d5", "#58dbe4", "#fff1a4");
const steel = finish("slug", "#78c7c3", "#e0fff4", "#26c4d3", "#ffdb8a");
const rose = finish("round", "#fd74ad", "#ffe3ef", "#43d6df", "#ff9ac9");
const volt = finish("arc", "#49baff", "#defaff", "#46dfef", "#edffff");
const violet = finish("arc", "#c881ff", "#f8e6ff", "#a28aff", "#a6fffa");
const medic = finish("pulse", "#6aea99", "#e0ffe5", "#48dbb1", "#fff0ac");
const diamond = finish("shard", "#50c9ff", "#e7fcff", "#36c8ed", "#fff0b7");
const ember = finish("dart", "#ff9043", "#fff0ab", "#56d9d6", "#ffb77f");
const ice = finish("shard", "#7ce8f9", "#edffff", "#74e8ff", "#e2fffa");
const quake = finish("slug", "#ffae49", "#fff1ac", "#4acdb7", "#ffd579");
const prism = finish("shard", "#e287ff", "#fff0ff", "#ad95ff", "#ffcedf");
const ruby = finish("arc", "#ff627c", "#ffe2c6", "#f58ca8", "#bafff4");
const transducer = finish("pulse", "#43cddc", "#ceffff", "#36d5bf", "#ffe3a7");
const shield = finish("pulse", "#689fff", "#def3ff", "#50dfd4", "#ffdb92");
const obsidian = { shape: "shard", color: "#5acaff", core: "#e3f4ff" };

function head(finish, radius, base, festival, fallback, festivalFallback = fallback) {
  return { finish, radius, base, festival, fallback, festivalFallback };
}

// Order matches the eight-column tower sheets. Multiple ports fire in sequence.
export const TOWER_HEADS = {
  normal:              head(lime,    2.2, ports(110,65),         ports(109,66),          ports(14,0), ports(17,0)),
  rapid:               head(lime,    1.8, ports(118,55,74),      ports(116,56,74),       ports(30,-3,2), ports(34,-3,4)),
  soldier:             head(copper,  2.5, ports(115,63),         ports(114,65),          ports(23,0)),
  gunner:              head(steel,   2.8, ports(115,63),         ports(114,64),          ports(22,0)),
  sharpshooter1:       head(tracer,  1.8, ports(124,66),         ports(123,66),          ports(26,0)),
  sharpshooter2:       head(tracer,  2.0, ports(124,65),         ports(118,65),          ports(34,0)),
  crusher:             head(copper,  3.3, ports(113,65),         ports(109,66),          ports(18,0)),
  vanguard:            head(rose,    1.8, ports(118,57,64,70),   ports(113,59,65,71),    ports(20,0)),
  lightning:           head(volt,    2.5, ports(116,47,80),      ports(117,50,78),       ports(0,0)),
  storm:               head(violet,  3.0, ports(64,64),          ports(64,65),           ports(0,0)),
  healer:              head(medic,   2.8, ports(63,65),          ports(64,66),           ports(0,0)),
  diamond_cannon:      head(diamond, 3.2, ports(115,65),         ports(111,65),          ports(20,0), ports(23,0)),
  executioner:         head(ember,   2.4, ports(123,65),         ports(122,65),          ports(0,0)),
  sentinel:            head(brass,   2.0, ports(101,64),         ports(99,65),           ports(18,0)),
  artillery:           head(brass,   3.2, ports(113,65),         ports(113,65),          ports(36,0)),
  flak:                head(brass,   1.9, ports(113,50,60,70,81),ports(112,51,60,68,77), ports(24,-1,1)),
  breacher:            head(copper,  2.6, ports(117,64),         ports(116,64),          ports(34,0)),
  coil:                head(volt,    2.4, ports(111,64),         ports(111,64),          ports(0,-9)),
  cryo:                head(ice,     2.8, ports(113,63),         ports(110,62),          ports(13,0)),
  seismic:             head(quake,   3.4, ports(68,64),          ports(68,64),           ports(21,-9)),
  prism_cannon:        head(prism,   3.0, ports(114,64),         ports(113,64),          ports(9,0)),
  pomegranate_storm:   head(ruby,    3.5, ports(111,52,64,76),   ports(110,54,65,77),    ports(0,0)),
  normal_evo1:         head(lime,    2.5, ports(117,64),         ports(113,64),          ports(26,0)),
  rapid_evo1:          head(brass,   2.0, ports(117,54,74),      ports(113,55,70),       ports(39,-5,0,5)),
  soldier_evo1:        head(copper,  2.8, ports(120,64),         ports(116,63),          ports(0,0)),
  gunner_evo1:         head(steel,   3.0, ports(113,64),         ports(112,63),          ports(34,0)),
  sharpshooter1_evo1:  head(tracer,  2.0, ports(124,66),         ports(121,65),          ports(38,0)),
  sharpshooter2_evo1:  head(ember,   2.2, ports(124,65),         ports(118,64),          ports(48,0)),
  lightning_evo1:      head(volt,    2.8, ports(118,46,60,75),   ports(116,49,62,74),    ports(0,0)),
  diamond_cannon_evo1: head(diamond, 3.5, ports(118,64),         ports(117,64),          ports(26,0)),
  // Relay dishes emit from their centre in both skins.
  pulse_relay:         head(transducer, 2.5, ports(64,64),       ports(64,64),           ports(0,0)),
  barrier_relay:       head(shield,     2.5, ports(64,64),       ports(64,64),           ports(0,0)),
  // Standalone heads: append only, never shift any existing atlas tile.
  glacial_core:        head(ice,        2.5, ports(64,64), ports(64,64), ports(0,0)),
  chrono_rift:         head(violet,     2.5, ports(64,64), ports(64,64), ports(0,0)),
  inferno_wall:        head(ember,      2.5, ports(64,64), ports(64,64), ports(0,0)),
};

export const FIRE_DURATION = .08;
export const TOWER_TILE = 128;
export const TOWER_HEAD_SIZE = 64;

export function headRecoil(tower) {
  return 2 * Math.min(1, Math.max(0, (tower.fireAnim || 0) / FIRE_DURATION));
}

export function towerShotPaint(type, skin) {
  if (type === "normal" && skin === "obsidian") return obsidian;
  const finish = TOWER_HEADS[type].finish;
  return skin === "Songkran" ? finish.Songkran : finish.default;
}

// The original muzzle lookup takes a tower and returns local x/y and shot radius.
export const TOWER_MUZZLE = Object.fromEntries(Object.entries(TOWER_HEADS).map(([type, head]) => [
  type, (tower = {}, skin = "default", atlas = skin !== "obsidian") => {
    const festival = skin === "Songkran";
    const sockets = atlas ? (festival ? head.festival : head.base)
      : (festival ? head.festivalFallback : head.fallback);
    const port = sockets[Math.max(0, tower.shotIndex || 0) % sockets.length];
    const scale = atlas ? TOWER_HEAD_SIZE / TOWER_TILE : 1;
    const center = atlas ? TOWER_TILE / 2 : 0;
    return { x: (port.x - center) * scale - headRecoil(tower), y: (port.y - center) * scale, r: head.radius };
  },
]));

export function rotatePort(port, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return { x: c * port.x - s * port.y, y: s * port.x + c * port.y };
}
