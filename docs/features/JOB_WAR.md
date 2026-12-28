# Job War: the Behemoth caravan (port-only, not native)

`SRO_JOB_WAR`, off by default. Local development only for now (no Nomad
entry, no upstream PR yet). Design approved 2026-11-24, built on the
caravan POC (worktree `opensro-caravan-poc`, branch `spike/caravan-poc`,
kept intact as the reference).

## Intent

Revive jobbing around Hunter vs Thief PvP with an Electus-style escort
event: an autonomous Behemoth walks a recorded road (Donwhang -> Hotan
first), thieves attack it to make it shed trade goods, hunters escort it
and hunt the thieves. The event is an addition: the native Trader job,
the native trade sale and every native jobbing rule stay as they are.

- **Goals:** a scheduled ~19-20 min event; rewards for escorting hunters,
  for kills on both sides and for goods thieves actually resell; every
  gameplay value configurable; stay close to Electus; several routes
  possible later.
- **Non-goals (now):** more than one route shipped, PvE bandits, a new
  client UI beyond the map sign, Nomad/shardsettings entries, upstream PR.
- **Anti-goals:** any change to native jobbing, to players' transports
  (their HP, scale, cargo, sale) or to Job Honor; a reward path an alt
  account can farm; gold minted without a cap.

## Decisions (owner, 2026-11-24)

| # | Decision |
| --- | --- |
| Architecture | C1 (the actor lives in the monster simulation), module `jobwar` |
| D1 | Rewards are Gold + Job EXP + Honor Points, each configurable |
| D2 | Hunter presence is cumulative |
| D3 | Rewards need no presence at the arrival once the conditions are met |
| D4 | The hunter base reward is paid even if no thief came |
| D5 | Kill rewards are paid at the arrival |
| D6 | Thieves earn per star of the run's goods resold at Thief Town, shared with their party, paid when the caravan leaves (owner, 2026-12-01; replaces the 5-star load bonus) |
| D7 | Job Honor is fully independent of the event (honor points are only a reward currency) |
| D8 | Traders are excluded |
| D9 | One role per account per event |
| D10 | Thresholds 11 and 14 minutes, configurable per route |
| D11 | The damage shown on the Behemoth is the damage actually applied |
| D12 | Local development for now |
| + | Kills capped at 5 per player per event, with a configurable cooldown per victim |
| + | Acquired rewards survive disconnections and server restarts |
| + | The goods marker holds through pickup, storage, merge, reconnection and sale |
| + | The POC's validated mechanics stay: route, ferry, loads, AoE, map teleport |

## Glossary

- **Run**: one occurrence of the event, from departure to settlement, with an id
  (`YYYYMMDD-HHMM-<route>`).
- **Radius**: the participation radius around the Behemoth, flat distance,
  default 600 world units (60 m; 10 units = 1 m).
- **Load (Behemoth)**: one goods drop of the load cycle (heaps around the Behemoth).
- **Load (thief)**: the event goods carried in one thief's transport, sold
  as one at Thief Town (rule below).
- **Marker**: the trade owner string stamped on event goods.

## Gameplay rules

### Lifecycle

1. **Scheduled**: the configured times (daily, or listed weekdays, shard
   local time) pick a route. Overlapping occurrences refuse the file.
   The shipped file runs Donwhang to Hotan at 14:00 and 20:00 every day
   (owner, 2026-12-10; v1 shipped no schedule, 2026-11-30). `/jobwar
   start` still starts an extra run.
2. **Announced**: notices at the configured minutes before departure
   (default 10, 5, 1), naming the route and the departure town.
3. **On the road**: the Behemoth spawns at the route's first waypoint and
   walks it (POC walker: blocked legs retried, a waypoint skipped after 3
   blocked legs, docks and destination never skipped). Notice at departure.
4. **Ferry**: at a `ferry` waypoint it waits `ferryWaitS` at the dock, then
   respawns at the next waypoint with its HP (POC). Notice at boarding.
