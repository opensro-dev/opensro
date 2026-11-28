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
- **Keys are the action's actual dependencies.** An action records every
  internal read, external read, missing-file check and directory listing,
  each with the value it saw. It reruns only when one of those values changed
  (found through a reverse index from path to action). A full-tree key is
  only the conservative fallback for an action whose reads were not recorded.
  Workers query the Go daemon for the paths they touch in batches; the
  manifest is never sent to them whole.
- **Every action has a hard budget.** The supervisor runs the worker inside a
  Job Object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`; at the deadline it
  terminates the job, and with it every process the action started. There is
  no grace period: an action is isolated, so a kill costs only its overlay.

## Libraries evaluated (2026-11-29, reuse before rewriting)

Measured on this workstation, unelevated, with `go run ./cmd/libprobe H D`
(the probe is committed). Licences and activity are from GitHub and the Go
module proxy.

| Library | Licence, activity | Windows | Footprint | Verdict and evidence |
| --- | --- | --- | --- | --- |
| `aperturerobotics/go-winjob` | MIT, pushed 2026-11-24, 1 star | yes (Job Objects) | 2 deps | **Adopt for the supervisor.** `winjob.Start` creates the process suspended, assigns it to the job, then resumes it, so a child cannot escape before it is in the job. Probe: `py` launcher + Python + a grandchild, 3 processes in the job, all ended at 5.003 s, 0 active after `Terminate`. |
| `microsoft/go-winio` | MIT, v0.6.4 2026-10-13, 1.1k stars | yes | 2 deps | **Adopt for daemon IPC.** A named pipe with an owner-only security descriptor (`D:P(A;;GA;;;OW)`), round trip 10.5 ms including listen and dial. |
| `modernc.org/sqlite` | BSD-3, v1.63.0 | pure Go, no cgo | ~12 modernc modules | **Adopt** (already in `internal/store`). |
| `gentlemanautomaton/volmgmt` | MIT, pushed 2026-08-09, 29 stars | yes | 3 deps | **Partly.** Its `Journal.Query` works on our volume-root handle. Its read is `FSCTL_READ_USN_JOURNAL` only: `Access is denied` on H: and D: unelevated. Its record parser panics on an empty file name (`utf16BytesToString` takes `&s[0]` of a zero-length slice), and the unprivileged read returns every record without a name (13,107 of 13,107 records in 1 MiB on H: and on D:). The engine keeps its own unprivileged read and a fixed-layout v2/v3 decoder of FRN, parent FRN, USN and reason (about 40 lines); names come from our FRN index, not the journal. Fixing the parser upstream is a two-line PR, worth offering. |
| `buildbarn/bb-storage` (CAS, action cache) | Apache-2.0, very active | builds on Windows | importing only `pkg/blobstore/local` pulls 179 modules, 483 packages (gRPC, protobuf, OpenTelemetry, Prometheus, jsonnet), a 22 MB binary, against 4 MB for the probe | **Not adopted.** Its local backend is a cache by design: "The oldest block in the old group is discarded" (`old_current_new_location_blob_map.go`, lines 43-46). A committed manifest must never lose a blob it names. The ideas are reused: sha256 digests, write-once blobs, verification when read. |
| `bb-remote-execution` `virtual/winfsp` | Apache-2.0 | needs the WinFsp driver | the bb stack above, plus `winfsp/go-winfsp` | **Blocked here, not rejected.** WinFsp is not installed on this PC, and installing it is a driver install that needs admin. It serves bb's own virtual tree (CAS-backed), so it brings the whole stack. |
| `winfsp/go-winfsp` | MIT, v1.0.6 2026-10-04, 43 stars | needs the WinFsp driver | 3 deps | **Candidate once WinFsp is installed.** A user-mode file system at a mount point would replace the Python shim for every child process (Node and ffmpeg included). |
| `greatliontech/projfs-go` | MIT, pushed 2026-05-25, 0 stars | needs the Client-ProjFS optional feature | 2 deps, pure Go (lazy DLL) | **Strongest candidate, blocked here.** `ProjectedFSLib.dll` is absent, so the feature is off, and turning it on needs admin. ProjFS projects the committed manifest as placeholders, hydrates a file only when it is read (a dependency we can record) and reports writes through notifications. That covers every process, not only Python. Young, with no users yet, so it needs a soak. |
| `wcharczuk/go-incr` | MIT, v1.4.13 2025-05-18, 55 stars | pure Go | 0 deps | **Not adopted.** In-memory incremental computation (Jane Street style). It has no persistence, and requirement F (a restarted daemon resumes) needs every key and dependency on disk. Our evaluation is a lookup of the changed paths in a reverse index (SQL), not a recompute of derived nodes, so there is no graph to stabilise. |
| `spf13/afero` | Apache-2.0, very active | yes | small | **Not adopted.** It abstracts the filesystem for Go code; the importers are Python and Node, which it cannot intercept. It is useful for Go unit tests only. |

The Python shim (`python/sro_overlay.py`) is a temporary compatibility
adapter, not a sandbox: a C extension or a child process can bypass it. It
stays only until ProjFS or WinFsp is enabled, or until the shared importer
utilities move to an explicit workspace API.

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
