# Zombie death animation v2 (48 cels)

The existing 20-cel atlas is retained for compatibility. The extended bake uses the actual neutral, flight and painted landing art; it adds continuous recoil / acceleration, weighted knee collapse, independent wing fold and rotor spin-down, a gradual transition to the landing silhouette, contact compression, rebound, skid, dust, sparks, droplets and motor smoke. It writes 28 WebP atlases (8×6, 176×176 per cell, contact at frame 30), plus the generated availability flag. It validates nonempty cels and distinct falling frames. No gameplay, reward, HP, timer, save or autoplay code changes.

To bake: `npm ci`, `npx playwright install chromium`, `node devtools/bake-zombie-deaths.mjs`. Commit all 28 generated WebP files and `scr/render/zombieDeathAssets.js` together. Run `npm test`, `npm run build`, and `npm run test:e2e` (Chromium and WebKit) before merging. No 48-cel claim is valid until the generated flag is true and the files are present. Existing assets remain valid when the new format is not published or fails to decode.

## Art reference from PR #33

[Breakdown poses, both skins](art/zombie-deaths-48f-breakdown-poses.png) is the original unmodified concept image from PR #33. It is preserved for future art revisions, not loaded by the game or used as a sprite atlas. The 28 production atlases in this branch are generated independently from the original in-game pose, movement and landing art. This keeps the concept separate from the 8×6 runtime contract.

48-frame clips play at 28–48 fps according to the enemy, with a 0.22s fade, so they finish in under 2s of simulation time. Killing a zombie immediately removes it from combat and credits the existing reward path. The visible tail can continue during the 3-second autoplay preview; no new timers, kill events or save fields are introduced.
