# Activity Honor in the closed beta

These examples use the beta shard profile in [shard-settings.json](../../apps/server/config/shard-settings.json). The public guide reads published rules and shop data. Capture the Flag pays 5 in every bracket. This profile does not configure an extra high-bracket award.

## What makes a useful play session?

These examples assume that events are available and the player qualifies. They estimate progress from zero balance, with gold costs separate. One character earns at most 40 a day, and within that 20 from unique kills, 20 from the Survival Arena and 10 from trade deliveries (SRO_ACTIVITY_HONOR_CAPS). Achievements count toward no limit.

| Example day, including 2 for attendance | Honor | Days to 30 | Days to 60 | Days to 70 |
| --- | ---: | ---: | ---: | ---: |
| One CTF match | 7 | 5 | 9 | 10 |
| One Survival Arena run below level 80 | 12 | 3 | 5 | 6 |
| Two Forgotten World bosses | 10 | 3 | 6 | 7 |
| Five qualifying high-tier unique kills | 22 | 2 | 3 | 4 |
| One full caravan payout and quest | 17 | 2 | 4 | 5 |
| Two contested deliveries and three ranked wins | 12 | 3 | 5 | 6 |

Attendance alone needs 15 days for a 30-point item. The daily F10 counter resets without removing any unspent balance. Shop purchase limits still apply.

## Earning and rank

The balance belongs to one character. Spending never lowers rank. The day resets at 04:00 UTC. On the default weekly schedule, ranking starts over Monday at 00:00 UTC and the top 50 receive buffs at 00:00 and 12:00 UTC. Job Honor is separate.

| Source | Payout | Frequency | Weekly score |
| --- | --- | ---: | --- |
| First entry | 2 | Once a day | Yes |
| Styria | 6 win, 4 draw, 3 loss | Per qualifying result | Yes |
| Battle Arena | 2 finish plus 3 for winning | Per qualifying result | Yes |
| Capture the Flag | 5 in all brackets | Per qualifying result | Yes |
| Survival Arena | 10, or 20 at level 80 or above | Per finished run with a kill (three entries a day) | Yes |
| Forgotten World boss | 4 | Per qualifying result | Yes |
| Qualifying unique | 10 early, 20 high-tier | Per qualifying result | No |
| Job War | 10 escort, 1 per credited thief star up to 10 a run | Per qualifying result | Yes |
| Donwhang caravan daily | 5 | Once | Yes |
| So-ok winter exchange | 1 per 50 Snowflakes | Every five gifts, with progress saved per character for the event | No |
| Fortress War | 8 participation, 20 holder bonus | Per qualifying result | Participation only |
| Achievement | 5, 10, 15 or 25 by tier | Once per achievement | No |
| Contested delivery, escort or stolen sale | 2 | Per qualifying run | No |
| Academy Guardian (`SRO_ACADEMY_REWARD`, off by default) | 5 | When a student who joined at level 30 or below reaches level 90 as a member; once per student, three students a week | No |
| Foreign trade delivery | 1 per 10,000,000 gold of cargo | Up to 10 a day | No |
| Ranked PvP | 2 win, 1 loss | Per qualifying match | No |

Every qualifying run or rematch can pay against the same rival. Job Honor rank limits and repeat penalties stay separate. See [unique eligibility and drops](NASRUN.md) and [caravan payout rules](JOB_WAR.md).

- Traders and thieves must sell enough for 50 raw sale points before Job Honor rank limits and theft decay. A trader or their transport must take 5,000 damage from an opposing thief. A hunter earns on delivery after dealing 5,000 damage to a thief attacking the caravan. A kill alone earns no Activity Honor.
- A player thief earns 2 spendable points at the Den for a qualifying haul captured from a player or registered AI trader, including a parley addressed to that thief. The threshold is 50 sale points before Job Honor rank limits (normally 250,000 in cargo base value). Split sales count together. The sale receipt shows progress. Goods from your own account or hire, scavenged goods and unverified aliases do not qualify. A hired AI thief earns Job Honor for its hirer under separate rules.
- A ranked fighter needs 5,000 combined damage and effective healing over at least two active rounds. Only healing a teammate who has already hit a rival this round counts. Each team needs an active attacker. Queuing, forfeiting, fighting your own account and void matches give no bonus.

## F10 package audit