5. **Arrived**: at the last waypoint it turns immune, sheds nothing more,
   a notice gives the summary (loads shed, participants), and it despawns
   after `arrivalS`.
6. **Settled**: rewards are computed and written to the ledger; online
   players are paid at once, the others at their next world entry.

A GM stop or a server restart **interrupts** the run: the Behemoth is
removed and the run settles with what was acquired at that moment
(thresholds already reached, kills already credited). On boot, any run
the ledger still holds open is settled that way, with the rewards in
force at boot (the data file then loaded), and its sale window opens
again from the boot.

### The Behemoth (kept from the POC)

- Each run draws its animal at departure, kept across the ferry (owner,
  2026-12-01; `monster.JobWarActors`): the Behemoth (ref 22476,
  `COS_T_BEHEMOTH`), the Dark Lizard (22475, `COS_T_LIZARD`), the White
  Elephant (23249, `COS_T_WHITEELEPHANT_120`) or the Rhinoceros (23257,
  `COS_T_RHINOCEROS_120`). Every animal fights on the Behemoth's numbers
  (level 90, HP, defence, the route's speed); the notices name it from
  the departure on ("The Rhinoceros caravan has left ..."), the
  announcements before it say "The caravan".
- Presented as an ownerless band-2 transport (owner gid 0); every
  animal is drawn x2 client side (body radius 24), its walk and run
  cycles slowed to match (jobWarStrideRate).
- Only a thief in suit may strike it (native job-bandit refusal), area
  skills included (switch, on by default).
- No retaliation, no status effect (stun, knockdown, knockback...), no GM
  spawn of its ref. The one exception is its own load stun: shedding a
  load stops it for 10 s while it visibly recovers (the native
  stun through the abnormal engine, `StunJobWar`), then it walks on.
- **Road ambushes** use the current wave of NPC thieves only. A living
  player Hunter in the escort radius draws their attention. Without one,
  one idle thief in reach with line of sight can strike for up to 5% of
  maximum HP every two seconds until the pack expires or the caravan
  walks clear. NPC damage stops at half HP, gives no player contribution
  and cannot trigger a load. Ferry grace and debug runs skip these attacks.
- **Load cycle**: each debit is `raw damage x damagePct% x n^(-2/3)`, n
  every distinct attacking **account** within `groupWindowS` (no floor:
  the scale is not a reward, so alts cannot farm it, and a crowd of weak
  strikers is slowed like any group). HP never goes below 1. At 1 HP it
  sheds `heaps + m - 1` heaps (at most `heapsMax`) of `goodsQty` goods
  drawn from `goods`. Protection starts at the hit and includes recovery. The value m, the
  **heaps count**, counts only the accounts whose damage within the window
  reaches `minContributionPct` of the bar (at least 1). Optional
  `maxLoadsPerRun` (0: no cap).
- **Shipped load** (2026-12-14): two full transports a load, 234
  heaps of 40 goods (9,360), up to three loads a run. Protection lasts 90 s from each break and through arrival after the last load. A ferry waits for repairs. `goodsQty` must fit every listed good's stack (a heap is one
  ground stack, one cargo slot at pickup) and `heaps` stays under 300.
  The heaps spill 40 a tick (a load is down in six ticks, not one burst
  of entities), on a 20-60 unit ring around the caravan (a monster drop
  keeps its native 8-20), and lie on the ground `goodsLifetimeS` (300
  s) from their own spawn; ordinary trade goods keep their native 30
  minutes.
- **D11**: the hit result shows the applied debit (0 while immune).
- **Map sign** (0x3FD6 S->C, every 2 s) and **teleport** (0x7FC8 C->S):
  only a hunter or thief in suit, alive, in the open world, without a
  summoned COS, one teleport per `teleport.cooldownS`; traders are refused
  (D8). Lands on the Behemoth's position.

