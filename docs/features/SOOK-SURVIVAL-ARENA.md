# Event So-ok Survival Arena

Port-only, off by default: `SRO_SOOK_SURVIVAL_ARENA=on`. Uses the imported
Colosseum in an isolated layer for each entrant. No PK2 changes. This release
requires matched Agent/GameWorld/client protocol **17**, store **42**, layout 12.

## Release and deployment requirement

Land this feature with the next coordinated protocol/store release, not as an
independent patch to a protocol-16/store-41 deployment. The **protocol 17 and
store 42 requirements apply to every upgraded shard, even with the arena
flag off**. The flag controls gameplay, not release compatibility or migration.
Old browser tabs must reload. Do not relax the version checks to avoid this.

The release coordinator must:

1. Back up the authority/account databases and stop their writers before the
   schema-41 to schema-42 upgrade. Migration is one-way for the old binary;
   rollback requires the pre-upgrade backup and matched previous binaries,
   and cannot retain writes made after migration.
2. Deploy matched Agent, GameWorld and client plus matching asset/server-data
   bundles. Keep the arena off until this deployment is healthy.
3. For a shard opting in, build assets with `SRO_SOOK_SURVIVAL_ARENA=on`. The
   variant build then merges the Colosseum (region 25580) from the pinned
   v1.696 client (`SRO_V1696_ROOT`) as a later layer
   (`scripts/content/colosseum_import.py`); without it every entry refuses
   with "the public arena navigation is unavailable". Then enable the GameWorld's
   `SRO_SOOK_SURVIVAL_ARENA` (ops Nomad var `sook_survival_arena`). Production
   activation is an ops change, not something this PR enables automatically.

The independent retained-self-buff visual fix is excluded from this feature
and is reviewed separately. Ordinary crow-effect lifetimes are unchanged;
only the arena's own one-shot cues use its cold-model admission policy.

