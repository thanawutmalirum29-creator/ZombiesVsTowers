import { playerData } from "./playerData.js";
import { EFFECTS, playVoice } from "./soundEffects.js";

const scoreUrl = new URL("../../assets/audio/outpost-patrol.flac", import.meta.url);
let ctx, masterGain, sfxGain, musicGain;
let score, loadingScore, musicSource;
let musicOffset = 0, musicStartedAt = 0;
let initialized = false, resumeAttempt = null, failedAt = -Infinity;
let advertisementMuted = false;
const lastSfx = new Map();

const hidden = () => Boolean(globalThis.document?.hidden);
const volume = (value, fallback) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : fallback));
const enabled = () => playerData.settings.sound !== false || playerData.settings.music !== false;

function storePosition() {
  try { sessionStorage.setItem("tvz_music_position", String(musicOffset)); }
  catch { /* Session storage is optional. */ }
}

function stopAndReleaseContext() {
  stopMusic();
  const old = ctx;
  const master = masterGain;
  // Invalidate synchronously. Safari may leave close()/resume() pending while
  // a page is frozen; a later gesture must never wait on an obsolete context.
  ctx = masterGain = sfxGain = musicGain = null;
  loadingScore = resumeAttempt = null;
  failedAt = -Infinity;
  lastSfx.clear();
  try { if (master) { master.gain.value = 0; master.disconnect(); } } catch {}
  try {
    if (old && old.state !== "closed") void Promise.resolve(old.close()).catch(() => {});
  } catch { /* The OS may already have disposed of the output device. */ }
}

function ensureContext() {
  if (!enabled() || hidden()) return null;
  if (ctx && ctx.state !== "closed") return ctx;
  if (ctx) stopAndReleaseContext();
  const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    // Select media output again on each new context, inside the trusted tap.
    if (globalThis.navigator?.audioSession) navigator.audioSession.type = "playback";
  } catch { /* Audio session selection is optional. */ }
  let audio;
  try {
    audio = new AudioCtx({ latencyHint: "interactive" });
    const master = audio.createGain(), effects = audio.createGain(), music = audio.createGain();
    const limiter = audio.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.ratio.value = 6;
    effects.connect(master);
    music.connect(master);
    master.connect(limiter);
    limiter.connect(audio.destination);
    ctx = audio;
    masterGain = master;
    sfxGain = effects;
    musicGain = music;
    audio.addEventListener("statechange", () => {
      if (audio === ctx && audio.state === "running" && !hidden()) {
        syncVolumes();
        startMusic();
      }
    });
    syncVolumes();
    const primer = audio.createBufferSource();
    primer.buffer = audio.createBuffer(1, 1, audio.sampleRate);
    primer.connect(master);
    primer.onended = () => primer.disconnect();
    primer.start();
    return audio;
  } catch {
    if (audio === ctx) stopAndReleaseContext();
    else if (audio) {
      try { void Promise.resolve(audio.close()).catch(() => {}); } catch {}
    }
    return null;
  }
}

export function syncVolumes() {
  if (!ctx || !masterGain) return;
  const s = playerData.settings;
  masterGain.gain.value = hidden() || advertisementMuted ? 0 : volume(s.masterVolume, 0.8);
  sfxGain.gain.value = s.sound === false ? 0 : volume(s.sfxVolume, 0.65);
  musicGain.gain.value = s.music === false ? 0 : volume(s.musicVolume, 0.22);
}

// Every real gesture can unlock the output. A stalled/rejected resume on an
// interrupted device gets a fresh context on a later tap, not a page reload.
export function unlockAudio() {
  if (hidden() || !enabled()) return Promise.resolve(false);
  const now = performance.now();
  if (ctx && ctx.state !== "running" &&
      ((resumeAttempt && now - resumeAttempt.at > 900) ||
       (Number.isFinite(failedAt) && now - failedAt > 250))) {
    stopAndReleaseContext();
  }
  const audio = ensureContext();
  if (!audio) return Promise.resolve(false);
  function ready() {
    if (audio !== ctx || audio.state !== "running" || hidden()) return false;
    failedAt = -Infinity;
    syncVolumes();
    startMusic();
    return true;
  }
  if (audio.state === "running") return Promise.resolve(ready());
  if (resumeAttempt?.audio === audio) return resumeAttempt.promise;
  const attempt = { audio, at: now };
  try {
    attempt.promise = Promise.resolve(audio.resume()).then(ready, () => {
      if (audio === ctx) failedAt = performance.now();
      return false;
    }).finally(() => {
      if (resumeAttempt === attempt) resumeAttempt = null;
    });
    resumeAttempt = attempt;
    return attempt.promise;
  } catch {
    failedAt = now;
    return Promise.resolve(false);
  }
}

