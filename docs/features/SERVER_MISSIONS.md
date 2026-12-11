# Server Mission Engine (port-only, custom)

`SRO_SERVER_MISSIONS`, off by default. Phase 1 of the owner's Server
Mission Engine specification (2026-12-11): the generic engine only. The
Alchemy Challenge objective, the Enraged Unique Hunt event, rankings,
rewards and the client HUD come in later phases, each behind the same
switch.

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

Phase 1 registers only the test kinds (`servermission/testkinds.go`):

- `test-counter`: a mission moved by contributions or `/mission progress`;
- `test-timer`: an event that lasts `params.durationSeconds`.

## Operator file

The file is `SRO_SERVER_MISSIONS_FILE`, or
`config/servermissions/servermissions.json` when that is unset. No file
ships in Phase 1.

- It is decoded strictly and validated against the registered kinds.
- If it fails at boot, the engine keeps what it saved, but no new cycle
  starts until `/mission reload` loads a valid file.
- A reload that fails keeps the configuration in force.
- A reload that loads applies from the next mission cycle. Each cycle and
  each event instance keeps the snapshot it started with (F3).

A test file:

```json
{
	"cooldownMinutes": 240,
	"reminderMinutes": [5, 1],
	"missions": [{ "id": "m1", "kind": "test-counter", "name": "Test Mission", "target": 3 }],
	"events": [{ "id": "e1", "kind": "test-timer", "name": "Test Event", "preparationMinutes": 10, "params": { "durationSeconds": 3600 } }]
}
```

## GM console (`/mission`, world-control grant)

| Command | Effect |
| --- | --- |
| `status` (or bare `/mission`) | The division's mission, events, file and save health |
| `start <id>` | Starts that mission. Refused while one is active. Consumes its pool entry. |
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
- **Contributions.** A contribution is appended to the outbox under the
  store lock and committed with its producer's records. Later phases
  will add an in-door variant, so the counted action and its
  contribution are kept or lost together. The engine applies entries in
  sequence and records the last applied sequence.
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
- **Durability.**
  - With the store's synchronous door (the default), a save is on disk
    when it returns.
  - With `SRO_STORE_ASYNC_COMMIT=1`, a save is queued. A crash keeps a
    prefix of the commit sequence, so the last steps may be lost whole,
    never partly.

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

Every notice goes to the division as the native notification
(`wire.NotificationFrame`: banner and chat). The native client has no
global chat-only notice; the chat-only presentation awaits the owner's
decision (Phase 0 report, F31).

Cancellations send no notice.
