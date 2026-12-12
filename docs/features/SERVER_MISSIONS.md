# Server Mission Engine (port-only, custom)

`SRO_SERVER_MISSIONS`, off by default. The generic engine of the
owner's Server Mission Engine specification (2026-12-11): a mission (an
objective) whose success unlocks a reward event. The production mission
and event kinds (the Alchemy Challenge, the Enraged Unique Hunt) plug
into it on their own branches; rankings, rewards and the client HUD
come in later phases, each behind the same switch.

## What the engine does

Each division runs its own engine (owner decision F1):

- One mission at a time, drawn from the **mission pool**, valid for its
  `validityMinutes` (default 24 h).
- When its target is reached, the mission completes once. An event is
  drawn from the **event pool** and scheduled after its
  `preparationMinutes` (default 10). The **cooldown** (default 4 h)
  starts at the success. The next mission starts when the cooldown ends,
  whatever the events are doing (F7).
- An incomplete mission fails at its expiry. It draws no event, and the
  next mission starts at once with a full validity.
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

- `test-counter`: a test mission moved by contributions or
  `/mission progress`;
- `test-timer`: a test event that lasts `params.durationSeconds`.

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
the engine's test configuration:

- a `test-counter` mission of 3, valid for 24 hours (`/mission progress`
  moves it);
- two `test-timer` events, to exercise the random draw, the preparation
  and the cooldown.

It never runs unless `SRO_SERVER_MISSIONS_FILE` names it:

```
SRO_SERVER_MISSIONS=on
SRO_SERVER_MISSIONS_FILE=config/servermissions/servermissions.dev.json
```

A test keeps it out of the default path and keeps any future default
file free of test kinds.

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
  - fails an expired mission silently and starts a fresh one with a full
    validity (F5).
- **Switch turned back on.** A boot with the switch off marks a division
  that ran the engine. The next enabled boot resets the mission, events,
  cooldown and pools, and starts a fresh mission (F6). The instance
  counters carry on, so no id is reused. Reward ledgers are not touched.
- **Durability.** Every commit that carries a Server Mission plane (an
  engine step, an in-door contribution) is durable in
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
(owner, Phase 3.3), on its own channel 0x85
(`wire.MissionNotificationFrame`): the notice banner in the centre of
the screen on the blue warning plate, and the message log in the
[Guide] tips' light blue (owner, after the in-game test); never chat,
never the red alert plate. The table above is the target
presentation; the chat-only rows wait for Phase 5.

Cancellations send no notice.