### Participation

- A **participant** is a character in hunter or thief suit (D8: never a
  trader), alive, in the default world instance.
- **Engagement**: the first time a character, during a run, is found
  inside the radius by the 2 s presence sample, or scores an event kill
  (it engages at once). A strike on the Behemoth or a teleport onto it
  puts the character inside the radius, so it engages at the next sample
  (within 2 s). Engagement records `(account, character, role)`.
- **One role per account (D9)**, and one rewarded character per account
  per run (owner, confirmed 2026-11-24): once an account is engaged, its
  other characters (and any other role) earn nothing in that run; they
  are told so once by notice. A second same-role character of the same
  account would double every reward, the alt farm D9 aims at.
- **Daily run cap** (port-only, owner 2026-11-30): a character is
  rewarded in at most `dailyRunCap` runs a day (0: no cap; the playtest
  file sets 3). A run counts when it ended that day (the shard's
  calendar day) and holds a payout row of the character. The cap is
  read when a run is made: a capped character never engages in it and
  is told once; it does not take its account's slot, so another
  character of the account may still earn.
- **Changing suit** after engagement ends the character's earning for
  the run; what it acquired stays.
- **Changing sides** (port-only, owner 2026-11-30): while the Job War
  is on, a thief or hunter who withdrew from the guild waits 30 minutes
  before joining again (natively 0x24 for seven days), read from the
  native record so the seven days come back whole with the event off;
  `SRO_JOB_CHANGE_COOLDOWN=off` lifts the wait on test worlds. A
  withdrawal keeps the job's grade, experience and alias
  (`jobKept` on the character, schema 64), joining that league again
  gives them back (the join answer carries grade and experience, an
  alias answer follows), and a kept alias stays taken meanwhile.

### Hunters

- Select the event animal, press **A** and choose **Trace**. Manual movement
  cancels pursuit. Select the new animal after crossing the ferry.
- On the road, NPC thieves ambush the caravan every 60–120 seconds.
  Zero or one nearby player hunter draws two thieves, two draw three, and three or more draw
  four, subject to the shard cap and valid placement. The whole caravan
  shares a timer. No waves start during the crossing or regrouping period.
  They prioritize players. Without a living Hunter within 60 m, the latest
  wave can hit an exposed animal down to half HP. Only player thieves can
  break a load. Player kills remain separate.

- **Presence** (D2) is sampled every 2 s: +2 s when the hunter is alive, in
  suit, online, in the default world and within the radius of the
  Behemoth's position. It is cumulative over the run.
- **Ferry**: a hunter within the radius at boarding keeps accruing until
  the Behemoth respawns on the far side plus `ferryGraceS` (default 60).
- **Base reward** at `hunterBaseMinutes` (route, default 11) of presence;
  **bonus** at `hunterBonusMinutes` (route, default 14). Both are acquired
  the moment the threshold is crossed (a notice tells the hunter), paid at
  settlement (D3: no presence needed at the arrival). D4: no thief needed.
- **Kill reward**: per thief killed (rules below), at most `kills.cap` (5).

### Player transport speed

The shard settings `SRO_JOB_TRANSPORT_SPEED` and
`SRO_MALL_TRANSPORT_SPEED` both ship at `1.3`. Set a numeric multiplier
from 1.0 to 3.0 or use `off` for native movement. Restart for changes.
The legacy switch values `on` and `1` mean 1.3 for ordinary transports
and 1.5 for mall families. Factors never stack. Transport capacity still
uses the original speed class. The scripted animal uses its route speed.

### Thieves

- **Goods**: they strike the Behemoth to trigger loads and pick the goods
  up with their transport (native pickup rule: a thief with a transport
  out; traders and hunters refused). The goods sell at Thief Town through
  the native sale, which keeps paying its native credit, job EXP and pool
  share unchanged.
