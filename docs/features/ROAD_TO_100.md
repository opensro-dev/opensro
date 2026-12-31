# Road to 100

**Off on the beta server.** Levels 90 through 100 retain the current rate of 20,160 same-level monster equivalents per level. This document describes the optional trial.

## Skill Points on the beta shard

From level 90, `SRO_BETA_HUNT_SKILL_FLOOR=20` sets a minimum total multiplier on hunting Skill EXP. A sample of 100 base Skill EXP earns 2,000 Skill EXP, or 5 SP. Larger rewards and bonuses scale proportionally. Party members earn their share and any Fellow savings come out of the scaled award. Higher configured rates still win. Quest rewards, character EXP and fixed awards keep their own rules.

Type `/sp` in All chat for a private balance, mastery gap, progress toward the next SP and a rate comparison. The command requires beta growth. The floor defaults to zero on other shards and has no effect with beta growth disabled.

When enabled, Dasra in Hotan offers a new chapter at each level from 90 to 99. Take a chapter before leaving. Hunt the listed monsters with friends who hold it, or help a Behemoth caravan reach its destination. A player thief can also finish a chapter by selling stolen cargo from that event. Return to Dasra to collect.

A chapter pays once per character. There is no streak to maintain, no purchase and no daily expiry. Older chapters remain available through 99. Each amount is fixed to the chapter's level, so saving the first chapter until 99 still pays the level 90 amount. New offers stop at 100. At cap, normal XP clamping still applies to an open contract.

## The decision

At the current beta settings the base cost of a level rose from about 52.59 same-level monster equivalents at 89 to 20,160 at 90. That 383-fold jump came from the settings. It cannot tell us why a particular player left. Players who prefer long hunts can still progress through kills alone. A group can now work toward a shared, finite target in the same world as established characters.

| From | Current cost | Proposed cost | Target | Floor | Count |
| ---: | ---: | ---: | --- | --- | ---: |
| 90 | 20,160 | 96 | Flying Bug | B3 | 12 |
| 91 | 20,160 | 170 | Gyo Bug | B3 | 16 |
| 92 | 20,160 | 300 | Uiseon Sarin | B3 | 20 |
| 93 | 20,160 | 525 | Geuksa | B3 | 24 |
| 94 | 20,160 | 900 | Frost Serpent Beast | B3 | 30 |
| 95 | 20,160 | 1,500 | Hwasa | B3 | 36 |
| 96 | 20,160 | 2,400 | Wind Serpent Beast | B4 | 42 |
| 97 | 20,160 | 3,300 | Yohwa Sarin | B4 | 48 |
| 98 | 20,160 | 4,200 | Sarin Yeom | B4 | 54 |
| 99 | 20,160 | 5,100 | Flame Serpent Beast | B4 | 60 |

The count is the hunt objective. Cost is a model of unboosted solo hunting using the level table. Party bonuses, gap, premium, monster type, travel and camp contention change observed progress. Other spawns of the same monster also count. No region restriction is applied to credit.

- Hunting alone falls from 201,600 to 18,491 equivalents, about a 91% reduction. At 600 equivalents an hour that would take 30.8 hours. This is a sensitivity example. No observed completion time is claimed.
- Turning every chapter in at its own level supplies 40% of each bar. Roughly 11,095 equivalents remain, including the kills made while doing the chapters. Late turn-ins, spillover and rounding change this. The target for a short session is a complete chapter.
- The upper band ends at 6,000 at level 100 for continued skill training. There is no level 101 unlock. The beta extra skill EXP factor is applied after the level rate. Companion pace also follows hunting. Track both when assessing the change.
- Each fixed reward uses floor(2 × required EXP / 5) and floor(80 × required EXP / same-level EXP basis) skill EXP. This replaces the zero-gap training from the skipped 40% at 100 skill EXP per equivalent with the beta factor of two. It deliberately ignores individual boosts. It can favor a large mastery gap. Review SP by gap as well as by level.
- A trial operator can copy the current SRO_BETA_GROWTH_BANDS to SRO_BETA_QUEST_BANDS before setting SRO_BETA_GROWTH_BANDS to `1-59:pace,60-69:1639,70-79:1215,80-89:748,90-91:kills=96..170,92-93:kills=300..525,94-95:kills=900..1500,96-100:kills=2400..6000`. Without that override they follow general growth. Changing the rate of hunting alone must never silently reprice an inventory of ready quests.