Instant and Reverse Return use regular Silk checkout, including point contributions and normal binding. Eleven cost 10 and 14 Silk respectively. Buy up to five packs per checkout with no purchase timer. The job restriction on using Reverse remains. The basic four-week Monkey costs 100 Silk. Starter Silk works immediately, and checkout spends any Earned Silk first. The pickup renewal costs 50 Earned Silk only. Neither accepts points. Both bind to the buyer and have independent 28-day timers per character. The 16 balloon packs use Silk only with their buffs disabled. The beta sets SRO_COSMETIC_WARDROBE to off. Unequip an avatar hat, dress or attachment to add an assigned blue at the blacksmith for no gold or materials. Old options take effect again when worn, including applicable alchemy bonuses. The item determines the slot limit. Flags and Spirits keep their separate rules. Cosmetic-only shards can turn the switch on to suppress both the smith service and the options without erasing them.

SRO_BETA_STYLE_SHOP brings the character skin change scroll to F10 for 150 Silk. Spin, Star Shower and Cross Star cost 2 Silk each. These purchases are character-bound even on a shard that permits trading earned Silk goods. Regular and earned Silk work. Gift Silk and points do not. The starter copy, same-race restriction and 30-day wait between changes of sex keep their existing rules.

The same switch lets players use Spin and Spray fireworks when the original item table sets their CanUse flag to zero. This also covers copies already in a bag. Spray stays out of the shop. With the switch off, both items follow the original table.

SRO_MALL_SILK_PETS (off by default, and off on the beta) lists the pets, mounts and trade haulers below a second time, for Silk. The honor and gold listing stays. A pickup pet costs 500 Silk, an attack or Fellow pet 1,000, and a mount scroll 75. A hauler costs 5, 15, 50 or 75, following its tier in the table. A Silk copy is always account-bound, even when Earned Silk pays for it. The Monkey and the Snowman keep their one price. The setting needs SRO_HONOR_EARN_GOODS.

SRO_TRANSPORT_SHOP_TIERS applies to the 21 trade haulers in the table below. The base gold amount scales with the configured gold sink hour. Stables, riding animals and the scheduled caravan are separate. Check the level requirement before buying.

| Package group | Listings | Honor per pack | Gold per pack, millions |
| --- | ---: | --- | --- |
| Attack and Fellow pets | 22 | 30 | 84 |
| Other pickup pets and riding mounts | 46 | 15 | 42 |
| Donkey, Kunlun ox and second dragon horse | 3 | 0 | 2.1 |
| Other ordinary haulers, including the original Behemoth and Lizard | 5 | 0 | 5.25 |
| Faster and level-scaling haulers | 7 | 2 | 10.5 |
| High-HP later haulers, including the War Elephant | 6 | 3 | 15.75 |
| Gold and Silver time, one day or four weeks | 4 | 2, 3, 25, 50 | — |
| Skill time, one day or four weeks | 4 | 1, 2, 15, 30 | — |
| Premium Silver, Gold, Plus and Expert | 4 | 30, 50, 70, 40 | — |
| Gacha Card | 1 | 8 | — |
| EXP and skill EXP boosters | 6 | 6, 12, 24 | — |
| Snowman pickup | 1 | 60 | 0 |
| Winter Wraith helm, attachment and outfit | 6 | 60, 120, 200 | 0 |
| D9 Immortal and Astral | 2 | 4, 6 | 12.5, 25 |
| Armor gender tools, single or five | 8 | 5–25 | — |
| HP and MP packs | 8 | 0 | 5.25, 13.356, 23.856, 39.123 |
| Bolt and quiver | 2 | 0 | 3.801 |
| Warehouse expansion | 1 | 0 first, 33 second per account | 90.678 |
| Inventory expansion | 1 | 0 once per character | 119.301 |
| Other pet supplies | 2 | 1 | 2.373 or 0.945 |
| Rondo, restoration potions and repair hammers | 3 | 1, 5, 0 | 2.373, 13.356, 6.678 |
| Summon scrolls | 3 | 6 or 11 | 14.301 or 28.623 |

### Bound purchases and storage

With Activity Honor enabled, an ordinary merchant offers permanent disposal for eligible bound supplies and plain gear. Choose the quantity and confirm the item. The merchant gives zero gold, no buyback and no refund. Purchase timers and receipts stay intact. Retiring a companion also requires typing 'RETIRE'. Dismiss it first. Only empty level-one pets without experience, training or gear qualify. Quest items, active services and currencies remain protected.