- **Sale reward (D6, owner 2026-12-01)**: per star of the run's goods
  resold at a Thief Town merchant (`thiefsales.go`, `jobwar_goods.go`):
  - **Stars**: the native caravan measure made continuous. A sale is
    worth the sold goods' reference value over the full reference load's
    (101 stacks, the measure `SRO_TRADE_TIERS` rates a full transport
    against), times 5 stars, in micro-stars. It reads only the goods
    sold, never the transport they came from: splitting goods over sales
    or transports, or a small transport, adds nothing, and any part of a
    load (1 to 4 stars, or less) counts. Only goods stamped with the
    run's marker count; ordinary trade goods never reach the event.
  - **Party**: each sale is shared, whole, with the seller and every
    thief of the seller's party who has stood in it for `partyMinutes`
    (5) and is engaged in the run as a thief (one rewarded character per
    account still holds; a support class needs the thief suit too). The
    event times party seats itself at its 2 s samples (parties do not
    survive a restart), and each sale's members are frozen in its record.
  - **Reward**: each character's accumulated stars times
    `rewards.thiefSale` (12,000,000 gold and 2 honor per star), rounded
    down once on the total, never per sale, and capped per character per
    run (`goldCap` 160,000,000, `honorCap` 20: the honor cap is reached
    first, intended).
  - **Timing**: sales count from the departure until the arrival plus
    `thiefSales.saleWindowMinutes` (60). Those before the caravan leaves
    are paid when it leaves, with the hunters (the settlement); one after
    it is paid at once, the row crediting only what that sale added (the
    capped total minus what earlier rows credited). Nothing paid is ever
    recalculated or taken back; unsold goods earn nothing; an offline
    earner is paid at its next world entry.
  - The native sale keeps paying its credit, job EXP and pool share.
- **Kill reward**: per hunter killed (rules below), at most `kills.cap` (5).

### Kills

An **event kill** is a job kill (native rules unchanged) where:

- the killer is an engaged participant earning in the run, the victim is
  in the opposite suit (hunter kills thief, thief kills hunter);
- the victim stands within the radius at the kill;
- killer and victim are different accounts;
- the same (killer account, victim account) pair is not credited again
  before `kills.victimCooldownS` (default 300);
- the killer has fewer than `kills.cap` (5) credits in the run.

Credits are acquired at once (notice "kill n/5") and paid at settlement (D5).

### Announcements

Shard notices (the announcer's rate rules): before departure (configured
minutes), departure, ferry boarding, arrival with summary, and private
notices for threshold crossings, kill credits, refusals (a thief sale shows none of its own: its payment does).
Players read the event as the "Behemoth caravan" and the road by its
route `title` (optional; default the route key with dashes turned into
spaces, each word capitalised): never a run id, a waypoint count or a
route key. The GM's start and stop replies are as plain ("Behemoth
caravan started: Donwhang to Hotan."); `/jobwar status` and `who` keep
the technical details.

## Rewards

Every reward is a triple `{gold, jobExp, honor}` (D1), each 0 to disable:

| Key | When | Default shape |
| --- | --- | --- |
| `hunterBase` | presence >= base threshold | gold + job EXP + honor |
| `hunterBonus` | presence >= bonus threshold | job EXP |
| `hunterKill` | per credited thief kill | gold |
| `thiefKill` | per credited hunter kill | gold |
| `thiefSale` | per star of goods resold (shared with the party) | gold + honor per star, capped per run |

