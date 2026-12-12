# Activity Honor in the closed beta

This is a balance review of #6253 and the subsequent catalog changes. These are OpenSRO rules. The player guide at `/guide#honor` reads the shard's published rules and shop data. These figures describe the proposed beta settings on 2026-12-12.

## What makes a useful play session?

One active session should buy a consumable, with repeat sessions building toward a durable item. The 40-point cap is a ceiling. Budget around **7–17** for the examples below. These estimates assume events are available and the player qualifies. They are scenarios, not measurements of player income.

| Example day, including 2 for attendance | Honor | Days to 30 | Days to 60 | Days to 140 |
| --- | ---: | ---: | ---: | ---: |
| One CTF match | 7 | 5 | 9 | 20 |
| Two Forgotten World bosses | 10 | 3 | 6 | 14 |
| Five qualifying high-tier unique kills | 12 | 3 | 5 | 12 |
| One full caravan payout and quest | 17 | 2 | 4 | 9 |
| Shared daily ceiling | 40 | 1 | 2 | 4 |

Days start at zero balance and round up. Gold is separate. Attendance alone needs 15 days for a 30-point item. A regular player can maintain a four-week ticket without filling the cap every day. Reaching the cap from one escort and the matching quest made every other activity that day pay zero. The revised 10 plus 5 leaves 25 points for other activities before attendance. Job War pays at most 20 a day across runs. Its gold and job experience are unchanged.

## Earning and rank

The balance belongs to one character. Spending never lowers rank. The day resets at 04:00 UTC. On the default weekly schedule, ranking starts over Monday at 00:00 UTC and the top 50 receive buffs at 00:00 and 12:00 UTC. Job Honor is separate.

| Source | Payout | Daily limit | Weekly score |
| --- | --- | ---: | --- |
| First entry | 2 | 2 | Yes |
| Styria | 6 win, 4 draw, 3 loss | 18 | Yes |
| Battle Arena | 2 finish plus 3 for winning | 15 | Yes |
| Capture the Flag | 5 | 10 | Yes |
| Forgotten World boss | 4 | 12 | Yes |
| Qualifying unique | 1 early, 2 high-tier | 10 | No |
| Job War | 10 escort, 1 per credited thief star up to 10 a run | 20 | Yes |
| Donwhang caravan daily | 5 | Once | Yes |
| Winter mission while active | 1 | 5 | Yes |
| Fortress War | 8 participation, 20 holder bonus | Shared limit | Participation only |
| Achievement | 5, 10, 15 or 25 by tier | Once per achievement, outside total | No |

Unranked unique and holder awards still occupy daily room. A player earning 10 from uniques first has at most 30 ranked points left that day. Watch for players avoiding hunts before matches. Last-hit counts alone cannot measure qualifying contributors. See [unique eligibility and drops](NASRUN.md) and [caravan payout rules](JOB_WAR.md).

## F10 package audit

The staged data produced 1,672 packages. Of these, 1,529 use Silk and 143 use Honor. All 143 reconciled to their debit shares. The count is per package address, including repeated listings. The 16 balloon packs use Silk only with their buffs disabled. Existing options on hats, dresses and attachments stay stored but have no effect when `SRO_COSMETIC_WARDROBE` is on. The smith cannot add new ones. Flags and Spirits keep their effects.

| Package group | Listings | Honor per pack | Gold per pack, millions |
| --- | ---: | --- | --- |
| Attack and Fellow pets | 22 | 30 | 84 |
| Pickup pets, mounts and transports | 69 | 15 | 42 |
| Gold and Silver time, one day or four weeks | 4 | 3, 5, 50, 100 | — |
| Skill time, one day or four weeks | 4 | 2, 3, 30, 60 | — |
| Premium Silver, Gold, Plus and Expert | 4 | 60, 100, 140, 80 | — |
| Gacha Card | 1 | 8 | — |
| EXP and skill EXP boosters | 6 | 6, 12, 24 | — |
| Eleven Instant or Reverse Return Scrolls | 2 | 11 | — |
| D9 Immortal and Astral | 2 | 4, 6 | 12.5, 25 |
| Armor gender tools, single or five | 8 | 5–25 | — |
| HP and MP packs | 8 | 2, 5, 9, 14 | 5.25, 13.356, 23.856, 39.123 |
| Bolt and quiver | 2 | 2 | 3.801 |
| Warehouse and inventory expansion | 2 | 33, 43 | 90.678, 119.301 |
| Pet extension and growth | 3 | 1, 9, 1 | 2.373, 22.89, 0.945 |
| Rondo, restoration potions and repair hammers | 3 | 1, 5, 3 | 2.373, 13.356, 6.678 |
| Summon scrolls | 3 | 6 or 11 | 14.301 or 28.623 |

F10 Honor purchases bind to the buyer. Check the combined pack quantity against the daily three-card and two-booster-use limits. Unpriced power bundles and over-limit packs stay off sale. The 21 million gold per hour setting is a price reference, not a promise of earnings. The two pet tiers represent four and two reference hours. Inventory space is the priciest permanent convenience here. Check first purchases by new characters before raising any price.

The storage keeper keeps the 60-Honor A-grade Spirit guarantee. Individual qualifying kills already give a 10% or 20% roll. Sabakun's Jewel rolls at 90%, so a guaranteed copy costs 5 instead of 20. Seven days of upkeep costs 2 Honor or 5 million gold. The gold alternative is about 14 minutes at the reference rate. The skin change scroll starts at 150 Honor plus 147 million gold and rises to 300 and 450 Honor on subsequent purchases.

## First seven active days

Compare distinct earners and median daily earnings by source, the fraction reaching 40, time to first purchase, gold shortfalls and spending by category. Separate attendance-only characters. Compare hunters and thieves, watch whether the same accounts dominate unique credit, and count unranked credits before ranked cap clipping. If attendance is the only dependable progress outside scheduled windows, prioritize a repeatable level-appropriate solo objective before raising rewards for attendance or rare spawns. The live Honor ledger was empty before rollout, so satisfaction and real farm times remain unmeasured.
