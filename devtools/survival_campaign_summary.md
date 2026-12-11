# Historical S2 continuous fresh-account validation

This report and `survival_campaign_results.json` describe the S2 release before independent gacha removed the first-Healer swap. The two `independent_gacha_*_results.json` files cover the subsequent four-outcome diamond pool. Historical results for the six-outcome pool with both relays, before direct recruitment was removed and coin bundles discounted, are in [the gacha design report](../docs/GACHA_REDESIGN_TH.md). Current results must be regenerated with the integrated policy.

Eight fresh accounts (seeds1–8) each cleared campaign waves1–35 on the first attempt: 280 actual combat runs, zero all-down losses and zero observation cutoffs. This is one scripted buying and placement policy, not a claim that every novice strategy wins or that later account progression is balanced.

## Account and combat conditions

- Actual production API creates three Normal copies and100gold; every additional copy, evolution, level and module is bought or earned through that API. No unowned maxed loadouts, daily rewards, achievement claims, external gifts or stress-envelope bonuses.
- Canonical fixed1/60-second combat and all-down loss. Full repair/reset in preparation after each wave, matching the new client flow. The300-second tool horizon censors unfinished fights; it is not a gameplay deadline.
- First clear15 grants one Healer, deployed from wave16 in all eight accounts. First clear35 grants the second copy. The deployed Healers remained level1 through35, so the result demonstrates useful access without a free fully upgraded support.
- Planned spending and both wallets are recorded before preparation, after preparation and after combat in the JSON. No negative balances occurred.
- The buying policy chooses the existing optional first-diamond Healer swap, so the first40-gem draw after clear20 produces a Cannon. Premium stronger variants remain wave-gated by the actual banner catalog.

## Milestones

| Wave cleared | Wave fight time range | Cumulative combat time range | Guaranteed Healer grant |
|---:|---:|---:|---:|
| 10 | 29.05–50.97s | 116.52–140.77s | 0 |
| 15 | 11.78–14.18s | 180.82–204.72s | 1 |
| 20 | 28.75–63.15s | 285.95–335.25s | 0 |
| 30 | 31.98–48.57s | 484.57–556.98s | 0 |
| 35 | 23.50–34.65s | 620.13–703.85s | 1 |

Cumulative values count simulation combat only. They exclude human planning, menus, pauses, animation presentation overhead and reading; they are not promised real-player acquisition times. Early tutorial boss values already present in the ECON-B branch were retained (wave10 HP900/damage20; wave20 HP1450/damage23).

## Affordable One Tower first level

Two additional16-seed cases used actual challenge enemy groups and the arena starting100gold. Neither used a Healer or equipment.

| Owned tower path | Campaign spend before entry | Arena upgrade spend | Starting tower level | First-level clears | Mean fight time |
|---|---:|---:|---:|---:|---:|
| normal | 0 | 100 | 10 | 16/16 | 15.93s |
| soldier | 90 | 93 | 3 | 16/16 | 15.56s |

The Normal route uses a copy already owned on a new account. The Soldier route recruits a copy with90campaign gold before entering, then pays93of the arena100gold for two upgrades. This shows a legal early path with the new first-death loss rule; it does not validate every One Tower level, other challenges or every selected tower.

## Reproduction

The original campaign run used `node devtools/campaign_trials.js 1 8 35 3` at commit `bfc970d7971b3f5955be9c529248727db46b83c1`. The current script uses independent draws and writes a separately named result by default. One Tower remains reproducible with `node devtools/one_tower_campaign_check.mjs`. Both tools use isolated in-memory storage. No production saves are read or overwritten.