The same disposal covers an unbound item that can be neither sold nor dropped, such as the two EXP helpers a new character starts with. Quest items, rentals and scrolls holding a pet stay out.

Personal storage accepts eligible bound items. A gold lock reserves a slot for its character. A red lock means another character must retrieve it. Withdraw character-locked items before deleting that character. New gold-only packs of 1,000 potions, 10,000 arrows or bolts and 11 repair hammers use a teal account lock. Other characters on that account can withdraw them. Existing stacks and expansions keep their binding. No bound purchases enter guild storage, trade or ground drops.

The change requires protocol 30 and an offline store upgrade to schema 93. Back up the authority before maintenance. Rolling back to schema 90 requires restoring the matching backup.

F10 Honor purchases bind to the buyer. Check the combined pack quantity against the daily three-card and two-booster-use limits. Unpriced power bundles and over-limit packs stay off sale. The 21 million gold per hour setting is a price reference, not a promise of earnings. The two pet tiers represent four and two reference hours. Inventory space is the priciest permanent convenience here. Check first purchases by new characters before raising any price.

The storage keeper keeps the 60-Honor A-grade Spirit guarantee. S grade has no normal acquisition route. Sabakun's Jewel increases plus level within a grade. Individual qualifying kills already give a 10% or 20% roll. Sabakun's Jewel rolls at 90%, so a guaranteed copy costs 5 instead of 20. Seven days of upkeep costs 2 Honor or 5 million gold. The gold alternative is about 14 minutes at the reference rate. Without the optional style shop, the earned skin change scroll starts at 150 Honor plus 147 million gold and rises to 300 and 450 Honor on subsequent purchases.

## First seven active days

Compare distinct earners, median earnings by source, time to first purchase and gold shortfalls. Separate attendance-only characters. Review repeated rival pairs, unusually short matches, concentrated Unique credit, and supply of Gacha Cards before adjusting prices.

### Read-only first-week report

Run `python3 scripts/analysis/honor_week.py /path/to/authority/state.db --division global-official --start YYYY-MM-DD` on the shard host after seven complete Honor days. Pick the first 04:00 UTC reset after rollout. Omitting the date selects the last seven complete days. Use `--current` to smoke-test a partial day. Test with `python -m unittest scripts.analysis.test_honor_week` at the repository root.

The report needs the database and its sibling `honor-observations` directory. GameWorld writes private minute summaries there while Activity Honor is on. The beta session clock supplies connected time once per account, including accounts at the Silk bank cap. Active means an action within ten minutes. Present means active with recent manual-input evidence within three minutes on a non-hunting session. Both are estimates. Simultaneous sessions share the clock. A short session between samples can be missed. The report requires one minute for the active and present cohorts. Per-hour comparisons require an hour. Use the daily entries for daily percentiles. The period entry totals the entire window.

1. Check coverage first. Review gaps, missing account credit, unmatched accounts, malformed lines, unknown items and wallet discontinuities. The ledger records money. Observations are best effort and can lose the current minute on a crash. After a normal restart, new samples append to the existing file. Never infer zero earners from a missing session feed.
2. Compare percentiles including zero earners with the distribution among earners. Account totals pool alts for analysis only. Character balances pay the price. Separate one-time achievements, weekly score, shop spending, GM changes and records lacking an account. Net equals gross credits minus spending.
3. For each prospective price, use the same-character gross income from zero. The 24-hour and 48-hour denominators include only characters with that much follow-up since their first observed credit in the window. Prior balances and intervening purchases are ignored. Compare all sources, income without achievements and PvP-event income alone. These are affordability scenarios. The share among all active players will differ.
4. Review the top five accounts' share of each source, role breakdown, boss credits, and repeated payments against a single rival. Team matches use one qualifying opposing account as a proxy. Repeated matches are allowed. A high count alone establishes no abuse. Attempt counters describe requests and eligibility decisions. A split sale can contribute multiple attempts, and a client-side refusal never reaches the server.
5. Check the existing shop's item sales and shortfalls before changing prices. Historic slot-only purchases stay unidentified. The report emits aggregates only. Treat the underlying files as private. Session keys are pseudonymous and the observation files rotate after 21 days. Keep raw copies out of issues, chats and pull requests.
