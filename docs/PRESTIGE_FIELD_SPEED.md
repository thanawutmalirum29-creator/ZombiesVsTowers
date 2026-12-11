# Prestige field speed

Existing Prestige eligibility is the highest wave reached in the current campaign run, at least 100, while not in an active battle. Rebirth returns deployed towers/modules to inventory, resets wave and money to 1 and 100, and retains the pre-existing permanent money bonus and lifetime progression. No rewards, gacha odds, or cost formulas are changed.

The first rebirth earns a permanent choice of 1x or 2x field simulation. Further rebirths do not raise the speed cap. A single header button is available in both campaign and challenge fields, including briefings and practice. The choice is a client setting; its permission always comes from the authoritative campaign Prestige level. Older saves with Prestige already earned get the same permission. Changing settings does not change the challenge or campaign row.

Simulation consumes fixed 1/60s ticks; movement, attacks, cooldowns, rebuilding, projectile movement, spawns and field animation are accelerated together. The heartbeat, play time, timed challenge deadlines and score calculation, login and quest clocks, menus, and three-second auto-play briefing continue in real time. At 2x, an identical number of simulation ticks takes half as much real time, so a player may legitimately finish a challenge faster; its timer is not accelerated or adjusted. The legacy developer mode has been removed from the playable game and production build.

## Local speed-tampering guard

The reviewed GameGuardian Lua finder targets native game-engine memory patterns; it does not itself apply edits. This browser game does not use the same Unity timing layout. Still, all browser-side code and saves are user-controlled, so this is defense in depth, not proof of cheat resistance. No bans, invasive process scans, forced clock changes or destructive save resets.

- Entitlement is established from the campaign state when it is applied, not from a writable UI profile field. Normalize invalid Prestige values and accept only finite integral earned levels. The stored 1x/2x preference cannot grant entitlement.
- The live simulation reads only the permitted 1x/2x value, not a developer multiplier. Reject nonfinite elapsed values, discard out-of-range accumulator state and limit a frame to twelve fixed combat steps. The frame loop is started only once.
- Capture browser monotonic and wall clock functions; use a capped elapsed-time budget limited by both readings. The RAF timestamp is not trusted as a time source. A single accelerated clock cannot supply additional combat time, preview time or heartbeat time. Reanchor on pause, clock discontinuity or field transition. Timer rounding and ordinary lag are not cheating evidence.
- Both clocks, campaign saves, module functions and the underlying process remain controllable on a compromised client. For trustworthy online competition, move progression, entitlement, simulation or verifiable replay validation, rewards and leaderboard timing to a server with server-side clocks. Local checks cannot substitute for that trust boundary. Current leaderboard data is local and unverified.

## Removed legacy developer mode

The three retired browser modules (developer state, developer tools and the in-game debug console) are deleted, including the old debug URL entry point. Tower damage and destruction always follow ordinary combat rules. Enemies outside an issued wave receive visual death effects only, not currency, EXP or kill credit. No instant-clear helper is exposed by the controller. The build checks all runtime scripts and the entry point for retired modules/controls before copying files. Existing test-only fixtures now use isolated browser inputs and ordinary settlement/visibility behavior; offline balancing and artwork tools remain outside the published game. This removes a built-in shortcut, not the general ability of an attacker controlling a browser to modify its JavaScript or save. No save schema changes or resets are required for this removal.
