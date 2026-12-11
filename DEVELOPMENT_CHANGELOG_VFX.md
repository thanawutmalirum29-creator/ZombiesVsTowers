# TowerVSZombie — VFX Phase 1.0

Version: 1.4.0

## Added
- Lightweight Canvas VFX system (`scr/systems/vfxSystem.js`)
- Hit particles and impact rings
- Critical-hit emphasis and subtle screen shake
- Zombie death burst; stronger Boss death burst
- Tower muzzle flash
- Chain-lightning impact ring
- Tower destruction particles/ring/shake
- Hard particle/ring caps for mobile performance
- No external VFX assets or dependencies

## Integration
- Game loop updates/draws VFX once per frame
- Bullet hit/death events trigger VFX
- Tower fire/destroy events trigger VFX
- Zombie death events trigger VFX

## Safety / Performance
- Maximum particles: 220
- Maximum rings: 36
- Screen shake is capped and decays quickly
- VFX can be disabled through `setVFXEnabled(false)` for future Reduced Motion / low-end mode integration

## Validation
- ES module syntax checked with Node
- Package version bumped to 1.4.0
