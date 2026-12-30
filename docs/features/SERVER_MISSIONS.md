# Server Mission Engine (port-only, custom)

`SRO_SERVER_MISSIONS`, off by default, on in the live profile. The generic engine of the
owner's Server Mission Engine specification (2026-12-11): a mission (an
objective) whose success unlocks a reward event. The production mission
and event kinds (`alchemy-success` for Legendary Blacksmith, the Enraged Unique Hunt,
Blacksmith's Blessing) plug
into it on their own branches; rankings and rewards come in a later
phase, behind the same switch. The client UI (Phase 5: the gauge, the
panel and the events' details) is described under "State sync and
gauge" below.

## What the engine does

Each division runs its own engine (owner decision F1):

- One mission at a time, drawn from the **mission pool**. Every mission
  ends at the next **day reset**, 04:00 UTC: the shard's daily reset,
  when Activity Honor's daily caps and the unique kill tokens restart
  (owner decision 2026-12-13). A mission that starts during the day
  (after a cooldown, a GM start or a boot) is shorter; one that starts
  at the reset runs the whole day. There is no per-mission validity: a
  file that sets `validityMinutes` is refused.
- When its target is reached, the mission completes once. An event is
  drawn from the **event pool** and scheduled after its
  `preparationMinutes` (default 10). The **cooldown** (default 4 h)
  starts at the success. The next mission starts when the cooldown ends,
  whatever the events are doing (F7).
- An incomplete mission fails at the day reset. It draws no event, and
  the next mission starts at once and runs until the following reset.
- Event instances live on their own clocks:
  - reminders (default 5 and 1 min before the start);
  - start;
  - the handler's run;
  - end.

  Several may run at once.
- The pools draw without repeat until a pool is exhausted, then refill. A
  repeat across the refill is allowed (F2). Single-entry pools work.

## Kinds (handlers)

A mission kind validates its definitions. Its objective is fed by
producers through the contribution outbox, each contribution carrying a
deduplication key chosen by the kind; the engine counts each key once
per mission instance.

An event kind validates its definitions and runs an instance (`Start`,
`Advance`, `Cancel`). It keeps its own state with the instance and
defers outside effects (`EventRun.Do`, `EventRun.Announce`) until that
state is saved.

Registered kinds (`serverMissionHandlers`, wiring_servermission.go):

- `alchemy-success` (the spec's ALCHEMY_SUCCESS objective, run by
  Legendary Blacksmith; `servermission/alchemychallenge`), below;
- `enraged-unique-hunt` (the Enraged Unique Hunt;
  `servermission/enragedhunt`), below;
- `test-counter`: a test mission moved by contributions or
  `/mission progress`;
- `test-timer`: a test event that lasts `params.durationSeconds`;
- `pvp-match-completed`: PvP Championship (PvP Championship, below),
  available only with `SRO_PVP_QUEUE` on;
- `trade-delivery`: the Trade Festival (Trade Festival, below);
- `treasure-rush`: the Treasure Rush (Treasure Rush, below).
- `blacksmith-blessing`: Blacksmith's Blessing, a reinforcement bonus
  event (`servermission/blacksmithblessing`), below.

### Availability

A mission kind may implement `MissionAvailability` (`Available() bool`)
when its gameplay has its own switch; a kind without it is always
available. The answer is read at boot and must not change while the
server runs. An unavailable kind's missions:

- are left out of the draw; the other missions run as usual. With no
  mission available the engine waits: it saves nothing, announces
  nothing and logs nothing until a reload or a restart brings one;
- are refused by `/mission start`, which names the kind;
- when one was active at a boot that finds its kind unavailable (its
  switch turned off across the restart), it fails quietly by the F5
  path: no notice, no event, no cooldown, a server log line naming the
  mission and why. An available mission starts at once, until the next
  day reset, or the engine waits. Events already unlocked keep their
  own restart rules.

An event kind may implement the same method (`EventAvailability`). An
unavailable kind's events are left out of the draw, also when the
mission began before the switch changed, and one that was scheduled or
running is cancelled at the boot. A file needs another available event,
or a success unlocks nothing and logs why.

The engine knows no gameplay: the kind says whether it can run.

## Adding a mission or event kind

The recipe for a new kind (an agent asked to add a mission or an event
starts here). A kind is gameplay code plugged into the engine: the
engine's lifecycle, the sync, the notices and the client do not change.

**Rules**

- No kind-specific logic in the engine (`internal/game/servermission`),
  the wire or the client. A kind lives in its own sub-package
  (`servermission/<kind>`) and in the wiring.
- No new packet. The client learns a mission from the generic view and
  an event's own data from its `EventProgress.Details` (Event details,
  below).
- Rewards pay Activity Honor (`honor.Engine.Award`), never a new
  balance, payment kind or shop (#5860).
- An event's outside effects (a spawn, a reward, a notice) go through
  `EventRun.Do` and `EventRun.Announce`, which run only once the state
  that called for them is saved; a handler never acts directly.
- Everything stays behind `SRO_SERVER_MISSIONS`: with the switch off no
  producer, observer or hook is installed.
- Mark the code "Port-only, custom (SRO_SERVER_MISSIONS)".

**A mission kind** (an objective players complete together)

1. Implement `MissionHandler.Validate`: decode the definition's
   `params` with `servermission.DecodeStrict` and refuse what the kind
   cannot run. The count to reach is the definition's `target`; name,
   description and the day reset are the engine's. When the kind needs
   a gameplay switch, implement `MissionAvailability` (Availability,
   above) rather than refusing the file.
2. Write the producer: the gameplay code that sees the objective happen.
   It reads the active objective (`Engine.Objective()`: instance, kind,
   params, deadline), checks it is of its kind and not expired, and
   queues a contribution in the store's outbox
   (`AppendServerMissionContribution`, or `...InDoor` from inside a
   character door so it rides the same commit) with the instance, the
   kind, an amount and a **deduplication key**. The engine counts a key
   once per mission instance, so the key decides what "distinct" means
   (for distinct items, a persistent item identity; never a slot).
3. Register it in `serverMissionHandlers` and install the producer in
   `openServerMissions` (`cmd/services/sro-gameworld/wiring_servermission.go`),
   only when the engine opened.

**An event kind** (what a mission's success unlocks)

1. Implement `EventHandler`: `Validate` (its `params`), `Start` (an
   error cancels the instance), `Advance` (each tick while running;
   true ends it) and `Cancel` (release what the instance holds, once
   per cancellation). Keep the instance's own state in `EventRun.State`
   (JSON, saved with the instance); never keep it in the handler.
2. Optionally implement `EventDisplayer.Display` to show `Done`/`Total`,
   `EndsAtMs`, its own panel lines (`Details`) and a buff-board slot
   (`Buff`, Event buffs below). It must not change the state it reads.
   Optionally implement `EventLifecycleNotices` to word its own start
   and end lines (Notices, below), and `EventResumer` when a running
   instance can go on after a restart (Persistence and restarts, below).
3. Register it in `serverMissionHandlers`. Events are drawn from the
   pool at random; never tie an event to a mission.

**Configuration and tests**

- Add the definition to the operator file (Operator file, below) and a
  local test file with short delays for in-game checks; the development
  file is never the default.
- Test on the engine's harnesses: `servermission` (`harness_test.go`,
  an in-memory store) for the lifecycle, and a real store
  (`store.Open` on a temporary folder) for a producer inside a door.
  The test kinds (`testkinds.go`) are the smallest complete example.
  Cover: counting, the deduplication key, expiry, a
  restart, concurrency and the switch off.
- In game: `/mission status`, `start <id>`, `complete`, `progress`,
  `skipcooldown` and `reload` drive the cycle (GM console, below).

## `alchemy-success` and Legendary Blacksmith (owner decisions F10, F11)

A mission of kind `alchemy-success` counts distinct equipment items that
a successful native reinforcement brings to
`params.targetPlus` or higher while the mission is active. `target` is the
number of items; `name`, `description` and the day reset are the
engine's.

- **Eligible:** weapons, shields, armor and accessories of every degree.
  The Devil's Spirit and every other enhancement system are out.
- **Counts:** a success that ends at the target or above it,
  before the mission's deadline.
- **Does not count:** a failure; a success below the target; an item
  already at or above the target without a new success; a transfer; GM-made,
  looted or bought enhanced items; a conversion that keeps the plus.
- **Once per item per mission:** the deduplication key is the mission
  instance plus the item's persistent identity. An item that counted
  counts again in a later mission, and an item knocked down and raised
  again to the target in a mission where it has not counted yet counts.

The producer is an observer inside the reinforcement's own door
(`action/alchemy_observer.go`). It runs after the native reply is built
and touches only the item's identity, so outcomes, odds and frames are
the native ones.

### Persistent item identity (F10)

`InventoryRow.RecordID` becomes the item's persistent identity.

- **When assigned:** after a successful reinforcement of an eligible item
  whose RecordID is zero, while the switch is on. Existing inventories
  are not migrated.
- **How:** from a shard-wide counter (`store/itemrecords.go`, meta row
  `itemRecords`) that only moves forward, starts at 2^56 (above any
  native serial) and commits in the same transaction as the item.
- **Not on the wire:** no frame and no public page carries it.
- **Follows the item:** the identity is a field of the row, so it moves
  with the row. The tests check:
  - the account and guild warehouses;
  - an exchange;
  - a stall sale;
  - a pet's bag;
  - the ground (drop, snapshot, pickup);
  - market listing, sale and take-back;
  - the race switch, gender tool, model switcher and weapon switch;
  - a restart.
- **Never inherited:** a new item (shop, loot, GM, a split stack) starts
  at zero and takes a fresh identity at its first success.

## Enraged Unique Hunt (owner decisions F12-F17, F34-F43)

An event of kind `enraged-unique-hunt` places waves of Enraged uniques at
random outdoor points. Nothing in the engine is specific to it: the
handler keeps its uniques in the instance's state and reaches the world
through one interface (`enragedhunt.World`, wired in
`cmd/services/sro-gameworld/wiring_enragedhunt.go`).

**Timeline.** The event starts after its preparation (10 min, reminders
at 5 and 1 min). The shipped files use a `schedule` (owner, Phase 4
review, 2026-12-22): `spawns` uniques (4), one every `everyMinutes` (2)
from the start (T+0, 2, 4, 6), STR and INT in turn from a random first
build. The whole event is drawn at its start: no unique twice and, over
hunting grounds, no field twice (each spawn searches its own field
only, so the file needs as many fields as spawns). `waves` (each with
its own minute and STR/INT counts) remain for other files; a file names
one or the other. Each spawn keeps its own time, whatever the others
do, and a dead unique never comes back. A unique lives `lifetimeMinutes` (120)
from its actual spawn, not from its wave's time. The event ends once
every unique is terminal (killed, expired, failed or cancelled). A
unique killed in the engine step between its spawn and the step that
settles it is a kill, never a refused point.
Concurrent instances, in one division or several, share nothing: each
unique has the key `<instance>/<slot>`.

**Gauge.** The event's gauge (`enragedhunt/display.go`) reads the
uniques alive now out of the uniques the hunt fields (owner, 2026-12-21):
alive from the settled spawn to the death or the removal; a unique that
found no point or was cancelled leaves the total. It rises at each wave
and falls at each kill or expiry (unit "alive"; folded: "Wave 1/4 · 1
killed"). The panel lists the wave reached, the next wave's countdown
while one is to come, the kills and the expiries, then each living
unique with its build as a badge (STR red, INT blue), its name without
the build's prefix and the name of its region (`Placement.Zone`,
textzonename): the region, never the point, so the hunt stays a hunt.
With map zones on, each such row links to its Unique's search area and gets
a "Show on map" button.

**Map zones.** `SRO_ENRAGED_MAP_ZONES` (off in vanilla, on in the beta)
chooses whether the server sends map zones. Off, players see region
names only and no map coordinate leaves the server. On, each living
Unique tints its hunting ground with the Unique icon, as the native
"Display 6 lv. higher monsters" box does. There is no custom circle
(owner, 2026-12-22, #6662): a zone the guide cannot place, or one sent
while the guide is still loading, draws nothing. A boss can move beyond
the tinted tiles.

A hunting-grounds hunt only spawns its uniques on nests that a world map
guide tile of their monster holds, as the Treasure Rush chests do. A
monster the guide does not list is never a ground. Each Unique's zone
points at the middle of its ground's guide tile
(`Placement.GroundCentre`), so the client always finds the ground and
the point tells nothing about the spawn.

Choose **Show on map** on a living Unique or tick **Mission zones** on
the world map. STR areas are red and INT areas are blue. A ground shared
by both builds shows the two icons side by side. The Treasure Rush
markers are independent of this switch.

`mapZone.radiusMetres` still has to be at least `leash.radiusMetres` +
100 and at most 2000. It travels in each zone for older clients. A
spawn-point hunt (no hunting grounds) marks a fixed map block's middle
instead of a guide tile, and the client draws nothing for it.

The mission view carries up to 16 zones in `EventProgress.Zones`. Oversized
views drop them with the details. `MapZone.Guide` names the ground's
guide entry (up to 64 bytes).

**Pools.** `strPool` and `intPool` name base uniques (any level). A wave
draws its uniques from its builds' pools without repeating one, STR and
INT alike (owner, 2026-12-13): one wave never fields Tiger Girl twice.
The next wave draws from the whole pools again, so it may field a unique
the last one did; each spawn keeps its own key and its own fate. A
definition whose wave the pools cannot fill with distinct uniques (a
build's pool too small, or both together naming too few), or that names
one unique under two codenames (a native `_L2`/`_L3` row beside its
base), is refused at load; nothing is trimmed silently. The shipped pool
is the seven native field uniques of Jangan, Donwhang, Hotan, Samarkand
and Constantinople (Tiger Girl, Uruchi, Isyutaru, Lord Yarkan, Demon
Shaitan, Cerberus, Captain Ivy) and Qin-Shi's four guardians (North,
South, West, East), placed at the field uniques' points. Roc and the
tomb's White Snake and Flame Master are left out (owner, 2026-12-13);
the pool grows later. Every variant fights at the level cap with the
reference unique's numbers times the multipliers, whatever its base.

**Variants (F13).** At boot, with the switch on and a hunt in the file,
every announced unique gets an STR and an INT variant
(`monster/enraged.go`, refs from 5002000). A variant stands at the level
cap with the cap's reference unique (`scaling.references`, e.g.
`{"90": "MOB_RM_TAHOMET"}`): its HP x `hp` (3), its defences x `defense`
(1), its rates; its attack factor is `physicalAttack` / `magicalAttack`
(1.5) times the reference's default-skill power over the base's, so the
base's own skills hit like the reference's. It keeps its base's model,
skills and AI, and is named "[STR] Enraged <base>" or
"[INT] Enraged <base>". It stands at its base's entry in `modelScales`
(by codename), or at `modelScale` (1.0, the native size) without one.
The shipped sizes make the event's uniques look alike: about 8 m tall,
and about 12 m for Uruchi, Lord Yarkan and Demon Shaitan (natively 3 to
12 m). A mount or linked body takes its unique's factor. The body radius
follows it, so the reach of attacks to and from the unique does too.
Native rows and native spawns are untouched. A cap with no reference
builds no variant (the hunt is refused). The scaling is read at boot: a
reload that changes it is refused until a restart. The cap is the
shard's (`SRO_LEVEL_CAP`, native 90). Cap 100's reference is
`MOB_RM_TAHOMET_ROC` (row 51774, v1.696 data): the native row that names
itself `MOB_RM_TAHOMET` and carries Tahomet's own name string at level
100, so both caps scale from the same unique. v1.150 has no announced
unique above 90, and no native Tahomet exists at 110, so cap 110 has no
reference yet. `wiring_enraged_caps_test.go` fails any shipped file
whose hunt lacks the shipped cap's reference: the cap-100 release ran
with none, the boot built no variant, the engine refused the whole file
and no Server Mission ran.

The variant also takes the reference's `ExpToGive` (F35) and its natural
HP recovery, `RecoveryHP` every 4 s (F38), with no multiplier of its own.

**Summons (F40, F40.1).** A summoning unique (Tiger Girl, Uruchi,
Cerberus, Ivy by health band; Isyutaru, Lord Yarkan, Demon Shaitan by
random set) keeps its native summon skills: counts, timings, triggers
and grades. An Enraged parent's children stand at the cap: at boot,
every ordinary child the variants can summon (the default skills'
summon entries, transitively) gets a raised row
(`monster/enraged_summons.go`, refs from 5003000, `<codename>_ENRAGED_SUMMON`)
and `Template.EnragedSummons` maps native to raised; `MonsterRef` does
not grow. The raised row keeps the native model (`modelRefObjId`, no
scale), name, category, skills and AI; the wave's grade still applies
through `RarityOverride`. Its stats grow by the typical monster's growth
from its level to the cap: per stat, the median of the ordinary
monsters that are their own row (no `_STRONG`/`_CLON` copy) at each
level, fitted log-linear over five levels on each side; the factor is
never below 1, so the child keeps its own place against the typical
monster of its level. HP, defences, rates and `ExpToGive` scale; attack
through `LevelClampAttackScale`, both lanes. Gold and drops follow the
cap level natively. No Enraged multiplier and no build lock: every
build may hit a raised child, and a tempted one still cannot hurt its
build-locked parent (the admission reads the target). A unique-category
child, a child at the cap and a native unique's children are untouched;
the downward level clamp (`SRO_MOB_LEVEL_CAP`) never sees a raised row.
At an expiry or a cancellation the parent's living children (its
`SummonerGID`) and its pending wave leave with it, silently: no corpse,
reward, notice or achievement. After a kill they stay, as natively.

**Build lock (F12).** A variant admits only its build's attackers through
the `SRO_STR_INT_UNIQUES` admission (`MonsterRef.UniqueBuild`), whatever
that switch says. Every damage lane is planned through it, so a refused
hit applies no damage, no DoT and no status. The build is the stored
permanent allocation (base, level and allocated points; never gear or
buffs): STR > INT is the STR build, STR <= INT the INT build; a pet or
companion is judged by its owner. Three indirect lanes follow the same
rule (Phase 3.1): a tempted monster never fights a build-locked unique,
the Scream Mask stun and the Magic POP slow field skip a unique the
member or owner may not hit. GM `/MOBKILL` and `/ZOE` stay unrestricted.
Support skills are never restricted.

**Spawn (F15, F15.1).** The shipped files draw in hunting grounds
(owner, 2026-12-21): `huntingGrounds.fields` names `regioninfo.txt`
`#FIELD` sections, as Treasure Rush's regions (`장안필드` Jangan,
`돈황필드` Donwhang, `호탄필드` Hotan, `동유럽` Constantinople,
`중앙아시아` Samarkand, starter areas included). A ground is an ordinary
monster with open-world nests in those fields' regions; a search draws a
ground uniformly (a monster with fifty nests is drawn as often as one
with one nest), then one of its nests there, then a point around it,
and keeps the monster's codename on the unique's placement (`ground`).
An unknown field, or fields without a ground, is refused at load. On
the real data the five fields hold 100 grounds (5,038 nests), 96 of them
with a world map guide entry (`wiring_enragedhunt_grounds_test.go`).
`huntingGrounds` and `spawnPoints` are exclusive. With `spawnPoints`
instead, a point is drawn around one of the native spawn points of the
uniques it names (owner, 2026-12-13: the seven field uniques' own
points, 66 in all; rows within 10 m of each other count as one point,
so Lord Yarkan's five Niya Remains rows are one), chosen at random. A
codename without an open-world spawn point is refused at load. With
neither, the point is drawn around any open-world nest of an ordinary
monster. Either way it is kept only if it is outdoor, not a safe-zone
region, not inside a town area (`regioninfo.txt`), on available ground,
grounded on the nav mesh, outside closed objects, and its whole leash
circle (8 probes) is clear of forbidden ground. There is no separation
between Enraged uniques (the 500 m rule was dropped in Phase 3.3). The
placement grounds the point again under the population lock, so
concurrent spawns each get their own gid; a refused placement retries.
One search makes at most `maxAttempts` (100) draws. A
miss retries every `retrySeconds` (30) until `retryWindowMinutes` (5)
after the wave's time, then the unique fails for good (logged). No
coordinate is ever announced.

**Leash and return (F16, F16.1, F16.2).** A unique that leaves its
`radiusMetres` (200 m), or reaches forbidden ground, walks home:

- it drops its targets and its help, takes no new target, no damage, no
  status and no knockdown (refused at plan time, so a batch is never
  half-applied);
- its HP, its contributions and its deadline stand; its natural recovery
  is held until it is home;
- its natural recovery and any damage over time are held: a DoT tick
  during the walk applies nothing and credits nobody (F38);
- a walk that cannot arrive replans every second; after `returnAttempts`
  (3) windows of `returnSeconds` (30 s), it is teleported to its
  validated spawn point (F41). The teleport keeps its HP, contributions
  and deadline, sends one position correction to nearby clients, and the
  unique is back to normal at once (it can be hit, it can target);
- an expiry or a cancellation still applies during the walk and wins
  over a pending teleport.

The native monsters' return is untouched. ChaseLeash is 0 for an
Enraged unique (its own leash owns the return), and the native homing
paths move it without restoring HP.

**Kill (F14, F35, F36).** A kill is the native one: the native kill
announcement, the Kill History, the achievements (under the base), the
Nasrun tokens, the guaranteed seal draws (the base's table), the seal
pity and the Magic POP tickets. The Nasrun lucky drops and quest kill
credit do not apply. EXP, SP and gold are the native kill's, computed
from the variant's level (the cap) and the reference's `ExpToGive`, with
the native distribution and no Enraged multiplier (F35). Berserk, Wolf
Hunt, the Winter EXP bonus and the kill counter run as on any kill
(F36): once per kill for the killer's side effects, per reward recipient
where the native rule is per recipient (the winter bonus is 20% of each
recipient's own EXP).

**Tracker and Kill History (F39).** A variant is its own Unique Tracker
row (after the native rows), named "Enraged <base> (STR|INT)", alive per
copy, with its region and no coordinate; the native row only ever shows
the native unique. The Kill History keeps the variant's name and build.
Achievements count under the native base.

**Expiry and cancellation.** An expired, cancelled or failed unique
leaves silently: no death, no kill notice, no reward. The removal
refuses a corpse, so a death that landed first stays a kill. A restart
cancels the running hunt (F4): no unique is recreated.

**Announcements (F17, F37).** One appearance line: the native unique
notice (0x3058 kind 5) with a tail `[u8 build][u16 len][zone utf8]`,
which the client prints through its own text key
`UIIT_PORT_ENRAGED_UNIQUE_APPEAR` (`port-copy.ts`, `"%s has appeared
in %s!"`, resolved like a textdata line) as `"[STR] Enraged <base> has
appeared in <zone>!"` (centre banner and chat; the zone from
`textzonename.txt`). The v1.150 tables have no such line
(`UIIT_MSG_APPEAR_UNIC` is `"[%s]has appeared."`, with no build or
zone).
The native five-byte kind 5 of an ordinary unique is unchanged. The
native kill notice is kept; `"[STR|INT] Enraged <base> has disappeared."` (chat)
at an expiry. No coordinate is ever sent; the placement point goes to
the server log only.

**Look (F34).** The build and name prefix ("[STR] Enraged ") and the
model scales (`modelScales`, one per unique, see F13) ship. The native skill aura (`auras.strSkillId` /
`intSkillId`) stays zero: the owner turned the four native candidates
down (Phase 3.3), then an effect-program aura (too heavy, floating).
The unique wears the players' native Berserk instead, a client-only look
(`enraged-berserk.ts`, Experimental "Enraged Berserk aura", on by
default): INT the Blue Berserk (`SYSTEM_CH_HWAN2MODE`), STR the orange
one two linked Blue Berserks take (`SYSTEM_CH_HWAN2LINKMODE`) with the
enraged Roc's body tint. Its looping effects sit on the unique's own
bones; a status colour shows over the tint, and death ends it at once.
A build that does not publish the Blue Berserk records shows nothing.
The flat ground ring that shipped before it is removed
(2026-12-22). `ring` stays an optional parameter (per build a native
selection ring texture slot and an RGB tint, `RefObjRow.groundRing`);
the shipped files set none.

**Debuff area (optional, off by default, #6718).** In combat, a
living Enraged unique casts an area around itself every 8 to 12 s (drawn
anew each time). Each cast draws one debuff out of seven (Division,
Decay, Weaken, Impotent, Dull, Panic, Combustion; the same list for STR
and INT, repeats allowed) and applies it for 10 s to eligible players
within 20 m. The usual monster area rules protect petrified players and
players the monster cannot detect. A rider takes the debuff directly.
Pets and transports are spared. The cast itself deals no damage.

- `debuffArea` holds it: `enabled`, `intervalSeconds`, `durationSeconds`,
  `chance`, `grade`, `radiusMetres` and `debuffs` (each name's native
  strength words, the Warlock's grade 9 rows). The production file ships
  the block with `enabled` false; absent or off, no area is cast. An
  invalid block is refused even while off. A change needs a restart.
- The debuffs land through the native status path
  (`action/enraged_debuff.go`), so the native cures of a grade 9 debuff
  apply. The chance of 200 is there to pass a resistance; the native roll
  keeps one byte of the chance, so the total must stay under 256: the
  file is capped at 200, and the victim's level counts as no more than
  the grade's own (90), or a level gap would push it over.
- Each cast sends `0x3FE4` (`item/wire/enragedblast.go`: unique, radius).
  The client draws Vampire Kiss's burst at that radius, just over the
  ground, for about 2 s: red for STR, azure for INT. An older client
  drops the unknown opcode and still gets the debuffs.
- The azure burst is derived by the asset build from the native red one
  (`scripts/build/effects/enragedBlastArt.mjs`). A build made before it
  draws no INT burst; the debuffs are unchanged.

**Name emblem.** Over the unique, the build shows as a native icon in
place of the text prefix (`emblem`: per build a client texture path and
the RGB of its label; the shipped files name the v1.696 STR and INT
scrolls, a red sword and a blue staff, with a red STR and a blue INT
label). The reference row carries it (`RefObjRow.nameEmblem`: texture,
the name without the build prefix, the build label and its colour). The
client draws the icon at the Party Monster mark's slot, 16 pixels left
of the overhead name, and shows that shorter name beside it. In the
target window the name drops the prefix too, and the icon with its
label follows the "Unique" grade. Until the icon has loaded (or when
the build did not publish it) the client keeps the full name and draws
no icon. The full name stays everywhere else: appearance and expiry
notices, Unique Tracker, Kill History and the Server Mission panel. The
two icons come from the pinned v1.696 `Media.pk2`
(`scripts/vsro/import_v1696_enraged_emblems.py`, build step
`importLaterEnragedEmblems`); v1.150 ships neither.

**Phase 4 interfaces.** The contribution table (`creditGID -> damage`)
is kept on the unique through the walk home; `World.Fate` reports each
unique's end with its time, for the ranked rewards.

**Ranked rewards (Phase 4, owner 2026-12-22, reviewed the same day).**
With a `rewards` block, a unique's death pays its best entries instead
of the native single winner. Without the block, a unique's death is a
native one.

- **Entries.** A party (by its persistent key: a re-formed party is a
  new entry, a leader change is not) or a player alone. Parties without
  EXP share count as one party. Each hit's effective damage (no
  overkill; pets, damage over time and reflected damage to their owner)
  goes to the entry its attacker stood in at the hit
  (`simulation/enraged_ledger.go`). An entry that struck less than
  `minDamagePercent` (5) of all the damage struck (every entry's,
  eligible or not; never renormalised over the ranked ones) never
  ranks. Entries rank by that damage; the first to hit wins a tie.
- **Eligibility.** A party member must have been in the party for
  `partyTenureSeconds` without a break (a player alone is exempt), stand
  within `rangeMetres` of the death on the flat, in its world, and be
  alive or dead for at most `deadGraceSeconds`. The beneficiaries are
  frozen at the kill, pets included. Each character is rewarded once,
  by its best entry. An entry with nobody eligible gives up its place
  and the ranks close up. Nobody eligible at all: a native death (the
  native winner's loot under the native 30 s reservation, native seals
  and pity, no table seal, no bonus), which an entry under the minimum
  share cannot reach.
- **Seals table.** `seals`, one per rank, pays each entry its Sun and
  Moon equipment at the level cap's degree (90 D9, 100 D10, 110 D11;
  degree 9 while `SRO_ABOVE_DEGREE9_DROPS_OFF` is on): `guaranteed`
  every kill plus one more for each of `chancesPercent` won, every draw
  independent (shipped: rank 1 one Sun + 25 % a second, three Moons;
  rank 2 10 % a Sun, two Moons + 25 % a third; rank 3 one Moon + 50 % a
  second). The native guaranteed-seal door picks the item (type, race,
  plus, options); the seals land after admission and the drop cap, so
  nothing takes them. With the table, the classic loot loses every
  native Moon and Sun (the unique seal guarantee's and the ordinary rare
  rolls') and the seal pity neither counts, forces nor resets; the Star
  stays rank 1's (`action/enraged_loot.go`).
- **Loot.** Rank 1 takes the unique's classic loot once, planned at its
  representative's level (the beneficiary who struck the most): gold,
  Magic POP cards, the Star and every once-per-kill native reward.
  Each lower rank makes its own draw of the ordinary loot (the unique's
  prepass, its assigned rows and its passes), keeps the ordinary
  families only (equipment without a seal, potions, cures, return
  scrolls, ammunition, elixirs, alchemy materials) and each item at its
  `ordinaryLootPercent` (100, 75, 50), with no once-per-kill hook (no
  gold, POP card, seal, pity, pet gear, Fellow loot, event box or earn
  row). Each rank also draws `bonusDraws[rank]` picks (3, 2, 1) from
  `bonusLoot`, weighted, without replacement, once per entry. The draw
  is the one Treasure Rush uses (`servermission/rewarddraw`). A `pool`
  entry is drawn at its weight, then one of its models uniformly. EXP
  and SP stay native, once per kill; the Devil's Spirit and Sabakun's
  jewel rolls keep their own rules.
- **Reservation.** Each rank's drops are its beneficiaries' for
  `reservationSeconds` (120), then public until the native decay (180 s
  after the drop). Only the beneficiaries take them, by hand or by pet,
  whatever party they stand in now. Nobody invited after the kill does.
  With item share on at the kill, a pickup goes round the beneficiaries
  by the native rotation rules (alive, same world, 1000 units). The gold
  split also covers only the beneficiaries. With item share off, the
  picker keeps it (`action/enraged_reservation.go`).
- **Presentation.** Every viewer sees a drop as its representative's.
  Each other beneficiary gets the native ownership release (0x31E2) for
  that drop, sent to it alone after the kill publishes. A beneficiary
  coming into range meets the drop without an owner, so its client and
  its pet offer the pickup.
- **Activity Honor.** With `honorPoints` and `SRO_ACTIVITY_HONOR` on,
  every eligible member of a rank earns the rank's points (20, 15, 10)
  under the `enraged-unique` source (`action/enraged_honor.go`). The
  ranking's eligibility is the honor's: 60 s in the party, in range,
  alive. No share of damage is asked, so a healer or a buffer earns as
  the striker does (owner, 2026-12-22). The credit is ranked: it counts
  toward the weekly ranking (the honor buff tiers) and raises the
  permanent balance. The existing global caps apply, with no cap of its
  own. One reference per kill pays each member once, and one account
  earns once per kill: at its best rank, for its character that struck
  the most there. The account's other characters keep their loot and
  are told why they earned no honor. The public rules list the points.
  While `honorPoints` is set, the event's uniques plan no Devil's Spirit
  honor (`nasrun-unique`), ranked or not. A death that ranks nobody pays
  no unique honor at all, while its ordinary loot, EXP and SP stay
  native. A block without `honorPoints` keeps that honor; zeros pay
  none. Nasrun's other rewards are unchanged. With Activity Honor off,
  everything else is paid.
- **Message log.** Once the settlement has ranked a death, the event
  announces it in the bottom-right message log alone, with no banner
  (`Presentation.Log`, the guide channel; owner, 2026-12-22;
  `action/enraged_notices.go`):
  `[Enraged Tiger Girl] Final Ranking`, then one line per rewarded
  place, `1. Rebrax's Party — 42.6%`. A party is named after its
  leader, a solo player by their name (in a job suit by the job alias,
  or "a player"), and each line gives the entry's share of all the
  damage. Nobody ranked: no line. Every beneficiary is
  also told privately, once its honor is paid, in two status lines of
  the same log, since a notice shows 100 characters: `[Enraged Tiger Girl] Your party ranked
  #2 with 28.3% of total damage.` and `You earned 4 Honor Points. Loot
  reserved for 2 minutes.` A solo player reads "You ranked". The honor is what was actually credited ("(daily cap
  reached)" when the caps cut it); a member who earned none is told why. With Activity Honor off, the second
  line has no honor sentence. The adapter reads the unique as killed only
  once the ranking reached it, or after the 5 s grace.
- **Unchanged.** The EXP split, the unique's killer (kill notice, Kill
  History, Unique Tracker, achievements) and the PK relief stay with
  the native winner. With `SRO_UNIQUE_DAMAGE_RANK` on, the damage
  ranking reads the same ledger. Each row shows as its party place the
  rank that rewarded it (none under the minimum share).

```json
"schedule": { "spawns": 4, "everyMinutes": 2 },
"rewards": {
	"eligibility": { "partyTenureSeconds": 60, "rangeMetres": 100, "deadGraceSeconds": 120 },
	"reservationSeconds": 120,
	"bonusDraws": [ 3, 2, 1 ],
	"pools": { "premiumMounts": [ "..." ], "premiumTransports": [ "..." ] },
	"bonusLoot": [
		{ "pool": "premiumMounts", "quantity": 1, "weight": 25 },
		{ "pool": "premiumTransports", "quantity": 1, "weight": 25 },
		{ "codename": "ITEM_MALL_NASRUN_ARCHEMY_MAGICSTONE_UMDU", "quantity": 1, "weight": 15 },
		{ "codename": "ITEM_ETC_E060517_MON_GENERATION_BOX", "quantity": 2, "weight": 15 },
		{ "codename": "ITEM_ETC_E060526_SUMMON_PARTY_SCROLL_A", "quantity": 2, "weight": 15 },
		{ "codename": "ITEM_ETC_E261225_REINFORCE_LUCK_POTION", "quantity": 1, "weight": 5 }
	],
	"minDamagePercent": 5,
	"seals": [
		{ "sun": { "guaranteed": 1, "chancesPercent": [ 25 ] }, "moon": { "guaranteed": 3 } },
		{ "sun": { "chancesPercent": [ 10 ] }, "moon": { "guaranteed": 2, "chancesPercent": [ 25 ] } },
		{ "moon": { "guaranteed": 1, "chancesPercent": [ 50 ] } }
	],
	"ordinaryLootPercent": [ 100, 75, 50 ],
	"honorPoints": [ 20, 15, 10 ]
}
```

Every bonus item is checked at load against the drop rules any monster
drop meets and pickability (as Treasure Rush's loot). `seals`,
`ordinaryLootPercent` and `honorPoints` need one entry per rank
(`bonusDraws`'s length); rank 1's ordinary percent is 100.

## Treasure Rush (`treasure-rush`)

`servermission/treasurerush`; the world adapter is `treasureWorld`
(`cmd/services/sro-gameworld/wiring_treasurerush.go`), the chests'
references `monster/treasure_chest.go`, their settlement
`action/treasure_chest.go`. Port-only, custom; it needs only
`SRO_SERVER_MISSIONS` (no Styria Clash, Christmas or other switch).

- **Waves.** `waves` waves `waveIntervalMinutes` apart, the first at
  once, in an event of `durationMinutes` (five waves, ten minutes apart,
  in the shipped files' hour). Each wave places
  `chests.<rarity>.perWave` Bronze, Silver and Golden chests (20 / 15 / 5
  in the shipped files) at random points of one region, drawn from `regions`
  without repeat until every region has had a wave (never the same
  region twice in a row). A region is a `#FIELD` section of
  `regioninfo.txt` (`townarea/fields.go`), named by its Korean section
  name: `장안필드` Jangan, `돈황필드` Donwhang, `호탄필드` Hotan,
  `동유럽` Constantinople, `중앙아시아` Samarkand. A sector with no
  neighbour in its section is left out (the shipped Jangan and Eastern
  Europe sections each list one far away).
- **Hunting grounds.** With `huntingGrounds.perWave` set (4 in the
  shipped files; 1 to 8, and the wave size must split evenly), a wave
  falls instead on that many hunting grounds: a ground is one region,
  an ordinary monster nesting in it (the Enraged hunt's grounds, #6634)
  and one world map guide tile painted for that monster holding one of
  its nests there (`world/guidearea`, generated from the client's
  guide), drawn uniformly among every region's, distinct, and away
  from the previous wave's while enough others remain. The wave's
  chests (20 Bronze, 15 Silver, 5 Golden in the shipped files; owner,
  2026-12-22) are shuffled and dealt evenly over its grounds (10
  each), and a chest's point is drawn around one of its ground's
  nests in the tile (within the nest's generate radius, 10 m when it
  names none), inside the region's field and the tile, through every
  point rule below: the client's tint of the monster's ground always
  covers the chests (owner, 2026-12-22). The
  notice names the grounds' regions once each ("... 40 treasure
  chests have appeared in Hotan, Jangan and Samarkand!"), the panel
  shows up to 14 grounds, newest wave first. When space runs out,
  grounds with chests take priority over cleared grounds. A region
  with no ground refuses the file. The shipped fields hold 260
  grounds.
- **Map zones.** The shipped `mapZone.radiusMetres` is 544 m, the
  half-diagonal of a 768 m guide tile rounded up. This covers the
  corners while the guide loads. With `huntingGrounds` and a map
  zone configured, each visible row with chests links to one zone,
  up to 14 at once. The server sends its
  monster as `guide`, the zone-only tone `gold` and the marker
  `treasure`, centred on the middle of its guide tile (fixed and
  public: no message gives a chest's point away, not even the last
  one's; review of #6635). The client
  tints the ground in the world map guide's yellow with the native
  treasure box icon (`icon/item/etc/e050618_treasurebox`); its row
  gets "Show on map". A ground whose chests are
  all gone leaves the map and its row stands muted.
- **Points.** A point is refused in a town (`#TOWN`) or a safe-zone
  region, off the walkable terrain or the navmesh, in water, inside a
  closed object or a building, where no monster may stand, or within
  `spawn.minSpacingMetres` of another chest. Each chest gets
  `spawn.maxAttempts` points per try; a refused chest tries again every
  `spawn.retrySeconds` until `spawn.retryWindowSeconds` after its wave
  started, then fails. The wave is announced once every chest of it is
  placed or failed, with the placed count; failed chests leave the
  gauge's total. A wave with no chest at all is still announced and the
  event goes on. Failures are logged once per wave, not once per try.
- **Chests.** A chest is a scripted monster reference
  (`MOB_TREASURE_RUSH_BRONZE` / `_SILVER` / `_GOLDEN`, ids 5004001-3)
  built at boot from the file: `hp` (5), the model of the `model` row
  at `modelScale`, and an optional ground ring (`ring.slot`,
  `ring.tint`; the shipped files set none). It
  never moves, never fights back, and takes exactly one damage from
  every hit, of any kind; no status, damage over time or knockback
  lands. Its name is "<Rarity> Treasure Chest". It shows no dot on the
  minimap or the world map, and no player-facing line ever carries its
  point. Changing a chest's HP, model, size or ring needs a restart:
  until then the engine refuses the event.
- **Loot.** The player whose hit destroys the chest wins it (a pet's or
  a summon's hit credits its owner). The chest pays nothing native: no
  experience, skill points, gold, loot table, honor, quest or
  achievement credit. It drops `draws` items (1 / 2 / 3) drawn from its
  `loot` table by `weight` without replacement. An entry names either a
  `codename` or a `pool`: a list in the params' `pools` block (at most
  8 pools of 32 items), from which the drawn entry hands out one model,
  uniformly, at the entry's `quantity`. A pool weighs its entry's weight
  whatever its size, so adding a model never changes how often the
  category comes out (owner, 2026-12-22). A quantity over the item's
  stack lands as several ground items, full stacks and the remainder,
  each under the same reservation: two Dracos or two Gacha Cards are two
  items (at most three stacks per pick). Every item, each pool model
  included, is checked at load against the item data and the shard's
  drop rules (elixir, material, degree and shop-only rules apply as to
  any monster drop) and must be pickable: an item authored canPick 0
  is refused, so the Gacha Card (`ITEM_MALL_GACHA_CARD`) passes only
  while `SRO_UNIQUE_POP_TICKET` lets ground cards be picked up (on by
  default). A refused item refuses the file. Picked up, every item keeps
  the rules of its kind: the Gacha Card binds to its character while
  `SRO_GACHA_EARN_SOURCES` runs, as a unique kill's card does, and
  trade rules are the item's own.
  The drops are the winner's alone for `reservationSeconds` (60, at
  most 120): no item-share party member, nor a member's pet, may take
  them, and the pickup rotation never hands them on. Then anyone may.
  The reservation lives in memory: after a restart the native 30 s
  rule applies.
- **Activity Honor.** A chest's `honor` (0 to 100; 1 for every rarity in
  the shipped files) is credited to its winner while
  `SRO_ACTIVITY_HONOR` is on, once per chest (ledger reference
  `treasure-rush:<event key>`), after the destroying hit's door, as a
  unique kill's honor is. It uses the `server-mission` source, so it
  credits the wallet only (unranked) and the shard's `server-mission` and
  total daily caps apply. With Activity Honor off it pays nothing, and
  the chest still drops its items.
- **Notices.** "Treasure Rush [Wave 2/5] - 20 treasure chests have
  appeared in Hotan!" when a wave is placed; "[Rebrax] has discovered a
  Golden Treasure Chest in Hotan!" for every Golden chest destroyed by a
  player. Both ride the engine's notice channel (banner and log); the
  client shows Server Mission notices one after another, as it does the
  Enraged appearances.
- **Gauge and details.** The gauge counts destroyed chests against the
  achievable total (every wave's chests less the failed ones). The
  detail rows name the wave ("Wave 2/5"), each revealed region with its
  standing chests ("Hotan: Bronze 9 | Silver 3 | Gold 1") and the next
  wave's countdown. A region is revealed only when its wave is
  announced.
- **End.** At `durationMinutes` every standing chest is removed
  silently; a wave due later never starts. A GM cancel or a restart
  removes them the same way. Drops already on the ground stay.
- **Operators.** Each placed chest is logged with its point
  (`server missions: Treasure Rush chest <gid> (ref <id>, key <key>)
  placed in region 0x<region> at x <x> y <y> z <z>`): a GM finds the chests
  there.
- **Models.** The server sizes and places a chest from its `model`
  row (`MOB_EVENT_PANDORA` in the shipped files) and names that row as
  its borrowed model. The NPC bake publishes each chest a look of its
  own under its reference (`scripts/build/char/treasureChests.mjs`),
  composed from native parts, which the client draws instead of the
  borrowed one. Every chest is the Pandora box's rig and clips (it
  hovers, and its death throws the lid open):
  - Bronze: the Qin-Shi tomb box mesh wearing the Pandora box's
    material;
  - Silver: the Pandora box mesh wearing the Qin-Shi box's material;
  - Golden: the Qin-Shi tomb box mesh wearing the texture of
    `drop_ch_equip`, as the v1.150 file `res/npc/treasurebox.bsr` pairs
    them (its UVs do not match the mesh), with the Qin-Shi box's opaque
    material: the item material's alpha cut-out would cut holes in it.
    The texels it cuts out take the Qin-Shi box's texture recoloured red
    and gold, and the box's inside (the lid's underside and the body's
    top, one UV island no outside face reads) takes it in a darker
    bordeaux (`scripts/build/char/treasureChestTexture.mjs`).

  The two box meshes are one model (the same vertices in the same order,
  the same UVs), so the Qin-Shi mesh takes the Pandora box's skin vertex
  by vertex. Every look stands at the
  Pandora box's characterdata scale, then at `modelScale` (1.0 / 1.2 /
  1.5). A build without the Pandora box (it comes with the VSRO stage)
  publishes none, and the chests keep the borrowed model.

Reward tables live in each chest's `loot` block of the operator file.
The development file's tables hold Vigor recovery grains, Instant and
Reverse Return Scrolls, party Monster Summon Scrolls and, from Silver up,
Pandora's Boxes. Silver and Golden hold Sabakun's jewel (weights 30 and
60) and Golden the Devil's Spirit magicstone (60). Silver and Golden
also hold the two premium pools and the Gacha Card (owner, 2026-12-22),
one of each at weights 5 / 5 / 2 against 330 and 375 for the other
rewards, Golden giving two of the model drawn:

- `premiumMounts`: Draco, Ostrich, Beetle, Fierce Tiger, Wild Boar,
  Unicorn (item mall rides; Rudolph and Pegasus stay Christmas rewards,
  and no level-105 model at the level-100 cap).
- `premiumTransports`: Behemoth, Buffalo, Dark Lizard, Five Horned
  Rhinoceros, White Elephant, Indian ox.

On the shipped Silver chest (two draws, total weight 342) the jewel
comes out in 18.6 % of chests, each pool in 3.2 % and the card in 1.3 %;
on the Golden chest (three draws, weight 387) the jewel and the
magicstone in 45.5 % each, a pool in 4.5 % and the card in 1.8 %. Over
the five waves (75 Silver, 25 Golden) that is about 25.3 jewels, 11.4
magicstones, 4.7 mounts, 4.7 transports and 1.9 cards per rush if every
chest is broken. For instance:

```json
"golden": {
	"perWave": 1, "hp": 5, "draws": 3, "model": "MOB_EVENT_PANDORA", "modelScale": 1.5, "honor": 1,
	"loot": [
		{ "codename": "ITEM_ETC_ALL_SPOTION_01", "quantity": 50, "weight": 75 },
		{ "codename": "ITEM_MALL_NASRUN_ARCHEMY_MAGICSTONE_UMDU", "quantity": 1, "weight": 60 },
		{ "pool": "premiumMounts", "quantity": 2, "weight": 5 }
	]
}
```

The Treasure Rush local test file
`config/servermissions/servermissions.treasure-local-test.json` is for
in-game checks: a one-step test mission (`/mission complete`), a
one-minute cooldown and preparation, three waves one minute apart of
two Bronze, one Silver and one Golden chest holding the development
file's tables, in a six-minute event. Its chests equal the development file's, so one
boot serves both.

```
SRO_SERVER_MISSIONS=on
SRO_SERVER_MISSIONS_FILE=config/servermissions/servermissions.treasure-local-test.json
```

## Operator file

The file is `SRO_SERVER_MISSIONS_FILE`, or
`config/servermissions/servermissions.json` when that is unset.
Standalone GameWorld builds include the production file and use it when
the default file is absent. An explicit path must exist. Invalid files
still fail validation. Restart GameWorld after changing Enraged Unique
scaling or Treasure Rush chest definitions so boot builds the references.

The default file is the live configuration. The live profile
(`config/shard-settings.json`) turns the switch on without naming a file
(owner, 2026-12-14). It holds the development file's nominal missions
(Legendary Blacksmith, PvP Championship, Trade Festival) and reward events
(Blacksmith's Blessing, the Enraged Unique Hunt, Treasure Rush), with the
same 4-hour cooldown, and no test kind (`TestServerMissionsDefaultFile`).

- It is decoded strictly and validated against the registered kinds.
- If it fails at boot, the engine keeps what it saved, but no new cycle
  starts until `/mission reload` loads a valid file.
- A reload that fails keeps the configuration in force.
- A reload that loads applies from the next mission cycle. Each cycle and
  each event instance keeps the snapshot it started with (F3).

The development file `config/servermissions/servermissions.dev.json` is
the owner's nominal test configuration:

- Legendary Blacksmith (`legendary-blacksmith`, kind `alchemy-success`):
  20 distinct items to +9 or higher before the day reset (each item
  counts once, whatever plus it reaches);
- the nominal PvP Championship (`pvp-championship`, kind
  `pvp-match-completed`): 50 matches, drawn only with `SRO_PVP_QUEUE` on;
- the nominal Trade Festival (`trade-festival`, kind `trade-delivery`):
  20 deliveries of 5 stars, traders' runs and thieves' hauls alike;
- two `test-timer` events, to exercise the random draw, the preparation
  and the cooldown;
- the Enraged Unique Hunt with the owner's nominal values;
- Blacksmith's Blessing with the owner's nominal values (120 minutes,
  +5 points, +50% kill EXP and SP, reminders at 10 and 1 minute).

It never runs unless `SRO_SERVER_MISSIONS_FILE` names it:

```
SRO_SERVER_MISSIONS=on
SRO_SERVER_MISSIONS_FILE=config/servermissions/servermissions.dev.json
```

A test keeps it out of the default path and keeps any future default
file free of test kinds.

The local test file `config/servermissions/servermissions.local-test.json`
is for in-game checks: Legendary Blacksmith for one item to +3, a one-minute
cooldown and preparation, and a two-minute test event.


The Enraged local test file
`config/servermissions/servermissions.enraged-local-test.json` is for in-game checks: a one-step test mission (`/mission complete`), a
one-minute cooldown and preparation, and the nominal schedule (four
Enraged uniques two minutes apart, STR and INT in turn, drawn from the
seven field uniques and Qin-Shi's guardians, one per hunting field;
they all summon, so the raised summons show), living 15 minutes, with
the nominal rewards block. Its scaling
equals the development file's.

```
SRO_SERVER_MISSIONS=on
SRO_SERVER_MISSIONS_FILE=config/servermissions/servermissions.enraged-local-test.json
```

## PvP Championship (`pvp-match-completed`)

`servermission/pvpchampionship`; the producer is the duel verdict's
observer (`action.PvpMatchObserver`, `action/pvpduel_observer.go`).

- **What counts.** A ranked PvP Queue match (1v1 or 2v2) that the duel
  completes (first to three round wins, or the round cap), whatever its
  verdict: a win or a void draw. The PvP Queue alone decides what a
  valid match is (owner, 2026-12-13); the mission adds no check of its
  own. One match is one point, whatever its fighters and rounds; rounds
  never count on their own.
- **What never counts.** What the duel does not complete: leash and
  logout forfeits, the server stop's void; and queue cancellations,
  spectators.
- **Independent of Activity Honor and the Elo.** A completed match is
  reported whether the Elo settled and whether any honor was paid or
  refused.
- **Deduplication.** The key is the verdict's instant (ns) with the
  boot's match id: the id starts again at 1 on every boot, so a match
  counted before a restart is never counted again and a new match with
  a reused id counts. A match ends once (`pvpDuelFinish` keeps the first
  verdict), so it is reported once.
- **Transaction.** The verdict runs on the duel's tick, outside any
  store door (the Elo and Activity Honor keep their own ledgers), so the
  contribution commits on its own (`AppendServerMissionContribution`,
  durable). A crash between the verdict and that commit loses at most
  that match's point. One commit per match is rare enough for the tick.
- **Deadline.** A verdict before the mission's deadline counts, even
  when the engine applies it later; one at or past it does not.
- **Switches.** `SRO_SERVER_MISSIONS` off: no observer. `SRO_PVP_QUEUE`
  off: the kind is unavailable (Availability, above), so the mission is
  never drawn and an active one fails quietly at the next boot.
- **Configuration.** No params; the count is `target` (nominal 50, in
  the development file). The local in-game test file
  `config/servermissions/servermissions.pvp-local-test.json` is two
  matches, a one-minute preparation and cooldown and the short test
  event:

  ```
  SRO_SERVER_MISSIONS=on
  SRO_PVP_QUEUE=on
  SRO_SERVER_MISSIONS_FILE=config/servermissions/servermissions.pvp-local-test.json
  ```

## Trade Festival (`trade-delivery`)

`servermission/tradefestival`; the producer is the trade settlement's
observer (`action.TradeDeliveryObserver`, `action/tradedelivery_observer.go`),
inside the trade's own door (owner decisions, 2026-12-13).

- **What counts.** A trade run whose intercity sales reach
  `params.stars` (5): one run is one point, whatever its route (a hot
  route adds nothing), its escort (hunters add nothing) or its
  transactions. Each trader delivers its own run, so four traders
  delivering five stars are four points. No individual cap and no
  reward of its own. Thieves contribute too (owner, 2026-12-21): a
  thief's haul of goods really stolen from player traders, resold at
  the thieves' merchant, is a run of its own (below).
- **A run** is the sales between two goods loads, as Job Honor reads
  it: a purchase into the summoned transport opens a new one. Sales
  never add up across runs, and a run counts at most once, ever.
- **A delivery** is a sale by a dressed player trader (never an AI
  caravan actor) of its own goods at a special merchant that is
  neither the thieves' nor the good's home shop, never Job War goods.
  Purchases, same-city sales and refused sales are not deliveries. A
  dressed player thief's sale of goods it does not own at the thieves'
  merchant is a delivery of its haul (never Job War goods).
- **A thief's haul** is a run too. A goods pickup into a transport that
  held none opens it. Later pickups join it. If tracking is missing
  or belongs to another model or generation, empty the transport
  before starting a new haul. Only real thefts keep it
  alive, by Job Honor's rule: goods of a player trader of another
  account that the thief's own account killed for
  (`grounditem.Item.LostTo`). One pickup of any other goods (an AI
  caravan's, hired or not; goods another killer or a monster dropped;
  an alias no character carries) spoils the whole haul: it is marked
  `Counted` and never counts. The thief's own shed haul picked back up
  is the haul it already holds and changes nothing. The stars are
  measured as a trader's: the haul's sold goods on the thief's
  transport.
- **Stars.** The caravan's own tier (`caravanTierRows`): the run's sold
  goods rated on the selling transport, under `SRO_TRADE_TIERS` (the
  fraction of the transport's full load) and without it (the native
  units tier) alike. A single stack from a 5-star transport is not
  five stars unless it is worth them on its own; a cargo partly stolen
  on the road delivers only what it still sells.
- **Transport model.** A run follows the transport model it was loaded
  on. A sale from another model joins nothing and counts nothing (a
  smaller or larger bag would move the measure of the stars); the run
  keeps its sales and resumes when the loading model is back, so a
  destroyed transport replaced by the same model carries on. A level
  gained on the road moves the bag's size as it does for the caravan.
- **Delivery time.** The sale that brings the run to the stars decides:
  it counts when a mission of this kind is active and before its
  deadline, also for a run loaded before the mission started. A run
  that reached the stars outside the mission has delivered: its later
  sales start above the threshold and count nothing.
- **Persistence.** The run lives on the character
  (`domain.Character.TradeDelivery`, schema 98): its `Seq` (one more per
  load), the transport model, the engine `Generation` it was loaded
  under, `Counted`, and one entry per good with its cumulative count
  (saturating far above any transport). It is written in the trade's
  door, so a restart keeps it with the transport and the cargo. Cargo
  loaded with the switch off has no run, and a re-enable reset (F6)
  leaves older runs behind (their generation no longer matches): such
  cargo counts nothing. From `Open` on, the engine gives producers the
  generation its pending boot reset will reach (`Engine.Generation`), so
  a run loaded before the first tick is never left behind by it.
- **Deduplication and transaction.** The key is the character and the
  run's `Seq`; `Counted` keeps the run from counting in a later
  mission. The contribution rides the sale's own commit
  (`AppendServerMissionContributionInDoor`): one durable commit per
  delivered run.
- **Switches.** `SRO_SERVER_MISSIONS` off: no observer, no run is
  written. Independent of Job Honor and Activity Honor. Nothing changes
  the trade's gold, EXP, honor or hot routes.
- **Configuration.** `params.stars` (1 to 5) and `target` (nominal 20,
  in the shipped and development files). The local in-game test file
  `config/servermissions/servermissions.trade-local-test.json` is two
  5-star deliveries, a one-minute preparation and cooldown and the
  short test event:

  ```
  SRO_SERVER_MISSIONS=on
  SRO_SERVER_MISSIONS_FILE=config/servermissions/servermissions.trade-local-test.json
  ```

## Blacksmith's Blessing (`blacksmith-blessing`)

`SRO_BLACKSMITH_BLESSING`, off by default and off in the live profile: only
with it on is the event drawn (Availability, above).

A reward event (owner decisions 2026-12-14): while an instance runs,
every equipment reinforcement in its division gets
`bonusPercentagePoints` added to its success chance, and (owner
2026-12-21) every monster kill's EXP and SP gets `expBonusPercent`
percent of the kill's own award added.

```json
{
	"id": "blacksmith-blessing",
	"kind": "blacksmith-blessing",
	"name": "Blacksmith's Blessing",
	"description": "Equipment reinforcement success rates and the EXP and SP from monsters are raised for every character in the world while the blessing lasts.",
	"preparationMinutes": 10,
	"params": { "durationMinutes": 120, "bonusPercentagePoints": 5, "expBonusPercent": 50, "expirationReminderMinutes": [10, 1] }
}
```

| Param | Default | Accepted |
| --- | --- | --- |
| `durationMinutes` | 60 | 1..1440 |
| `bonusPercentagePoints` | 3 | whole points 1..100 (the native roll reads whole percentages) |
| `expirationReminderMinutes` | `[10, 1]` | at most 8 distinct leads inside the run; `[]` for none |
| `expBonusPercent` | 0 (none) | whole percent 0..1000 of the kill's own EXP and SP (200: x3) |

**Kill EXP and SP** (`action.KillExpEvent`, installed from the same
board; `reward_group.go`): each party member's share of a monster kill
gets `expBonusPercent` percent of its own base award added (scroll
and other bonuses are not multiplied), as the winter Snow Flake Event's
+20%. The highest
bonus in force wins, never a sum. With `expBonusPercent` set, the start
adds "EXP and SP from monsters increased by N% for M minutes!" (also for
a later instance whose EXP bonus is higher), the panel a line "EXP and
SP bonus +N%", and the buff text its sentence.

**Calculation** (`alchemy.Catalog.Reinforce`, `ReinforceBonus.Event`):
the bonus joins the chance after the whole native calculation (the
elixir's authored byte or `SRO_ALCHEMY_RATES`, Lucky Powder, a Luck
charge, the skill and avatar bonuses, the native 10% floor and the
100% ceiling). A 0% chance stays 0%, the sum stops at 100%: 80 -> 83,
5 -> 10 (floor) -> 13, 99 -> 100. The draw, the protections (Immortal,
Astral, Steady, Magic Proof Stone), destruction and MaxPlus are
untouched. It applies to Weapon, Protector, Shield and Accessory
elixirs and to a Magic Cube supplying one; never to stones, Devil's
Spirits or any other alchemy (they never read it).

**Where the bonus lives**: a per-division board in memory
(`blacksmithblessing.Board`, installed as `action.Runtime.ReinforceEvent`
and `action.Runtime.KillExpEvent`)
that each attempt asks at its own server instant, inside its door. An
instance enters it once its running state is saved and leaves it once
its end or cancellation is saved (`EventRun.Do`); an instance past its
end grants nothing from that instant, even before the engine's next
step. Nothing is written per character, so every character in the
division has it, through death, teleport, instances and reconnection.
A restart starts the board empty, and the boot step puts the instances
still running back (`EventResumer`): the blessing goes on to the end it
already had, the downtime is not given back, and a reminder that passed
meanwhile is skipped.

**Overlap**: the highest bonus in force wins, never a sum (A +3 from
14:00 to 15:00 and B +5 from 14:15 to 14:45 give +3, +5, +3, then
nothing). Lines:

- the first instance: the engine's "has started!", then "Equipment
  reinforcement success rates increased by 3 percentage points for 60
  minutes!";
- another instance while one runs: "... increased to N percentage
  points for M minutes!" when its bonus is higher, else "... extended by
  M minutes!" (with "at N percentage points" when its bonus is lower)
  when it ends later, else nothing;
- "... ends in N minutes!" reminders only from the instance that ends
  the effective window (the latest due one when a step comes late);
- "has ended." only when no instance remains in force;
- a cancellation is silent, as for every kind.

The panel shows "Reinforcement bonus +3 pp" and the time-based gauge;
the buff board shows the v1.696 icon `icon/etc/event_probability_up.ddj`
(Event buffs, above).

**Statistics** (in memory, never on a roll): from the first instance's
start to the last one's end or cancellation, per starting plus,
attempts, successes, failures, destructions, Immortal and Magic Proof
Stone saves. The window ends with one log line:

```
level=info msg="servermission: Blacksmith's Blessing window ended (reinforcement statistics, port-only)" attempts=12 byPlus="+0 4/4/0/0/0/0 +5 6/2/4/1/1/0 +7 2/0/2/0/0/1" destroyed=1 division=... ended=... failures=6 immortalSaves=1 maxBonus=3 proofSaves=1 started=... successes=6
```

(`byPlus`: attempts/successes/failures/destroyed/Immortal/Proof Stone.)

**Local test** (with `SRO_BLACKSMITH_BLESSING=on`): `config/servermissions/servermissions.blessing-local-test.json`
(a one-target `test-counter` mission, one-minute preparation and
cooldown, a 3 minute +3 Blessing with reminders at 2 and 1 minute, and a
disabled 1 minute +5 one with no preparation: enable it, `/mission
reload`, `/mission skipcooldown` and `/mission complete` while the +3
runs to see +3, +5, +3, then the end).

## GM console (`/mission`, world-control grant)

| Command | Effect |
| --- | --- |
| `status` (or bare `/mission`) | The division's mission, events, file and save health |
| `start <id>` | Starts that mission and consumes its pool entry. An active mission is replaced: it ends as `replaced`, unlocks no event and starts no cooldown; its late contributions no longer count. Events go on. |
| `complete` | Completes the active mission. Draws and consumes an event. |
| `fail` | Fails the active mission. Draws no event; the next mission starts. |
| `progress <value>` | Adds to the progress without deduplication. Completes through the normal transition. |
| `skipcooldown` | Ends the cooldown; the next mission starts. |
| `reload` | Reads the file again (next cycle). |
| `cancel <eventInstanceId>` | Cancels a scheduled or running event. It is not returned to its pool. |

No command starts an event: an event is unlocked only by a mission's
success (F9). The GM lane logs each applied command with the GM, the
division, the text and the result.

## Persistence and restarts

The division's record is one meta plane (`serverMissions`,
`store/servermissions.go`). It holds the mission cycle, the frozen
configuration snapshot, the progress and counted keys, both pools, every
event instance, the instance counters and the contribution outbox.

- **Commit-or-revert.** Each engine step works on a copy and saves it.
  Only a saved copy is adopted. Notices and effects go out only after the
  save, so a failed save emits nothing and the step is retried.
- **Contributions.** A producer appends a contribution to the outbox
  inside its own door (`AppendServerMissionContributionInDoor`), so the
  counted action and its contribution are kept or lost together. Each
  entry names the mission instance that was active at the door. The
  engine applies entries in sequence, before it settles an expiry, and
  records the last applied sequence.
- **Deadline:** a contribution committed before the deadline counts,
  even when the engine applies it on a later tick past the deadline or
  after a restart. A contribution for another instance (an expired or
  replaced mission) never reaches the current one.
- **Restart with the switch on.** Nothing is reset. The boot step:
  - cancels a running event for good (F4), unless its kind lost nothing
    with the process and goes on (`EventResumer`: Blacksmith's Blessing);
  - cancels an event whose start passed during the downtime;
  - skips reminders that went stale (F8);
  - fails an expired mission silently and starts a fresh one, until the
    next day reset (F5);
  - fails an active mission whose kind became unavailable the same way,
    with a log line (Availability, above).
- **Switch turned back on.** A boot with the switch off marks a division
  that ran the engine. The next enabled boot resets the mission, events,
  cooldown and pools, and starts a fresh mission (F6). The instance
  counters carry on, so no id is reused. Reward ledgers are not touched.
- **Durability.** Every commit that carries a Server Mission plane (an
  engine step, an in-door contribution, an item identity) is durable in
  both commit modes (`store/durable_commit.go`).
  - Synchronous door (the default): a nil return is on disk.
  - `SRO_STORE_ASYNC_COMMIT=1`: such a commit drains the writer queue
    and applies on the caller, under the store lock. Earlier batches
    reach disk first, so the prefix rule holds, and the door answers
    only once the commit is on disk.
  - A writer whose head batch keeps failing refuses the durable commit:
    an engine step is dropped and retried, and a gameplay door's changes
    stay pending for its next commit, as on a dead disk.
  - Every other commit keeps its mode.
- **Writer failure after a native answer.** With
  `SRO_STORE_ASYNC_COMMIT=1` and a writer that keeps failing, a gameplay
  door whose durable commit is refused has already sent its native
  answer when the refusal comes back. The door's change and its
  contribution stay pending together for the door's next commit; a crash before then loses both, never one without the other.
  The player saw a result the disk does not hold, as with any change on
  a dead disk.
- **Cost of a durable commit.** In asynchronous mode a durable commit
  drains the writer queue and writes on the caller, under the store
  lock: it costs one disk round trip in the door. A producer must be
  rare (one success, not every hit), and the engine steps are (a state
  change; a step that changes nothing saves nothing). A future high-frequency producer
  (per hit, per kill) must not contribute through the in-door outbox
  one durable commit at a time: it batches, or reports through the
  engine's step.
- **RecordID precision.** Item identities are uint64 and stay exact in
  the store and the outbox (never a float); an operator restore that
  brings back an old item can repeat a RecordID, which can only
  under-count a mission, never over-count it.
- **Notices:** delivery is at most once. A notice leaves only after its
  state is on disk, and a crash between the save and the send loses it.
  The boot never replays a stale notice (F8).

## Notices

The engine's categories follow spec §8:

| Category | Chat | Centre |
| --- | --- | --- |
| New mission | yes | yes |
| Success and event reveal | yes | yes |
| Failure | yes | no |
| Reminders | yes | no |
| Event start | yes | yes |
| Event end | yes | no |

Every notice goes to the division as information, not as an alert
(owner, Phase 3.3), on its own channel 0x86
(`wire.MissionNotificationFrame`): the notice banner in the centre of
the screen on the blue warning plate, and the message log in the
[Guide] tips' light blue (owner, after the in-game test); never chat,
never the red alert plate. The table above is the target
presentation; the chat-only rows wait for Phase 5. The native unique
appearance notice of an Enraged unique keeps its own presentation.

Cancellations send no notice.

An event kind that implements `EventLifecycleNotices` (answering true)
words its own lifecycle: the engine then sends neither its "has
started!" nor its "has ended." line for the kind's instances, and the
kind sends them through `EventRun.AnnounceStart` / `AnnounceEnd` (the
same wording, category and presentation) only when they are true, for
instance not when a second instance merely extends a running one. Its
other lines go through `EventRun.Announce`. A kind without it keeps the
engine's lines unchanged; only Blacksmith's Blessing implements it.

## State sync and gauge (Phase 5)

The engine publishes its division's view on the port-only S->C opcode
**0x3FE3** (`wire.ServerMissionFrame`), a JSON body
(`servermission.View`):

- `state`: the whole view (the active or last mission with its cooldown,
  the live events and up to 8 ended ones). Sent at login (the entry
  chain), again when a teleport's scene goes live
  (`enterworld.Deps.SceneReentryFrames`: a loading scene receives no
  division push, so a sync sent during the loading screen never reached
  the client, which keeps its copy across the teleport), and on every
  committed step that changes more than the mission's count.
- `progress`: the active mission's count only, coalesced by the wiring
  to at most one per second.

Each frame carries the state's `generation` and `revision`; the client
applies a frame only when it is newer, and a count only to its own
active mission. Names and descriptions are the operator file's, cut to
64 and 512 bytes (F48). An event handler may implement
`EventDisplayer` to show its progress (`done`/`total`) or end time;
`test-timer` gives its end time. The snapshot's presence is the shard's
word that the engine runs: there is no client switch.

The client draws a compact gauge in the right column under the minimap
(owner F44-F49):

- Under the Christmas gauge when that one is present (shown, or closed
  to its snow icon); otherwise in the first slot. No empty slot is
  reserved; with the engine off the column is unchanged.
- One line by priority (F47): a running event (the latest; the others
  are counted in the tooltip), then an event's preparation, then the
  active mission, then the cooldown. The bar fills green for the
  mission (the native `winter_count_gage` art), orange counting down to
  the event, blue for the event, grey counting down the cooldown.
- The globe (the later dungeon map's teleport sign,
  `interface/worldmap/dungeon/map_world_icontel`, v1.188/v1.696, published
  by the v1.696 world-map guide import) opens and closes the detailed
  panel. The cross hides the gauge for this character on this shard (a
  local preference, kept until restored); the restore icon (v1.150's
  `icon/etc/qstinfoic_3`, 40x40, in the runtime CIF image catalogue) then
  joins the icons under the minimap.
- The Experimental row "Server Missions" (on by default) hides the whole
  UI; it changes neither the notices nor participation.

The detailed panel is the HUD's panel "Server Mission": one movable
window in the standard frame, in the Changelog window's look (owner,
2026-12-21), updated in place (`foundation/ui/server-mission-panel.ts`
builds it, `hud/server-mission-window.ts` draws it). On top, the
mission: "CURRENT MISSION" and its time left (or "LAST MISSION" and the
wait for the next one), its name with its counter and unit ("12 / 20
items") and bar, and its description as bullets, ending while it runs
with "Success starts a server event for everyone.". Under "EVENTS", one
foldable section per live event and per ended event of this mission:
its strip shows the name, a state badge (LIVE, UPCOMING, ENDED,
CANCELLED) and its counter with unit or its countdown; open, its bar,
its description as bullets, its plain detail rows and its rows with a
badge or a map zone ("Show on map" opens the world map on that zone
with the "Mission zones" box ticked); folded, its one-line summary.
Running and upcoming events open, ended ones folded; "Collapse all" /
"Expand all" folds every section. Folds are kept by event instance
across syncs. Times are server time (the foot). The panel and the gauge
are independent: hiding one leaves the other. The panel closes when the
engine's state goes away or the Experimental row is turned off. Past
the screen's height less a margin, its lines scroll (wheel and the
standard scrollbar).

Cost: nothing runs while the panel is closed. While it is open, its
model is built again only on a new sync or a new shown second, and its
layout (wrapping and text measures) only when the model, the folds or
the width change; other frames paint the kept lines.

The view fields behind it, all optional (a client that predates them
ignores them):

| Field | Where | Meaning |
| --- | --- | --- |
| `unit` | mission (operator file `unit`, at most 16 bytes) and event (`EventProgress.Unit`) | what the counter counts |
| `summary` | event (`EventProgress.Summary`, cut to 64 bytes) | the folded section's line |
| description line breaks | operator file | each `\n` starts a bullet (at most 4 shown; the shipped files keep lines short, `TestShippedPanelCopy`) |

### Event details

A running event's kind may add its own lines to the panel, under the
event's generic lines, without any change to the engine, the sync or
the client: its `EventDisplayer.Display` returns
`EventProgress.Details`, a list of `DetailRow`:

| Field | Meaning |
| --- | --- |
| `Label` | left text (cut to 64 bytes) |
| `Value` | right text (cut to 64 bytes) |
| `Tone` | the value's colour: `""` plain, `good`, `bad`, `muted` (any other is plain) |
| `UntilMs` | optional server instant; the client counts down to it on its own clock, after `Value` |
| `Badge`, `BadgeTone` | optional short tag before the label (at most 8 bytes) and its colour: the row tones or `info` (blue), a badge's only |
| `Zone` | optional 1-based index into the event's map zones: the row's "Show on map" (0 or out of 1..16: none) |

Details are optional, at most 16 per event (the view drops the rest),
and never repeat the generic fields (progress `Done`/`Total`, the end
`EndsAtMs`). They are rebuilt whenever the engine publishes the whole
state, which every kept change to an event's state does. The
`test-timer` kind shows the rows its operator file lists in
`params.details` (`label`, `value`, `tone`, and `untilSeconds`, a
countdown from the event's start), or without them its duration and a
countdown to its halfway point.

### Event buffs

A running event's kind may also put a timed reward buff on every
player's buff board: `EventProgress.Buff` (`EventBuff`), sent as the
event's optional `buff` field of the same 0x3FE3 state (a client that
predates it ignores the field; no new opcode):

| Field | Meaning |
| --- | --- |
| `Key` | the slot's name (at most 32 bytes); one slot per key |
| `Icon` | a published image path, `v1696/icon/etc/x.ddj` or `icon/...` below `Media` (at most 128 bytes, lower case, `.ddj`) |
| `Title`, `Text` | the tooltip's first lines (title cut as a name, text to 256 bytes) |
| `Level` | the strength that ranks instances of one key |
| `UntilMs` | the server instant the instance's effect ends |

A buff with an empty or oversized key or icon is dropped whole. The
client (`foundation/gameplay/server-mission-buff.ts`) draws one slot per
key, wearing the strongest instance still in force (highest `Level`,
then the latest `UntilMs`): its title, its text and "Remaining time:
HH:MM:SS" to its `UntilMs`, counted on server time from the sync's
receipt. The slot leaves at that instant even before the sync that ends
the instance, cannot be cancelled, and does not depend on the
Experimental "Server Missions" row (the row hides the mission UI, never
an effect the player has). Reconnects and teleports restore it from the
entry and reentry snapshots.

### View bounds

The client's decoder refuses a state sync past 32 KiB or 64 events, and
a refused frame ends the session; the state is durable, so an unbounded
view would end every login of the division. The server's one encoder
(`encodeView`) therefore keeps every sync inside both bounds. Past
them it sheds, only until the view fits: the events' details, map zones
and summaries, the ended events (oldest first), the events' descriptions, then the live
events past what fits (scheduled before running). The state keeps
every event; only that frame shows fewer. A golden
(`servermission/testdata/server-mission-bounded-view.json`, shared with
the client's `tests/fixtures/native` by `check:shared-fixtures`) is
what the server sends for the heaviest state, and the client test
decodes it.

### Ordering, resync and coexistence (Phase 5, step 4)

- **Ordering.** A sync applies only when its `generation` is higher, or
  equal with a higher `revision`; a count applies only to the held
  active mission of the same instance. A newer state replaces a count
  the wiring still holds, and a snapshot is never older than the last
  sync published before it, so a late count is stale on arrival.
- **Resync.** Login and every teleport's game-ready send the whole
  state; a restart keeps `generation` and `revision` (they are
  persisted) and the client clears its copy at every new login.
- **Christmas coexistence.** The native Christmas gauge keeps the first
  slot under the minimap and the mission gauge stands under it, moving
  up when the Christmas gauge goes. Both systems' switches are
  independent.
- **Switch off.** No hook is installed, no 0x3FE3 frame is ever sent,
  `/mission` answers that the engine is off, and the client shows no
  gauge, icon or panel: the column keeps its native rule (the Christmas
  slot always reserved).

Tests: `servermission` (`view_test.go`), `sro-gameworld`
(`wiring_servermission_test.go`), `enterworld`
(`worldready_hub_test.go`, the reentry frames), and the client's
`tests/runtime/server-mission*.test.mjs`.