export function playSFX(name) {
  const effect = EFFECTS[name];
  if (!ctx || ctx.state !== "running" || hidden() || !effect ||
      sfxGain.gain.value <= 0 || masterGain.gain.value <= 0) return false;
  const [cooldown, voices] = effect;
  const now = performance.now();
  if (now - (lastSfx.get(name) ?? -Infinity) < cooldown) return false;
  const start = ctx.currentTime;
  try {
    for (const voice of voices) playVoice(ctx, sfxGain, voice, start);
  } catch {
    // An interrupted output device must never abort the combat step.
    return false;
  }
  lastSfx.set(name, now);
  return true;
}

function wantsMusic() {
  return ctx?.state === "running" && !hidden() && !advertisementMuted && playerData.settings.music !== false;
}

export function isAdvertisementMuted() { return advertisementMuted; }
export function setAdvertisementMuted(value) {
  advertisementMuted = value === true;
  if (advertisementMuted) stopMusic();
  syncVolumes();
  if (!advertisementMuted) startMusic();
}

function playScore() {
  if (!wantsMusic() || !score || musicSource) return;
  let source;
  try {
    source = ctx.createBufferSource();
    source.buffer = score;
    source.loop = true;
    source.connect(musicGain);
    musicStartedAt = ctx.currentTime;
    musicOffset %= score.duration;
    source.start(musicStartedAt, musicOffset);
    musicSource = source;
    source.onended = () => {
      if (musicSource === source) musicSource = null;
      try { source.disconnect(); } catch {}
    };
  } catch {
    try { source?.disconnect(); } catch {}
  }
}

export function startMusic() {
  if (!wantsMusic() || musicSource) return;
  if (score) return playScore();
  if (loadingScore) return;
  const audio = ctx;
  const pending = fetch(scoreUrl)
    .then(response => {
      if (!response.ok) throw Error("Score unavailable");
      return response.arrayBuffer();
    })
    .then(bytes => {
      if (audio !== ctx) return null;
      return audio.decodeAudioData(bytes);
    })
    .then(buffer => {
      if (audio !== ctx || !buffer) return;
      score = buffer;
      playScore();
    })
    .catch(() => { /* A later gesture can retry. SFX have no asset dependency. */ })
    .finally(() => { if (loadingScore === pending) loadingScore = null; });
  loadingScore = pending;
}

export function stopMusic() {
  const source = musicSource;
  if (!source) return;
  musicSource = null;
  if (score?.duration > 0 && ctx) {
    musicOffset = (musicOffset + Math.max(0, ctx.currentTime - musicStartedAt)) % score.duration;
  }
  try { source.stop(); } catch {}
  try { source.disconnect(); } catch {}
}

export function initSoundSystem() {
  if (initialized) return;
  initialized = true;
  try {
    const position = Number(sessionStorage.getItem("tvz_music_position"));
    if (Number.isFinite(position) && position > 0) musicOffset = position;
  } catch { /* Session storage is optional. */ }
  const unlock = event => {
    if (event.isTrusted) void unlockAudio();
  };
  for (const event of ["pointerup", "touchend", "keydown"]) {
    window.addEventListener(event, unlock, { passive: true, capture: true });
  }
  window.addEventListener("click", event => {
    if (!event.isTrusted) return;
    const button = event.target?.closest?.("button:not(:disabled)");
    void unlockAudio().then(ready => { if (ready && button) playSFX("button"); });
  }, { capture: true, passive: true });
  const park = () => {
    stopAndReleaseContext();
    storePosition();
  };
  const refresh = () => {
    if (hidden()) { park(); return; }
    // Do not create an AudioContext in a non-activated visibility event.
    // The next trusted touch creates and primes a new, unmuted output graph.
    if (ctx) syncVolumes();
  };
  document.addEventListener("visibilitychange", refresh);
  document.addEventListener("freeze", park);
  window.addEventListener("pagehide", park);
  window.addEventListener("pageshow", event => {
    if (event.persisted && ctx) park();
    refresh();
  });
  window.addEventListener("focus", refresh);
}