Talk to Event So-ok and choose **Survival Arena (waves x5, bosses x0.25)**. There are
three entries per account per UTC day, shared by every character of the
account (#3322). The same off-by-default server flag
gates entry, eggs/modifiers and chest claims; saved items remain
stored when it is off. Login recovery still returns stranded characters safely. Enter alive, without a job suit,
stall/exchange/storage interaction or another event return anchor.

## Five stages

Each stage has a budget of **14 waves** with the standard five-minute setting.
Shortened operator timers may reduce that budget further. Clearing a wave starts the next Pandora
immediately, so clearing the budget finishes the stage sooner. If monsters
remain, timed reinforcements still arrive. Five minutes remains the spawning
cutoff; survivors must then be cleared. Decisions can extend the total event.

| Stage | Monster levels relative to player | Average monsters per Pandora | Regular items | Cash-out gold |
| --- | --- | ---: | ---: | ---: |
| 1 | −8 to −5 | 2.8 | 9–13 | 40 million |
| 2 | −6 to −3 | 4.95 | 13–20 | 70 million |
| 3 | −3 to 0 | 8.1 | 20–30 | 100 million |
| 4 | −1 to +2 | 11.25 | 33–46 | 130 million |
| 5 | +1 to +4 | 14.4 | 50–70 | 150 million |

Level 1 is the floor. References, including uniques, must fit their stage's
band; an unavailable unique is skipped. Roc and its escorts (Rocky Javanis, Rocky Malik, Wing Tribe Duke), cursed variants and Automob are excluded from the arena pool. The safety cap is 200 living
monsters per private arena. Waves reinforce survivors every 15 seconds;
clearing a wave early starts the next Pandora without waiting. Its windup
is 1.2 seconds. Stage I adds one monster per wave to the original carried-density pattern
(3/3/3/3/2; 40 normal monster slots over 14 waves). Stages II–IV have 70, 114 and 158 slots respectively.
Stage V keeps 15/14/15/14/14 (202 slots), before uniques, ambushes or cap truncation.
The opening has a visible **20-second countdown**. Three in
ten normal spawns immediately aggro; the others keep native sight aggression.

At each stage end: **End of stage N — kill all remaining monsters!** Spawning
stops and old ground eggs are removed. Fresh eggs continue every eight seconds
while you clear the remaining monsters.
A remaining-monster notice counts down from ten to zero. After one minute,
survivors target the entrant every ten seconds, just as they do for the alarm egg. They pursue from their current positions without teleporting.
Once all are dead, the chest opens for **five minutes**. Continue closes it
immediately and starts a visible **15-second countdown**, then the next wave.
Stage V offers extraction only. Decision timeout safely claims and leaves.
Combat, power deadlines and negative states pause during the choice/countdown.
Skill reuse freezes during the reward decision, then runs normally during the
15-second preparation countdown. You can cast self-buffs before the next wave;
those buffs and their new cooldowns are preserved when combat starts. The ordinary death return still waits five seconds.

## Cave encounters

The arena can use 30 regular Qin-Shi Tomb variants, level 81–100, with their
original levels and combat skills. The ten families are Tomb Soldier (81–83),
Qin-Shi Tombstone (81–84), Tomb Archer (84–86), Tombstone Ghost (86–88), Royal
Soldier (88–90), Tomb Bug Ghost (90–92), Snake Slave (91–95), Snake Woman
(92–97), Snake Demon (94–99), and Snake Man (97–100).

Stage bounds still win: a level-90 entrant can meet only level 82–94 monsters.
Traps, egos, quest copies and tomb-chain bosses are excluded. Existing installed
Donwhang cave monsters, such as Work Earth Ghost (62/64), Soldier Earth Ghost
(65/66) and Nachal (69/70), already enter the pool when their levels fit.

With the arena enabled and the public tomb disabled, only cave combat references
and skills are loaded: no cave nests, trigger chains or teleport doors are
activated. Client assets must be baked with `SRO_SOOK_SURVIVAL_ARENA=on`; the
model, animation, effect and skill builders include the matching combat overlay
without enabling cave teleport data. Rebuild/publish assets before restarting
the updated arena server; old packs cannot draw these additional encounters.

## Rewards

Ordinary equipment, consumable, gold-heap and quest-item floor drops are
suppressed for the exact arena lease. Wave EXP/SP and pet EXP are **5×** native.
For bosses the arena also applies the HP divisor of 20, giving **¼×** native.
Eggs and Pandora spawners remain. Eggs appear every eight seconds (formerly
15), during combat and clearing; they do not accumulate during reward decisions. Leftover ground eggs and Pandora props are removed at stage end
and again before the next stage starts.

Each completed stage replaces the previous preview with a fresh chest in the range shown above.
The final chest holds **50–70 regular items**.

With `SRO_GACHA_EARN_SOURCES` enabled, **the chest you claim** also gives
character-bound Magic POP cards. Continuing replaces the previous chest,
including its cards. For example, finishing stage V gives 5-10 cards in total.

| Stage claimed | I | II | III | IV | V |
| --- | --- | --- | --- | --- | --- |
| Cards | 1-2 | 2-4 | 3-6 | 4-8 | 5-10 |

Each card takes one slot. If the operator limits chest capacity, cards take priority.

The native-style window shows **32 items per page**, with item tooltips and
Previous/Next page buttons. Bundles include:

- Native equipment with plus values, blues, and Seal of Star/Moon/Sun variants.
  Stages I–II cannot roll Sun gear (including pet gear). Stage I cannot roll Moon either. Approximate per-gear Star/Moon/Sun rates
  are **2/0/0%, 3/0.25/0%, 4/0.5/0.05%, 5/0.75/0.1%, 6/1/0.25%** across
  stages I–V, quantized to the native 15-bit sample space. There are no guaranteed seals.
  Existing saved rewards stay unchanged.
- Pet collars/harnesses/charms, including sealed versions, with existing blue rules.
- No reward pays silk (owner, 2026-11-12): silk is the paid currency, and a
  daily activity that minted it would be an economy mint.
- Native HP, MP and vigor recovery grains, in stacks of **50**. Regular HP/MP
  potions and universal pills are excluded from new rewards; saved rewards and
  carried items are not rewritten.
- Guaranteed gold for the last stage cleared when you cash out, paid separately from chest items.

Death forfeits the unclaimed chest, but preserves carried items and pays kill
gold once. Combat disconnect forfeits; a checkpoint reconnect preserves its
chest and may resume without another entry. Graceful server shutdown preserves
earned rewards. At a checkpoint, **Next stage** continues the run and
**Take all & end run** returns you to town with your gold. If all items fit,
they go into your inventory. Otherwise, the chest stays open and you can drag
rewards into empty bag slots or compatible stacks with space. Close the window
to save the rest at So-ok, or confirm **Discard rest** to clear the chest before
your next run. Claims are atomic, and repeated decisions and stale run IDs
cannot duplicate rewards.

## Eggs

KABUM uses the bear-roar shockwave. Fire Pit is a stationary 30m field lasting
60 seconds: non-uniques lose **3% maximum HP per second**. Other powers include
2–10× damage, 30-second unkillable, unlimited MP, unstoppable and **500% of actual HP damage reflected** (you still take damage).
**Fleetfoot** grants +200% movement speed (3× normal) for 30 seconds.
Fleetfoot and Chain Reaction each have a distinct, simple HUD icon.
**Chain Reaction** lasts 30 seconds: each basic attack or direct-damage skill
copies its actual HP damage to up to ten other enemies within 10m of the
original target. An area strike copies its first damaged target once; secondary
hits and damage-over-time do not recursively copy. Overkill is excluded.
Bad eggs aggro all monsters or summon ten more, subject to the population cap.
They are private props, cannot enter inventories, and expire with their run.

## Operator settings

| Setting | Default | Bounds | Purpose |
| --- | ---: | --- | --- |
| `SRO_SOOK_CHECKPOINT_SECONDS` | 300 | 30–300 | Maximum spawning duration; also sets wave budget. 30 is accelerated testing only |
| `SRO_SOOK_CHEST_CAPACITY` | 200 | 1–200 | Reward item rows; keep at least 70 for full rewards |

Both are live tunables (`game/tunables`, Nomad vars `sook_checkpoint_seconds`
and `sook_chest_capacity`): the staff console can change them without a
restart, and a value outside its bounds or not a number stops the boot rather
than being clamped. Bundle counts, stage bands, decision time,
countdowns and pacing are in `game/sookarena` and `action/sookarena_rewards.go`.
Native loot, blue and seal property generators remain shared. Pet blue maxima
come from the existing pet-affix DB settings. There is no 10× arena floor-loot
multiplier. Optional difficulty modifiers and endless stages are not included.

See [map import](SURVIVAL-ARENA-MAP.md) and
[implementation notes](SOOK-SURVIVAL-ARENA-IMPLEMENTATION.md) for evidence/deployment.
Egg selection favors **Chain Reaction** and **Damage Surge**: each has about
11.82% of egg rolls, 30% more likely than the former equal 9.09% share. The
overall egg cadence is unchanged. KABUM has about 11.03% of egg rolls
(+30% relative to its previous share); Ambush has about 5.94% (−30%). Eggs spawned during the remaining-monster
cleanup are removed immediately when the last monster dies, before the reward
window opens; no old eggs remain during the decision or next-stage countdown.

## Cave asset scope

Arena encounters intentionally reuse Qin-Shi cave actors and combat skills.
An arena-enabled bake therefore includes the committed tomb combat overlays
and their degree-9 compound-branch stand-ins, even when `SRO_QINSHI_TOMB=off`.
This is an asset-resolution choice for those encounters, not permission to
open the cave world. The tomb's teleport links still follow its own flag.

| Tomb flag | Arena flag | Tomb combat assets / branch fallback | Tomb teleport links |
| --- | --- | --- | --- |
| off | off | off | off |
| off | on | on, for arena encounters | off |
| on | off | on | on |
| on | on | on | on |

## Troubleshooting assets

The eight buff PNGs are original, nonempty source artwork, copied by one normal
publisher. They do not prove the Colosseum is installed. Missing venue or
navigation data refuses admission.

## The venue

The baseline v1.150 client does not include the event's Colosseum sector. The
Alexandria variant build imports it from the pinned v1.696 client whenever
`SRO_SOOK_SURVIVAL_ARENA` is on (`scripts/content/colosseum_import.py`). No retail
arena files are committed or downloaded by this project. See
[the map guide](SURVIVAL-ARENA-MAP.md).
