# sro-build - prototype

A Go engine for the variant build: it owns orchestration, dependencies,
transactions, caching, scheduling and filesystem work. The game-specific
importers stay Python (and their Node scripts); the engine runs them as
workers. Prototype only: nothing in the release path calls it until it has
proved itself on scratch roots (owner, 2026-11-29). r205's staging is never
touched.

## What it must do

| Target | Measure |
| --- | --- |
| Warm no-op build | under 1 s |
| Dependency evaluation | under 250 ms |
| Any one incremental action | under 5 s, enforced |
| A failed or killed action | the next build resumes at it; no committed action reruns |
| Output | byte-identical to a clean build |
| Representative incremental build | 100x faster than the Python runner, measured |

## Architecture

```
            +--------------------------- sro-build daemon ---------------------------+
 client --> | graph (sqlite)   change feed (USN)   CAS (sha256 blobs)   supervisor     |
            |   actions, keys,   cursor per volume,  write-once, verified Job Object, |
            |   reverse index    FRN -> path map     on read               hard kill  |
            +-------------------------------------------------------------------------+
                         |  one action = one worker process in a Job Object
                         v
              Python importer + sro_overlay shim: reads resolve overlay -> committed
              manifest -> blob; writes land in the action's overlay; nothing in the
              committed tree is written while an action runs
```

- **The committed tree is a manifest, not a directory.** Each action's effect is
  a sorted list of `path -> sha256 | tombstone`; the tree after action N is the
  fold of effects 0..N. Composition is logical: no file is copied to describe
  a state.
- **An action writes only to its overlay.** The importer runs with a shim
  (`sro_overlay`) at Python's write boundary (`open`, `os.replace`,
  `os.remove`, `os.scandir`/`listdir`, `pathlib`). A read of a path the action
  has not written opens the committed blob read-only. Committing hashes each
  overlay file once (into the CAS) and writes the action record in one sqlite
  transaction. Discarding a failed action deletes its overlay directory: the
  committed state was never touched. An action that runs a child process the
  shim cannot see (Node, ffmpeg) is marked unisolated and runs against a
  materialised view until it is migrated.
- **Materialisation writes only what changed.** The published tree is brought
  to the final manifest by diffing it with the manifest it last held: only
  changed paths are written, each from its blob, each staged and renamed.
- **Change detection reads the journal, not the tree.** The engine keeps a
  cursor (journal id, next USN) per volume and a file-reference map of the
  trees it watches. A warm check reads the records since the cursor and maps
  them to watched paths; a journal that was reset, truncated past the cursor
  or deleted forces one full scan, which re-seeds the map.
- **Keys are content, not paths.** An action's key is sha256 over its code
  digest (the code-stamp closure), its declared arguments, the digests of what
  it read (recorded by the shim) and the manifest digest of its input tree.
- **Every action has a hard budget.** The supervisor runs the worker inside a
  Job Object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`; at the deadline it
  terminates the job, and with it every process the action started. There is
  no grace period: an action is isolated, so a kill costs only its overlay.

## Prior art read

- **Go's build cache** (`cmd/go/internal/cache`): action ID = hash of every
  input, output ID = hash of the result; entries are write-once files named by
  hash, so a hit is one stat and a crash leaves no half entry. Taken: the
  action-ID / output-ID split and write-once named entries.
- **BuildKit**: a content-addressed DAG (LLB) solved lazily; cache keys are
  computed from inputs' digests before running, and snapshots are layered, never
  copied. Taken: the input-digest key and layered (overlay) state.
- **Please**: Bazel-like, in Go; hashes rule inputs and keeps outputs in a
  content store, with remote execution. Not taken: declared-input rules would
  mean rewriting the importers, which discover their inputs as they run.
- **esbuild**: a long-lived process keeps every parsed file in memory and
  re-reads only files whose stat moved. Taken: the daemon and the stat-keyed
  parse cache (already applied to the code stamps, codeStampWorker.mjs).

## Measured so far

| Probe | Result |
| --- | --- |
| Unprivileged USN query (`FSCTL_QUERY_USN_JOURNAL` on a handle to the volume root, no access rights) | works on D: and H:, no elevation |
| Unprivileged read (`FSCTL_READ_UNPRIVILEGED_USN_JOURNAL`) from the first record | H: 250,169 records in 160 ms |
| The same read from an arbitrary USN | refused (`ERROR_INVALID_PARAMETER`): a read starts at a record boundary, which the stored cursor always is |

`go run ./cmd/usnprobe H` reproduces the probe (set `PROBE_ROOT=1`).
