# The store's asynchronous commit writer

`SRO_STORE_ASYNC_COMMIT=1` on the GameWorld process moves SQLite commits off
the caller's goroutine (#2802). Port-only, not native: off is the default and
every commit applies under `Store.mu` on the caller's goroutine, as the
native server does nothing at all about how the port persists its authority.
The flag is an operational setting, not a shard setting.

## What it changes

- With the flag off, a commit (a character step, a trade, a save) runs its
  statements and the SQLite commit on the caller's goroutine, holding
  `Store.mu`. A slow disk write stalls the tick and every reader waiting on
  the lock.
- With it on, the commit is built under the lock and handed to a writer that
  applies batches one at a time, in order, on its own goroutine. A door
  answers once its batch is queued; the batch reaches the WAL a few
  milliseconds later. After any crash the disk holds a prefix of the batch
  sequence, never a gap: a trade is one batch and is lost whole or kept
  whole. The queue holds at most `queue_cap` batches; at the cap the next
  commit waits for a slot instead of growing memory.

The durability rules and the lock discipline are in
`apps/server/internal/data/store/commit_writer.go`.

## Measured effect

A local load-test staircase on a Windows host (AMD Ryzen 5 2600, released
variant bundle, `sro-loadtest` 8/16/32/64 idle sessions, 60 s hold, 60 ms
ramp), the same warm world in both arms:

| 64 sessions | off (default) | `SRO_STORE_ASYNC_COMMIT=1` |
| --- | --- | --- |
| tick mean | 9.4 ms | 7.9 ms |
| tick p99 | 50 ms | 20 ms |
| `store_lock.commit_ms.sqlite` p99 | 50 ms | 1 ms |
| `store_lock.read_wait_ms` max | 12.9 ms | 6.9 ms |

32 sessions: tick mean/p99 8.5/40 ms off, 6.2/16 ms on.
`FlushFileBuffers` (SQLite fsync) is 21 % of CPU with the flag off and 31 %
with it on: the work does not disappear, it moves off the tick goroutine.

These are local staircase numbers, not a live capture. Verify on the live
shard with the tick profiling recipe (`docs/guides/TICK_PROFILING.md`)
before adopting the flag there.

## What to watch

`/transport/metrics` carries the writer's state under `store_lock`:

- `store_lock.commit_writer.queue_depth_max` against `store_lock.commit_writer.queue_cap`;
- `store_lock.commit_writer.slot_wait_ms` (a commit waiting for a queue slot);
- `store_lock.commit_writer.lag_ms` (queued to applied);
- `store_lock.commit_writer.failed_total`.

In the measured 64-session window the queue reached its cap (64) and
`slot_wait_ms.max` read 38.5 ms, writer `lag_ms.p99` 72 ms, with 1699 batches
applied and none failed. When the queue sits at the cap, a commit waits for
a slot again, so the flag buys the most where the tick and the disk contend
and the write rate stays under the writer's throughput.
