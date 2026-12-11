# Game-first UI / UX and graphics audit — Zombies vs Towers
Scope: web game, campaign and challenge, Deadgrid Arcade identity. Review base: `80153ca6f6e9c25dc61c6eced280b3e8724e0552`, including the ongoing field layout PR #38. This document records implementation and acceptance checks, not a claim that pending browser CI has passed.

## Audit and design direction
- Retain the logical 400 × 775 board, simulation coordinates, actual map artwork, original tower/zombie sprites, skins, portrait/attack/death animations, color and icon language. The field loader already waits for decoded map artwork before first paint, offers a playable fallback on an asset failure, and the startup retry handles required manifest errors. Existing responsive profile, supply, inventory, settings, mission, wardrobe, reward and tower dialogs have safe-area sizing and dedicated scrolling.
- The old slot picker and quick-build action duplicated the map. PR #38 removes both and supplies keyboard targets at the real cells; the starter squad remains a distinct multi-tower action. Retain the shared CSS radio picker, radio/checkbox/slider semantics, real data and save rules. Native game selects and browser confirmations are guarded by the build.
- The old field grid had content-sized header/tracks in several breakpoints, and its view entrance translated the entire game. Define stable viewport-dependent header, side rail and dock tracks, bounded HUD readouts; fade the battlefield without translation. Roster, advice, rewards and nested menus do not allocate additional field geometry. Only a viewport resize/rotation may resize the board.
- Use the existing theme tokens for consistent focus, touch feedback and selection; preserve keyboard accessibility and platform forced-colors. Dragging the board is not a tap. Do not add invented art, a replacement UI framework, gameplay changes or new currencies.
- The existing shared preview clock draws only intersecting canvases, but dialogs below the top layer can still intersect. Suspend their frames while inert or hidden, restart when interactive again; retain reduced-motion still previews, late-art updates and existing fallbacks. Preserve roster nodes if the actual enemy counts/types/skins are unchanged. Suppress optional render-only camera shake when reduced motion is requested.
- Explicit boot loading text and aria-busy; existing boot failure/retry and decoded-first-field paths remain.

## Acceptance and evidence
| Criterion | Verification |
| --- | --- |
| Stable x/y/width/height and 400:775 ratio | layout.spec.js checks canvas/stage/loot/keyboard geometry through preparation, combat, reward, defeat, auto briefing, dialogs and rotations. Added tablet portrait and desktop menu tests. |
| Touch, keyboard and responsive controls | Actual map coordinate clicks, drag cancellation, touch tap, keyboard activation, one-tower cap, viewport bounds, no root scroll. |
| Theme and component consistency | Shared focus rules, CSS selectors, in-game confirmation, input states, existing modal stack and native-control build audit; settings backup cancellation and acceptance tests. |
| Real graphics / loading | Existing unit-art, zombie attack/death, map load and fallback tests; add startup busy-state and visible-preview scheduling tests. No changes to asset files or logical canvas resolution. |
| Performance | Avoid repeated roster creation and obscured animation frames; no new dependencies. Browser test observes draw counts before/during/after modal; no claim of measured FPS improvement on physical hardware. |
| Existing systems | Full unit/combat regression, existing browser journeys and Cloudflare dry run. No economy, save-schema, spawning, timing, upgrade or challenge rules changed in this audit. |

## Verification gate and limits
The PR remains open until the exact head's unit/combat, build, deployment validation and Chromium/WebKit end-to-end checks pass. Browser CI is the execution environment; local interactive browser and physical device testing are not available in this session. Visual acceptance on real phones/tablets and profiling on low-end hardware still require verification. Language remains Thai as implemented in this game; no new locale or unrelated screen is introduced.

### Follow-up from the prior UI revision
CI 48523087108 (156/174 browser cases passed) exposed a real obsolete challenge focus target and map-coordinate test helpers reading the canvas while hidden. Repaired challenge focus to target a real cell or the field return button. The test helper now waits for visible geometry, without bypassing pointer input or weakening assertions. Added build protection against reintroducing the removed slot IDs. The field reveal no longer translates the board. Latest head must be tested again.

### Navigation animation regression
CI 48525576605: 136/136 unit tests and build/deployment validation passed; 177/180 browser tests passed. All three failures were the same navigation animation regression (desktop, mobile, iPad): restricting the former main-view animation to #baseView also excluded the standalone profile. Restore enterGameView for the lobby and standalone profile only. Keep fieldReveal opacity-only and preserve reduced-motion behavior. Existing browser assertions remain unchanged; the new head must pass the full suite before merge.
