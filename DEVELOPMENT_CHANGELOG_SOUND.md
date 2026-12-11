# TowerVSZombie — Sound & Music Phase 1.0

## Scope
Implemented the next roadmap item: Sound & Music. This phase uses Web Audio API generated tones so the project does not ship copyrighted or unlicensed audio assets.

## Added
- `scr/systems/soundSystem.js`
  - server-independent client audio manager
  - SFX volume, music volume and master volume
  - sound/music toggles
  - browser autoplay-safe activation on first pointer/keyboard interaction
  - SFX rate limiting to avoid audio spam from high fire-rate towers
  - lightweight looping procedural background music
- `assets/sound.css`
  - settings range controls
- Settings now expose:
  - เปิดเสียงเอฟเฟกต์
  - เปิดเพลงประกอบ
  - เสียงรวม
  - เอฟเฟกต์
  - เพลง
- Audio events connected to:
  - tower firing
  - bullet hit / zombie death
  - tower destruction
  - tower upgrade
  - evolve success
  - gacha success/failure
  - wave start/failure
  - boss spawn/death

## Compatibility
Existing `settings.sound` remains supported. Missing new settings are filled by `ensurePlayerDataShape()`.

## Validation
- `node --check` passed for every JavaScript file under `scr/`.
- No external audio dependency was introduced.