The parser defaults to zero. A qualifying hunter escort pays 100,000,000 gold, 4,000 job EXP and 10 Activity Honor.
The bonus pays 2,000 job EXP. Either side can earn 10,000,000 gold per kill for up to 10 kills per run.
A thief earns 12,000,000 gold and 1 Honor per credited star, capped at 160,000,000 gold and 10 Honor per run.
The shard schedules two runs a day. The event limits a character to three rewarded runs a day across all
reward types, including any extra runs. The daily quest pays a separate 5 Honor. Both count toward the beta's
daily Activity Honor limit of 40. Ordinary contested deliveries follow the [Activity Honor rules](ACTIVITY_HONOR.md).
The Behemoth leaves 30 s after its arrival (`arrivalS` 30).
Gold credit is capped by the character's gold ceiling (native rule).
Job EXP goes through the native job EXP path (`addJobExperience`).
Honor goes to Activity Honor (`SRO_ACTIVITY_HONOR`, `game/honor`): each
payout is one award, source `jobwar`, reference the payout's key, so the
engine's duplicate guard refuses a second credit. The points raise the
character's weekly honor score and permanent honor balance; the engine
caps nothing, the event's own limits (kill cap, daily rewarded runs)
apply. Off: the honor part is skipped and logged, and the reward notice
and the H guide name no honor. A daily per-account gold cap across runs (`dailyGoldCap`, 0:
none) bounds the event's gold.

### Payment and persistence

- A **ledger** (`platform/jobwar`, SQLite in the shard's state directory,
  the `platform/jobhonor` pattern: memory under a short lock, periodic
  flush every 30 s and at each phase change) stores runs, participants
  (presence, thresholds, role), kill credits, thief loads and rewards.
