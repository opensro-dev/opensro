# Server Mission Engine (port-only, custom)

`SRO_SERVER_MISSIONS`, off by default. The generic engine of the
owner's Server Mission Engine specification (2026-12-11): a mission (an
objective) whose success unlocks a reward event. The production mission
and event kinds (`alchemy-success` for Legendary Blacksmith, the Enraged Unique Hunt) plug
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
- `test-counter`: a test mission moved by contributions or
  `/mission progress`;
- `test-timer`: a test event that lasts `params.durationSeconds`;
- `pvp-match-completed`: PvP Championship (PvP Championship, below),
  available only with `SRO_PVP_QUEUE` on;
- `trade-delivery`: the Trade Festival (Trade Festival, below).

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
   `EndsAtMs` and its own panel lines (`Details`). It must not change
   the state it reads.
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
a successful native reinforcement brings to exactly
`params.targetPlus` while the mission is active. `target` is the
number of items; `name`, `description` and the day reset are the
engine's.

- **Eligible:** weapons, shields, armor and accessories of every degree.
  The Devil's Spirit and every other enhancement system are out.
- **Counts:** a success that reaches the target from the plus below it,
  before the mission's deadline.
- **Does not count:** a failure; a success to another plus; an item
  already at the target without a new success; a transfer; GM-made,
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

## Operator file

The file is `SRO_SERVER_MISSIONS_FILE`, or
`config/servermissions/servermissions.json` when that is unset. No
default file ships.

- It is decoded strictly and validated against the registered kinds.
- If it fails at boot, the engine keeps what it saved, but no new cycle
  starts until `/mission reload` loads a valid file.
- A reload that fails keeps the configuration in force.
- A reload that loads applies from the next mission cycle. Each cycle and
  each event instance keeps the snapshot it started with (F3).

The development file `config/servermissions/servermissions.dev.json` is
the owner's nominal test configuration:

- Legendary Blacksmith (`legendary-blacksmith`, kind `alchemy-success`):
  20 distinct items to +10 before the day reset;
- the nominal PvP Championship (`pvp-championship`, kind
  `pvp-match-completed`): 100 matches, drawn only with `SRO_PVP_QUEUE` on;
- the nominal Trade Festival (`trade-festival`, kind `trade-delivery`):
  50 deliveries of 5 stars;
- two `test-timer` events, to exercise the random draw, the preparation
  and the cooldown.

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
- **Configuration.** No params; the count is `target` (nominal 100, in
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
  reward of its own.
- **A run** is the sales between two goods loads, as Job Honor reads
  it: a purchase into the summoned transport opens a new one. Sales
  never add up across runs, and a run counts at most once, ever.
- **A delivery** is a sale by a dressed player trader (never an AI
  caravan actor) of its own goods at a special merchant that is
  neither the thieves' nor the good's home shop, never Job War goods.
  Purchases, same-city sales, refused sales and thief sales are not
  deliveries.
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
  (`domain.Character.TradeDelivery`, schema 97): its `Seq` (one more per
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
- **Configuration.** `params.stars` (1 to 5) and `target` (nominal 50,
  in the development file). The local in-game test file
  `config/servermissions/servermissions.trade-local-test.json` is two
  5-star deliveries, a one-minute preparation and cooldown and the
  short test event:

  ```
  SRO_SERVER_MISSIONS=on
  SRO_SERVER_MISSIONS_FILE=config/servermissions/servermissions.trade-local-test.json
  ```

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
  - cancels a running event for good (F4);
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
presentation; the chat-only rows wait for Phase 5.

Cancellations send no notice.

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

The detailed panel (step 2) is the HUD's panel "Server Mission": one
movable window in the standard frame, no tabs, updated in place. It
shows the mission (name, description, status, progress, start and end,
time left, and that its event is revealed at the success; or its
cooldown to the next mission), every live event (countdown and start,
or progress and time left) and the ended events of this mission with
their result (finished or cancelled). Times are server time. The panel
and the gauge are independent: hiding one leaves the other. The panel
closes when the engine's state goes away or the Experimental row is
turned off. Past the screen's height less a margin, its lines scroll
(wheel and the standard scrollbar).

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

Details are optional, at most 16 per event (the view drops the rest),
and never repeat the generic fields (progress `Done`/`Total`, the end
`EndsAtMs`). They are rebuilt whenever the engine publishes the whole
state, which every kept change to an event's state does. The
`test-timer` kind shows the rows its operator file lists in
`params.details` (`label`, `value`, `tone`, and `untilSeconds`, a
countdown from the event's start), or without them its duration and a
countdown to its halfway point.

### View bounds

The client's decoder refuses a state sync past 32 KiB or 64 events, and
a refused frame ends the session; the state is durable, so an unbounded
view would end every login of the division. The server's one encoder
(`encodeView`) therefore keeps every sync inside both bounds. Past
them it sheds, only until the view fits: the events' details, the
ended events (oldest first), the events' descriptions, then the live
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
