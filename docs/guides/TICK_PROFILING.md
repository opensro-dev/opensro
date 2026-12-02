# Tick profiling: capture and reconcile a live tick budget

Why the live tick costs what it costs, in exact milliseconds per tick,
with no assumptions and no blind spots. This is the read the 10 ms
budget (#2150) is planned and accepted against; the epic carries the
current targets table. It replaces the hand analysis of 2026-11-07,
which assumed its tick counts, lost time to pprof's node dropping,
and misread a scheduler profile as 27 ms of runnable wait per tick
(the raw trace held 17 ms over all 51 ticks).

Three sources, reconciled, never merged silently:

- **Exact zone totals.** `/transport/metrics` carries `tick_zones`:
  every tick zone's cumulative count and milliseconds since boot
  (phases, divisions and their sub-steps, hooks and their action
  steps). Two snapshots diffed give exact ms/tick - no sampling, no
  histogram bucket midpoints.
- **The CPU profile**, reduced with no node dropping: every sample
  counts, and a function's cumulative time credits each sample once
  per distinct function on its stack.
- **The execution trace**, integrated for the tick goroutines (stacks
  through `Ticker.runScheduledTick` / `Ticker.runDivision`): running,
  runnable and blocked time per tick, with the top stacks for the
  runnable and blocked waits.

The tool is `sro-tickbudget` in `apps/server/tools/tickbudget` (its
own Go module, so the server module gains no dependencies):

```
cd apps/server/tools/tickbudget
go build -o sro-tickbudget .
```

## 1. Capture

```
./sro-tickbudget capture --ssh USER@HOST --out capture-2026-11-08
```

Add `--ssh-identity KEYFILE` when the host takes a key that is not
ssh's default (the deploy key): ssh then offers that key only.

This runs the whole sequence on the host in a private `/tmp`
directory that is deleted when it ends (the files hold player names
in stack samples - never copy a capture into this repository):

1. metrics, a 30 s CPU profile, metrics;
2. metrics, a 5 s execution trace, metrics;
3. a heap pull, 60 s, a second heap pull and metrics.

The bracketing metrics snapshots are what make the windows exact:
each profile is scaled by the tick count measured around it, not by
a duration someone typed. `--pprof` (default `127.0.0.1:8792`) and
`--metrics` (default `127.0.0.1:8788`) name the host-local service
addresses. Both must be loopback - the pprof listener exposes the
whole process - and the tool refuses anything else before it fetches
a byte. The ssh target exists only on your command line; no host name
or address belongs in the repo.

A capture takes about 95 seconds. Take it while the world is under
the load you want to explain, and note the live session count the
budget prints - a budget without its load is not comparable.

## 2. Analyze

```
./sro-tickbudget analyze capture-2026-11-08
./sro-tickbudget analyze --targets targets.json capture-2026-11-08
```

It prints the budget, writes `budget.json` next to the capture (the
machine-readable form of everything below), and with `--targets` - a
JSON object of zone key to ms/tick, the #2150 table's shape - adds a
now / target / gap read per zone.

A directory assembled by hand analyzes too: any two metrics snapshots
(`metrics-*.json`, or `m0.json`/`m1.json`), a `cpu.pb.gz` and a
`trace.out` are picked up by name. Snapshots from before the zone
ledger (no `tick_zones`) still read: the zone rows skip and the
profile/trace checks that can run, run.

## 3. Reading the table

```
window: 609 ticks, 38152.4 ms of tick wall (62.648 ms/tick mean), ...
write waits (window; a percentile reads as its bucket's upper bound, ...):
  pong_wait_ms         118 samples, p50 2 ms, p99 10 ms, max since boot 131.500 ms
  tick_write_hold_ms   121034 samples, p50 50 ms, p99 150 ms, max since boot ...
zones (ms/tick, exact from tick_zones):
  phase:total                     56.120
    phase:before_hooks             5.9..
      before_hook:monster-actions  5.8..
      unattributed (before hooks)  0.1..
    phase:divisions               28.4..
      division:global-official    28.1..
      unattributed (divisions)     0.3..
      sub:monsterLeg              13.5..
      ...
      unattributed (sub-steps)     2.1..
    phase:hooks                   19.8..
      hook:action                 18.9..
        step:action/advancePets    4.2..
        ...
        unattributed (action)      1.0..
      unattributed (hooks)         0.2..
    phase:commit                   1.9..
    unattributed (phases)          0.0..
```

- The **tick wall** in the first line is measured from the tick's
  schedule stamp, so it includes how late the tick started. A tick
  that overruns makes the next one late: the wall mean then reads
  above `phase:total`, and the difference is the lateness.
- **Write waits** are the server's share of a player's ping.
  `pong_wait_ms` is the time from a PING read off the wire to the
  write that carried its PONG; `tick_write_hold_ms` is how long the
  tick's write window kept a session's writer held. Neither includes
  the network. A capture from a server that does not serve them says
  so in this place.
- The phases nest under `phase:total`; divisions and their sub-steps
  under `phase:divisions`; a hook under the phase that runs it
  (`before_hook:` under `phase:before_hooks`, `hook:` under
  `phase:hooks`); a step under the hook it names
  (`step:<hook>/<step>`). Sub-step keys are global (they name the
  sub-step, not its division), so they read as a group. A capture
  from before steps named their hook prints them as one group under
  `phase:hooks`, and reads its hooks against both hook phases.
- Every container prints an **unattributed** row: parent minus the
  sum of its children, for each hook that has steps too. That is real
  time no child zone claims - dispatch, waiting on shard workers, work
  between zones. A budget that does not print it is hiding it.
- Under the table, the CPU profile's top cumulative functions; the
  **process CPU by goroutine owner** (the tick goroutines as one row,
  then the collector, the session read and write loops, the store:
  every sample under exactly one owner); the top frames under each
  zone (the zone's own function and what it calls, never the frames
  above it); then the trace's running / runnable / blocked per tick
  with the top blocking and runnable stacks.

## 4. Reconciliation: the BLIND SPOT lines

Six checks print PASS, FAIL or SKIP with their numbers:

- (a) the phases sum to `phase:total` within 2%;
- (b) the trace's on-tick wall time per tick for the tick goroutines
  (running, runnable and blocked together) agrees within 15% with the
  zones over the trace's own window. The zones are wall time: a tick
  waiting for a lock is inside its zones for that wait. Comparing the
  running time alone failed every capture whose tick contended a lock;
- (c) CPU per tick from the profile agrees with the trace's running
  time within 15%;
- (d) runnable and blocked time per tick are reported, with the top
  stacks (this is the check that would have caught the 27 ms misread:
  scheduler latency is not runnable wait);
- (e) children never exceed their parent;
- (f) no container leaves more than a tenth of itself (and more than
  1 ms a tick) to its unattributed row. A hook whose steps leave more
  is a hole in the ledger: the fix is a step around the unclaimed
  work, not a wider tolerance.

Every FAIL prints as a **BLIND SPOT** line naming the two disagreeing
sources and both numbers. The tool never picks a winner: a
disagreement means one source is being misread, and naming it is the
fix's starting point. A missing source is a SKIP, never a silent
pass - a capture without a trace cannot fail (b), and says so.

Two reading notes:

- The tick goroutines are the coordinator plus the shard workers
  that actually ran a division in the window. An idle shard never
  enters `runDivision`; its channel wait is not tick time and is not
  counted as blocked.
- Blocked time for the coordinator is mostly waiting for shard
  workers to finish a tick's divisions. Read it beside the divisions
  rows, not as waste by itself.

## 5. Feeding the budget

`budget.json` carries the windows (exact ticks, wall, allocation per
tick, live sessions), every zone's ms/tick, the check verdicts, the
target gaps and the profile/trace summaries. Diff two captures'
`budget.json` files to show what a change bought; cite the capture's
session count and tick mean whenever a number leaves this page.
