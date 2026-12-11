// Short voices use the same mixer as the score and are ready on the first tap.
const voice = (type, from, to, duration, level, delay = 0) => ({ type, from, to, duration, level, delay });
const bell = (frequency, level, delay = 0) => voice("sine", frequency, frequency, .23, level, delay);
const grit = (from, to, duration, level, delay = 0) => voice("noise", from, to, duration, level, delay);

export const EFFECTS = {
  button: [55, [voice("triangle", 720, 470, .073, .24)]],
  place: [120, [grit(2100, 530, .09, .44), voice("triangle", 165, 88, .15, .48), bell(440, .24, .075)]],
  loot: [420, [bell(988, .30), bell(1319, .25, .064)]],
  upgrade: [140, [bell(440, .38), bell(554, .36, .085), bell(740, .36, .17)]],
  shoot: [80, [grit(2600, 730, .075, .49), voice("triangle", 225, 83, .091, .40)]],
  heavyShot: [135, [grit(2000, 390, .16, .58), voice("triangle", 161, 51, .22, .56)]],
  zap: [110, [voice("sawtooth", 660, 117, .13, .22), grit(2900, 1050, .10, .30)]],
  splash: [90, [grit(2600, 640, .13, .48), voice("sine", 510, 185, .089, .35, .025)]],
  hit: [83, [grit(1720, 540, .078, .42), voice("triangle", 243, 132, .075, .27)]],
  towerHit: [120, [voice("triangle", 498, 221, .11, .36), grit(2500, 780, .09, .40)]],
  heal: [450, [bell(554, .24), bell(830, .27, .085)]],
  death: [160, [voice("sawtooth", 192, 55, .22, .20), grit(1080, 370, .22, .42)]],
  poisonBurst: [100, [voice("triangle", 178, 53, .22, .58), grit(1950, 360, .36, .68), voice("sine", 560, 166, .18, .31, .045)]],
  songkranBurst: [100, [grit(3300, 570, .25, .68), voice("sine", 335, 85, .16, .49),
    voice("sine", 800, 360, .10, .32, .09), voice("sine", 590, 245, .13, .28, .17)]],
  towerDestroy: [280, [voice("triangle", 145, 41, .38, .60), grit(2300, 280, .39, .73)]],
  waveStart: [450, [bell(294, .40), bell(440, .38, .16), bell(587, .40, .32)]],
  success: [320, [bell(523, .40), bell(659, .36, .11), bell(784, .37, .22), bell(1047, .29, .35)]],
  fail: [390, [voice("triangle", 293, 262, .23, .45), voice("triangle", 220, 147, .45, .50, .19)]],
  boss: [360, [voice("sawtooth", 147, 118, .37, .24), voice("triangle", 156, 78, .53, .43, .13)]],
  bossFall: [420, [grit(1200, 220, .48, .65), voice("sawtooth", 139, 42, .54, .33)]],
  inhale: [300, [grit(360, 1870, .67, .65), voice("triangle", 84, 165, .56, .26)]],
  roar: [85, [voice("growl", 116, 52, .42, .75), grit(1380, 370, .36, .58)]],
  songkranRoar: [85, [voice("growl", 116, 52, .42, .73), grit(3100, 640, .31, .59),
    voice("sine", 660, 205, .16, .31, .06), grit(1800, 930, .10, .28, .19)]],
};

let noiseContext, noise, growl;
function makeTextures(ctx) {
  // Deterministic audio texture, independent of the combat RNG.
  noiseContext = ctx;
  const rate = 24000;
  noise = ctx.createBuffer(1, rate, rate);
  const samples = noise.getChannelData(0);
  let seed = 41;
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    samples[i] = seed / 2147483648 - 1;
  }
  // A rough glottal pulse with throat and nasal formants. Pitch and flutter are
  // baked once so even a pack of bosses needs only one source per vocalization.
  growl = ctx.createBuffer(1, Math.round(.42 * rate), rate);
  const throat = growl.getChannelData(0);
  let phase = 0;
  for (let i = 0; i < throat.length; i++) {
    const t = i / rate;
    const pitch = 52 + 64 * Math.exp(-6 * t) + 5 * Math.sin(2 * Math.PI * 27 * t);
    phase = (phase + pitch / rate) % 1;
    const open = phase / pitch;
    const formant = (hz, decay) => Math.sin(2 * Math.PI * hz * open) * Math.exp(-open * decay);
    throat[i] = (.38 * Math.sin(2 * Math.PI * phase) + .66 * formant(490 - 230 * t, 270)
      + .33 * formant(1330 - 690 * t, 420)) * (.82 + .18 * Math.sin(2 * Math.PI * 31 * t));
  }
}

export function playVoice(ctx, bus, { type, from, to, duration, level, delay }, now) {
  const start = now + delay;
  const gain = ctx.createGain();
  let source, filter;
  const texture = type === "noise" || type === "growl";
  if (texture) {
    if (noiseContext !== ctx) makeTextures(ctx);
    source = ctx.createBufferSource();
    source.buffer = type === "noise" ? noise : growl;
    if (type === "noise") {
      source.loop = true;
      filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = .75;
      filter.frequency.setValueAtTime(from, start);
      filter.frequency.exponentialRampToValueAtTime(to, start + duration);
    }
  } else {
    source = ctx.createOscillator();
    source.type = type;
    source.frequency.setValueAtTime(from, start);
    if (from !== to) source.frequency.exponentialRampToValueAtTime(to, start + duration);
  }

  if (filter) { source.connect(filter); filter.connect(gain); }
  else source.connect(gain);
  gain.connect(bus);
  const rising = type === "noise" && to > from;
  const attack = rising ? duration * .72 : type === "growl" ? .045 : .006;
  gain.gain.setValueAtTime(.0001, start);
  gain.gain.linearRampToValueAtTime(level, start + attack);
  gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
  source.onended = () => { source.disconnect(); filter?.disconnect(); gain.disconnect(); };
  if (type === "noise") source.start(start, now % 1);
  else source.start(start);
  source.stop(start + duration);
}