- A reward row is `(run, character, kind, seq, gold, jobExp, honor,
  paidAt)`. Payment is **idempotent** (owner, 2026-11-24: never lose a
  reward, never pay twice): the credit and the payout's key are written
  together into the character's record (`JobWarPaid`, entries
  `"<run>|<character>|<kind>|<seq>@<YYYYMMDD>"`, the day the credit was
  made) inside the same character door, so they persist or are lost
  together. An entry is pruned 30 days after its credit (never by the
  run's age: a row of an old run paid today keeps a fresh guard). The
  ledger row is marked paid afterwards; a retry that finds the key in
  the record only marks the row paid. Honor points ride Activity
  Honor's own commit (its ledger row and balance together); an award the
  engine delays (its schedule behind) leaves the row unpaid, and the
  retry finds the key, credits nothing again and awards the honor, which
  the engine takes once.
- A payout whose job EXP the native path refuses (the character has no
  job) credits nothing at all and stays pending until the character has
  a job again.
- A run's payout rows are written before the run is stored done: a
  failed write leaves it stored open, retried at the next flush, and a
  crash leaves it to the boot's settlement. Restored runs pay with the
  rewards in force at boot.
- Online characters are paid at settlement; others at their next world
  entry. Unpaid rows never expire.
- A restart loses at most 30 s of presence; credits and thresholds are
  flushed by the store goroutine as soon as they are acquired. A thief
  sale is written through as its own record (`job_war_thief_sales`), as
  is every thief row issued; the boot replays the sales past the
  restored ledger's last one and takes back the stored rows, so a crash
  before the next flush neither loses a sale nor issues or credits a row
  twice.
- **Schema 64**: the character store is upgraded to schema 64 by this
  feature (the optional `jobWarPaid` field; no older record is
  rewritten). A binary whose store read window ends below 65 refuses a
  schema 64 store; one with read headroom over it (#3093) opens it.

## Daily quest (port-only, custom)

The Donwhang Daily Quest Manager (`NPC_WC_DAYMISSION`) offers the daily
`QSP_PORT_DAILY_WC_JOBWAR_CARAVAN` (id 30002, level 20+), a row of the
daily-quest table (`apps/server/internal/game/quest/dailyquests/daily-quests.json`).
It is a participation quest: kills and the run's bonuses play no part.

- **Done**: the character holds a credited `hunter-base` (eleven minutes
  beside the caravan) or `thief-sale` (the run's goods sold at Thief Town)
  payout on the daily's calendar day. The objective reads the character's
  own paid keys (`jobwar.ParticipatedOn`), so it is met at acceptance when
  the credit came first, and `PayJobWar` completes an accepted one inside
  its door when the credit comes later (the hunter base at the caravan's
  departure, a sale when it is credited). Offline, late and pre-acceptance
  credits count alike. Traders never earn either payout (D8).
- **Turn-in** at the same manager: 10,000,000 gold, 20 Activity Honor and
  job EXP into the current job: `jobExpPercent` (10) percent of the current
  grade's requirement, at most `jobExp` (7,500,000); grade 7, which has no
  requirement, reads grade 6's. With the shipped curve that is 7,087 at
  grade 1 up to the ceiling from grade 5 on: about ten dailies a grade to
  grade 5, then 13 and 33. The grant goes through the job-info add only
  (`progression.QuestJobExp`): it grades up like any job EXP but never moves
  the week's contribution, which the participation's own payout already
  moved, so the daily does not decide the weekly ranking. Rates are table
  values, to tune from feedback. A character that is no longer a hunter
  or a thief is refused with the quest's jobRequired text and keeps the
  daily; a job EXP grant that cannot be applied refuses the turn-in.
- **Switches**: it needs `SRO_DAILY_QUESTS` like every daily, and is closed
  for acceptance on a shard without `SRO_JOB_WAR` (an accepted one still
  turns in). The honor part follows `SRO_ACTIVITY_HONOR`.

## Job Honor independence (D7)

Event goods and the event never feed honor's own rules:

- picking up marked goods opens no honor run and never spoils one;
- selling marked goods scores no honor;
- marked goods are never honor's "goods at stake" for a job kill.

Honor's own rules are otherwise unchanged. Honor points from the event
come only from the reward table.

## Goods marker

Event goods are stamped with a trade owner string (the field the native
goods record already carries; two stacks merge only when it matches):
`<prefix><run id>`, the prefix a string no job alias can hold (builder
to prove from the alias charset; otherwise alias creation reserves it).

| Stage | Expected behaviour (each covered by a test) |
| --- | --- |
| Drop | ground goods carry the marker, no `LostTo` |
| Pickup | thief with transport only (native); trader refused (not its alias), hunter refused |
| Merge | marked stacks of the same run merge; never with native goods nor another run's |
| Cargo moves | split and merge inside the transport keep the marker |
| Storage | native refusals unchanged (goods stay in the transport) |
| Transport death | the scatter keeps the marker; another thief may pick them up |
| Logout / dismiss | the native cargo drop keeps the marker |
| Reconnect / restart | persisted cargo rows keep the marker (`tradeOwner` in the record) |
| Sale at Thief Town | native credit unchanged; the event reads the marker of the sold part |
| Sale elsewhere | native admission unchanged; never a bonus |
| Expired run | sells natively, no bonus |

## Configuration

Switches and paths by environment, gameplay by a strict data file
(one error refuses the whole file, as the EventBot file), live overrides
by GM command (memory only, lost at restart).

| Env | Default | Meaning |
| --- | --- | --- |
| `SRO_JOB_WAR` | off | the event; on alone loads the shipped data file, part of the server build. The shard turns it on (`config/shard-settings.json`, owner 2026-12-10) |
| `SRO_JOB_WAR_FILE` | `apps/server/config/jobwar/jobwar.json` (module-relative `config/jobwar/jobwar.json`) | schedule, routes, rules, rewards; set, it overrides the shipped file |
| `SRO_JOB_WAR_DIR` | the shard state dir | the ledger |
| `SRO_JOB_WAR_RECORD` / `_MARKS` | `temp/` files | GM route recording |

```json
{
  "schedule": [{ "at": "20:00", "days": "daily", "route": "donwhang-hotan" }],
  "announceMinutes": [10, 5, 1],
  "radius": 600,
  "routes": {
    "donwhang-hotan": {
      "file": "routes/donwhang-hotan.json", "title": "Donwhang to Hotan",
      "speed": 35, "ferryWaitS": 10, "ferryGraceS": 60, "arrivalS": 60,
      "hunterBaseMinutes": 11, "hunterBonusMinutes": 14
    }
  },
  "load": {
    "damagePct": 10, "groupWindowS": 30, "minContributionPct": 5,
    "heaps": 234, "heapsMax": 234, "goodsQty": 40, "cooldownS": 90,
    "maxLoadsPerRun": 3, "goodsLifetimeS": 300, "area": true,
    "goods": ["ITEM_ETC_TRADE_WC_01", "...", "ITEM_ETC_TRADE_WC_07"]
  },
  "teleport": { "cooldownS": 60 },
  "kills": { "cap": 5, "victimCooldownS": 300 },
  "thiefSales": { "partyMinutes": 5, "saleWindowMinutes": 60 },
  "dailyGoldCap": 0,
  "dailyRunCap": 0,
  "rewards": {
    "hunterBase":  { "gold": 0, "jobExp": 0, "honor": 0 },
    "hunterBonus": { "gold": 0, "jobExp": 0, "honor": 0 },
    "hunterKill":  { "gold": 0, "jobExp": 0, "honor": 0 },
    "thiefKill":   { "gold": 0, "jobExp": 0, "honor": 0 },
    "thiefSale":   { "goldPerStar": 0, "honorPerStar": 0, "goldCap": 0, "honorCap": 0 }
  }
}
```

A route file is the POC's waypoint list (`[{name?, region, x, y, z,
ferry?}]`), resolved relative to the data file (the shipped ones in
`config/jobwar/routes/`). Every leg is validated at load by the route
tool's planner: a leg the monster planner refuses rejects that route
alone (the other routes load), its schedule slots are skipped, and
`status` and `reload` name it with its leg.

A data file that does not load (a bad field, a missing route file,
overlapping runs) never stops the gameworld: the error is logged, the
event stays idle (no scheduled run, `start` refused), `/jobwar status`
reports the load error, and `/jobwar reload` loads the fixed file. A run
the ledger holds open from a crash waits for that reload, so it settles
with the file's rewards, never the defaults.

### GM chat

Type `/caravan start` in All chat to send the next route out immediately.
Use `/caravan stop` to end the run and settle earned rewards.
Use `/caravan restart` to send a fresh caravan from the start of the active
route, including within the same minute. When idle it uses the next route.
Only GMs can issue these commands. Replies go privately to the GM.
Both names use the same commands and the same active run. For example,
`/jobwar start` and `/caravan start` cannot start two caravans.

For load testing, `/caravan debug` starts the next trip or joins the active
one. On the road, 50 hunters and 50 thieves follow the animal and fight
in pairs. They use skills and imbues, survive lethal hits and award no
loot or Honor. Regular ambushes pause during the test. The underlying
event still follows its normal settlement rules. Use `/jobwar status`
to check casts, imbues and hits. Repeating debug adds no fighters.
Stop, restart or finish the trip to remove them. A restart is a normal run.
`!caravandebug` separately inspects hired jobbers.

### GM console

`/jobwar` keeps the POC carrier (client `/LOADMONSTER` of ref 22476: type
byte = op, count = value) and now answers in the GM's console:
`start [route]`, `stop`, `restart`, `debug`, `status`, `who` (participants), `here`, `heal`,
`immune on|off`, `aoe on|off`, `tune <key> <value>` (damage, heaps, qty,
cooldown, radius, contribution), `reload`, `mark`, `record on|off`,
`ferry`, `settle` (pay a stopped run now).

`reload` is refused while a run is live (announced or on the road), and
the reply says so: it would retune the shard switches, the daily cap,
the sale window, the kill cap and the load rating under the live run and
drop the GM's tunes. Stop the run, or wait for its end, then reload.

## Architecture

| Place | Owns |
| --- | --- |
| `internal/game/jobwar` | pure rules, no runtime import: `config` (parse, validate), `schedule` (on `world/schedule.Window`), `route` (library, validation hook), `run` (the phase machine, walker state, load cycle decisions), `ledger` (participation, role lock, presence, kills, thief loads), `rewards` (pure payout computation), `marker` (encode, parse) |
| `internal/platform/jobwar` | the persistent ledger (SQLite, flush) |
| `internal/game/world/simulation/jobwar_actor.go` | the POC actor: spawn, move, debit switches in `MonsterState`, heal, despawn, transport rows; flag `EventActor` replaces the reused `TrainingDummy` |
| `internal/game/action/jobwar_*.go` | the seams: teleport handler, marked goods drop, sale hook, kill hook, pickup/honor isolation, reward payment, world-entry payment, notices |
| `cmd/services/sro-gameworld/jobwar.go` | wiring only: env, ledger open, tick goroutine, GM adapter |
| client `foundation/gameplay/jobwar.ts` | ownerless-Behemoth helper (x2), GM ops, map sign + teleport (renamed from the POC) |

Native code is touched only at four guarded seams, each a no-op when the
event is off: the trade sale commit, the job kill commit, the trade goods
pickup (honor isolation) and the world entry (pending payment). Plus the
hit-result path for D11, limited to the `EventActor` ref.

Logging: field `feature=jobwar`; Debug per hit, Info per load, phase and
settlement (the balancing summary).

## Exploits and answers

| Exploit | Answer |
| --- | --- |
| Alt kill feeding (hunter alt and thief alt) | different accounts, per-pair cooldown, cap 5, victim in radius, opposite suits, engaged killer |
| One player on both sides with two characters | one role and one rewarded character per account per run |
| Alts inflating heaps | the heaps count counts accounts, each above `minContributionPct`; `heapsMax`; optional `maxLoadsPerRun` |
| A crowd of weak strikers escaping the group scale | the scale counts every account in the window, whatever its damage |
| Hoarding goods for a later bonus | marker bound to the run, `saleWindowMinutes` |
| Mixing goods into a load to reach 5 stars | stars computed over the run's marked rows only |
| Selling one load in parts to count it twice | a load opens once and completes on its quantity |
| Feeding Job Honor | D7 isolation (pickup, sale, stake) |
| AFK escort | the Behemoth walks 3.5 m/s: the radius is left in ~17 s without moving; teleport cooldown 60 s |
| Teleport as free travel or escape | event only, suit, open world, no COS, cooldown |
| Suit swap mid-run | earning stops at the swap |
| Gold inflation | amounts configured, `dailyGoldCap`, `dailyRunCap`, honor's own daily cap |
| Double payment or loss after a crash | idempotent payment keyed in the character record |

## From the POC

| Keep (port) | Refactor | Drop |
| --- | --- | --- |
| actor in simulation, transport row encoding, debit switches, floor/heal/immune, group scale, no retaliation/status, GM spawn refusal, area admission, walker + ferry, route file + record + `caravan-route` tool, map sign 0x3FD6 + teleport 0x7FC8 gate, goods scatter, client ownerless helper, tests | controller out of `cmd/` into `jobwar`; env scatter into the data file; single route into a library; `TrainingDummy` into `EventActor`; GM replies; per-hit Info log to Debug; record path reads under the division read door | boot autostart, the log-copy hook, the PR #4216 commit carried by the spike branch, the `caravan` naming |

## Left to the builder

- A run that cannot finish (the actor cannot respawn after a ferry) is
  interrupted after 2x the route's estimated duration (builder's call,
  constant `maxRunFactor`) and settles like a GM stop.

- The alias charset proof for the marker prefix (or the reservation).
- Where the hit result's damage number is encoded relative to the
  simulation debit (D11), and the smallest change that shows the applied
  value for `EventActor` only.
- The world-entry completion point for pending payment.
- A protocol release bump for 0x3FD6 / 0x7FC8 if the repo requires one
  for port-only opcodes.