## Authority and failure cases

The [quest table](../../apps/server/internal/game/quest/dailyquests/daily-quests.json) supplies server definitions, staged client text, hunt hints and journal rewards. This reuses the ordinary quest log and completion history. Nearby party holders share eligible kills. Each still needs to accept and turn in the contract.

Only the first credited hunter base or thief sale of a game day can finish one active chapter, in journal order. It runs inside the existing payout transaction after duplicate rejection. A hunter kill, later sale, previously credited run or joining the event alone gives no chapter. The player still has the hunt option. No new gold, Honor, transferable item or kill bounty is minted. The ordinary event reward is unchanged. Measure whether players avoid contesting a sale or use a cooperating alt. A finite reward limits the upside but does not prove a player was present.

## What this experiment can answer

| Decision | In this draft | What would warrant another change |
| --- | --- | --- |
| P01 · Reliable outcomes | Fail boot on missing required rows. Refuse an inconsistent public catalogue. Correct CTF examples. | Trace an accepted chapter through reconnect, turn-in and a forced retry. Stop on any duplicate or lost reward. |
| P02 · Progression | Smooth the 90 boundary and add ten one-time goals. | Compare time to 91, 95 and 100 plus activity after cap. A faster exit from the game would count against the change. |
| P03 · Training | Keep existing builds and mastery limits. Check skill affordability with the real level table. | Compare unused SP, retraining and interrupted skill plans before changing mastery budgets. |
| P04 · Parties | Share credit at established camps. | Track empty time and party contention on B3 and B4 before adding monsters. |
| P05 · Event participation | Feed an existing event without splitting queues. | Compare signups, actual starts and completion by time zone, including zero-start windows. |
| P06 · Trade risk | Reward both existing caravan roles through settlement. | Compare net trader returns including losses and escort costs. Inspect repeated counterparties before adding payouts. |
| P07 · Earned resale | Keep current ownership and transfer rules. | Demand a complete grant, split, settlement and refund history before expanding eligibility. |
| P08 · Equipment | Keep drop and enhancement rules fixed. | Watch entry gear cost in median farming hours and failed upgrades by tier before testing any guaranteed path. |
| P09 · Automation and money | Same route for all accounts. No paid unlock or presence detector. | Publish rules before any enforcement change. Distinguish concurrent sessions from active people. |
| P10 · Competitive play | Keep earned gear in the world. | Trial a normalized existing queue separately only with enough match volume to assess class and gear effects. |
| P11 · Prestige | Preserve character progress. | Measure repeat participation after the last chapter before testing a reversible season of recognition. |
| P12 · Experiments | No new currency, shard or borrowed inventory. | Trial a short loaned caravan run only after proving that nothing can escape on transfer, crash or relog. |

## Staging and rollback

1. Build with the later manager layer, the level 100 profile, daily managers and daily quests. Set SRO_ROAD_TO_100 on for the candidate. The default is off. Keep the same server, variant, browser assets and catalogue throughout verification.
2. On two connected clients check offers at 89, 90, 99 and 100, a shared kill, an out-of-range player, abandon and reaccept, disconnect after progress, turn-in across reset, a cap crossing and a retry. Exercise a hunter finish and a thief sale, including a split sale. Confirm the journal and actual EXP and SP deltas match.
3. Refresh older tabs so the new journal references are present. Check the manager menu with all ten available, narrow screens and long names. Confirm published rates and each target against the same candidate. Verify existing party, caravan and low-population event exits under load.
4. To pause offers, set SRO_ROAD_TO_100 off, restart and retain the staged rows and fixed grant path for open chapters. To revert hunting, restore the original SRO_BETA_GROWTH_BANDS from the saved copy and clear SRO_BETA_QUEST_BANDS. Keep earned progress. No database migration or destructive reset.
5. Before any activation establish a comparison cohort of characters first reaching 90, separate characters already over 90 and returning accounts, and retain counts of those who never reach the next milestone. After seven complete days report cohort sizes, active time and calendar time separately, first and repeated event participation, SP, gold and gear per active hour. Check next-week return after a full observation window. Use aggregated results. Small cohorts and simultaneous changes preclude causal claims. Record unavailable measures as unknown.
