/*
===========================================================================

lock_timing.go - how long the authority lock is waited on and held (#1820)

Every store door runs under one RWMutex, and a commit runs its whole
SQLite transaction while holding it for writing. A tick step that reads a
character through the read door therefore waits for any commit another
goroutine is running. These histograms show how long readers wait, how
long writers wait and hold, and where a commit's hold goes:

	encode       the JSON encoding of every dirty character row
	statements   the transaction's statements (rows, mailboxes, guilds...)
	sqlite       tx.Commit: the WAL append and, when SQLite's automatic
	             checkpoint runs inside it, the checkpoint and its sync
	total        the whole commit attempt

Since #2142 slice 0 the sqlite phase is the WAL append and its fsync
alone: the automatic checkpoint no longer runs inside the commit call
(wal_checkpoint.go owns it), so a commit whose sqlite phase is far
above its peers is an fsync the disk made every door wait for. A
commit over slowStoreThreshold also names its door in the log
(recordSlowCommit). Metrics otherwise change nothing the store does:
recording is atomic adds (platform/latency), and the longest commit's
label and phases are kept only when it sets a new maximum.

===========================================================================
*/

package store

import (
	"fmt"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/platform/latency"
)

// The commit phases, in the order they run; total covers the attempt.
const (
	commitPhaseEncode = iota
	commitPhaseStatements
	commitPhaseSQLite
	commitPhaseTotal
	commitPhases
)

// Slow writers appear in metrics. Slow commits also log their phases
// at most once per interval (#2142 item 3).
const (
	slowStoreThreshold    = 100 * time.Millisecond
	slowCommitLogInterval = time.Second
)

var commitPhaseNames = [commitPhases]string{"encode", "statements", "sqlite", "total"}

/*
================
timedRWMutex

The store's lock: a sync.RWMutex that records each reader's wait and each
writer's wait and hold, and how many readers are waiting right now.
heldSince is written by the writer that holds the lock, so it needs no
lock of its own. clock is nil in production (time.Now); a test sets it
before any door runs, to drive the durations without sleeping. It also
refuses re-entry: an acquire that finds its own door on the caller's
stack panics instead of deadlocking (checkReentry, #5177).
================
*/
type timedRWMutex struct {
	mu        sync.RWMutex
	clock     func() time.Time
	heldSince time.Time
	// writerHeld and writerPC say who holds the write door:
	// writerPC is a return address inside the door method that
	// took the lock, resolved only for a re-entry check or after a slow hold.
	writerHeld atomic.Bool
	// operation is what the holding writer says it does (name); like
	// heldSince it belongs to the writer.
	operation   string
	lastSlowLog atomic.Int64
	// ticking is set while the world runs (BeginTickBatch to Close).
	ticking        atomic.Bool
	writerPC       atomic.Uintptr
	readersWaiting atomic.Int64
	readWait       latency.Live
	writeWait      latency.Live
	writeHold      latency.Live
	longestHold    atomic.Pointer[SlowWriteHold]
}

/*
================
timedRWMutex.now
================
*/
func (m *timedRWMutex) now() time.Time {
	if m.clock != nil {
		return m.clock()
	}
	return time.Now()
}

/*
================
timedRWMutex.Lock
================
*/
func (m *timedRWMutex) Lock() {
	// An uncontended acquisition has no wait to measure: the try
	// path pays one clock read (the hold's start) instead of the
	// pair a timed wait costs (#3126). TryLock refuses while the
	// lock is held for reading or writing, so a refused try takes
	// the timed path below; writers were already serialized with
	// no order between them promised.
	if m.mu.TryLock() {
		m.noteWriter()
		m.heldSince = m.now()
		m.writeWait.Add(0)
		return
	}
	m.checkReentry()
	start := m.now()
	m.mu.Lock()
	m.noteWriter()
	m.heldSince = m.now()
	m.writeWait.Add(m.heldSince.Sub(start))
}

/*
================
timedRWMutex.Unlock
================
*/
func (m *timedRWMutex) Unlock() {
	started, operation := m.heldSince, m.operation
	m.operation = ""
	held := m.now().Sub(started)
	var pc uintptr
	if held > slowStoreThreshold {
		pc = m.writerPC.Load()
	}
	m.writerPC.Store(0)
	m.writerHeld.Store(false)
	m.mu.Unlock()
	m.writeHold.Add(held)
	if pc != 0 {
		m.recordSlowWriter(pc, operation, started, held)
	}
}

/*
================
timedRWMutex.name

Says what the holding writer does, by its door label. A door's function
name alone is shared by every character update: it could not tell a
seasonal exchange that held the store for a second from a sold potion.
================
*/
func (m *timedRWMutex) name(operation string) {
	m.operation = operation
}

/*
================
SlowWriteHold

The longest write over the slow threshold, including non-commit work.
Only the function name and the door label are exposed, never arguments or
player names.
================
*/
type SlowWriteHold struct {
	Operation string    `json:"operation,omitempty"`
	Door      string    `json:"door"`
	StartedAt time.Time `json:"started_at"`
	HoldMs    float64   `json:"hold_ms"`
}

/*
================
timedRWMutex.recordSlowWriter

Resolve the existing acquisition frame after unlock. Consecutive writers
may finish reporting out of order, so only replace a shorter hold. The log
names each slow hold while the world ticks, at most one per
slowCommitLogInterval: a hold makes the tick late, and the metric keeps no
more than the longest. The boot's upgrades and the closing checkpoint hold
the store with no tick to delay.
================
*/
func (m *timedRWMutex) recordSlowWriter(pc uintptr, operation string, started time.Time, held time.Duration) {
	millis := float64(held) / float64(time.Millisecond)
	frame, _ := runtime.CallersFrames([]uintptr{pc}).Next()
	door := shortDoorName(frame.Function)
	last, now := m.lastSlowLog.Load(), m.now().UnixNano()
	if m.ticking.Load() && now-last >= int64(slowCommitLogInterval) && m.lastSlowLog.CompareAndSwap(last, now) {
		log.Warnf("store: slow write %q: %s held the store %.1f ms", operation, door, millis)
	}
	prev := m.longestHold.Load()
	if prev != nil && prev.HoldMs >= millis {
		return
	}
	sample := &SlowWriteHold{Operation: operation, Door: door, StartedAt: started.UTC(), HoldMs: millis}
	for prev == nil || prev.HoldMs < millis {
		if m.longestHold.CompareAndSwap(prev, sample) {
			return
		}
		prev = m.longestHold.Load()
	}
}

/*
================
timedRWMutex.RLock
================
*/
func (m *timedRWMutex) RLock() {
	// The read door is the tick's hottest lock: an uncontended
	// acquisition skips both clock reads (#3126). TryRLock refuses
	// exactly when the plain RLock would block - a writer holds the
	// lock or waits for it - so a refused try takes the timed path
	// below and no reader barges past a waiting writer.
	if m.mu.TryRLock() {
		m.readWait.Add(0)
		return
	}
	m.checkReentry()
	start := m.now()
	m.readersWaiting.Add(1)
	m.mu.RLock()
	m.readersWaiting.Add(-1)
	m.readWait.Add(m.now().Sub(start))
}

/*
================
timedRWMutex.RUnlock
================
*/
func (m *timedRWMutex) RUnlock() {
	m.mu.RUnlock()
}

/*
================
timedRWMutex.noteWriter

Records who holds the write door, for checkReentry: the return
address of the frame that took the lock (two frames up from here:
this helper, then Lock, then the door). Only the writer is
recorded - readers are many, and the fatal re-entries of the
11-29 class (#4883) all ask again while a writer holds. Two
atomic stores on the write acquire; names resolve only on the
contended path, when an acquire has already failed.
================
*/
func (m *timedRWMutex) noteWriter() {
	// Callers, not Caller: Caller resolves the frame's file and
	// line on every acquire, which cost more than the lock itself
	// in BenchmarkTimedRWMutexWrite. A raw PC capture is a stack
	// scan. Re-entry and slow-hold reporting reuse that PC.
	// Three frames up: Callers, this helper, Lock - the door.
	var pcs [1]uintptr
	if runtime.Callers(3, pcs[:]) == 0 {
		return
	}
	m.writerPC.Store(pcs[0])
	m.writerHeld.Store(true)
}

/*
================
timedRWMutex.checkReentry

The not-reentrant rule, enforced (#5177). A failed try while a
writer holds is usually ordinary contention: another goroutine's
door, waited out below. The tell is the caller's own stack. The
first frame above the lock is the acquiring method - in ordinary
contention that frame IS the recorded door (a second goroutine
inside the same door, waiting its turn), and the door appears
nowhere deeper. When the recorded door's function appears deeper
than the acquiring frame, this goroutine is the holder asking
for its own lock again: the shape that froze the world for 30 s
at a time on 2026-11-29, because sync.RWMutex does not re-enter
and only the stall watchdog noticed. That acquire panics at
once, naming the method that re-entered and the door it is
inside. No deeper door frame: the wait is real and the caller
blocks as before. This runs only on a failed try, so the
uncontended path pays nothing; frames compare as *Func pointers
and no name resolves unless the panic fires.
================
*/
func (m *timedRWMutex) checkReentry() {
	if !m.writerHeld.Load() {
		return
	}
	pc := m.writerPC.Load()
	if pc == 0 {
		return
	}
	holder := runtime.FuncForPC(pc)
	if holder == nil {
		return
	}
	var pcs [64]uintptr
	n := runtime.Callers(3, pcs[:])
	// pcs[0] is the acquiring frame itself; the door condemns
	// only deeper than it. FuncForPC on a captured PC names the
	// function holding that frame's return address - a door is
	// never inlined into its caller, so its frame is a physical
	// one and the pointer compare is exact.
	for i := 1; i < n; i++ {
		if runtime.FuncForPC(pcs[i]) == holder {
			acquirer, _ := runtime.CallersFrames(pcs[:n]).Next()
			panic(fmt.Sprintf("store: %s re-entered the store inside door %s: the store lock is not reentrant; call the locked variant or move the call outside the door",
				shortDoorName(acquirer.Function), shortDoorName(holder.Name())))
		}
	}
}

/*
================
shortDoorName

A door's name for diagnostics: the module path and the
receiver syntax go, Store.Method stays.
================
*/
func shortDoorName(full string) string {
	if i := strings.LastIndex(full, "/"); i >= 0 {
		full = full[i+1:]
	}
	full = strings.TrimPrefix(full, "store.")
	return strings.Replace(full, "(*Store).", "Store.", 1)
}

/*
================
commitTiming

One commit attempt's phase durations, and the recorded histograms with
the longest attempt's label and phases.
================
*/
type commitTiming struct {
	phases  [commitPhases]latency.Live
	longest atomic.Pointer[LongestCommit]
	// Character rows written, and dirty rows skipped because their
	// bytes still matched the last committed digest (persistence.go).
	charactersWritten atomic.Int64
	charactersSkipped atomic.Int64
	// The same written/skipped pair for the meta planes the commit
	// rewrites whole (trade rewards, job rankings, version stamps).
	metaWritten atomic.Int64
	metaSkipped atomic.Int64
	quietDoors  atomic.Int64
	// lastSlowLogUnixNs rate-limits the slow-commit line
	// (recordSlowCommit).
	lastSlowLogUnixNs atomic.Int64
}

/*
================
commitPhaseDurations
================
*/
type commitPhaseDurations [commitPhases]time.Duration

/*
================
commitTiming.record

Records one attempt. Only an attempt that sets a new total maximum
allocates, to keep what it was.
================
*/
func (t *commitTiming) record(label string, d commitPhaseDurations, rows commitRowCounts) {
	t.charactersWritten.Add(rows.written)
	t.charactersSkipped.Add(rows.skipped)
	t.metaWritten.Add(rows.metaWritten)
	t.metaSkipped.Add(rows.metaSkipped)
	for i := range d {
		if t.phases[i].Add(d[i]) && i == commitPhaseTotal {
			longest := &LongestCommit{Label: label}
			for p := range d {
				longest.PhaseMs[p] = float64(d[p]) / float64(time.Millisecond)
			}
			t.longest.Store(longest)
		}
	}
	t.recordSlowCommit(label, d)
}

/*
================
commitTiming.recordSlowCommit

The named line for a commit over slowStoreThreshold (#2142 item
3): the 1,126 ms commit this replaces was a number without a door.
At most one line per slowCommitLogInterval while slow commits keep
coming - the histograms above carry the full record.
================
*/
func (t *commitTiming) recordSlowCommit(label string, d commitPhaseDurations) {
	if d[commitPhaseTotal] <= slowStoreThreshold {
		return
	}
	now := time.Now()
	last := t.lastSlowLogUnixNs.Load()
	if now.UnixNano()-last < int64(slowCommitLogInterval) ||
		!t.lastSlowLogUnixNs.CompareAndSwap(last, now.UnixNano()) {
		return
	}
	ms := func(d time.Duration) float64 { return float64(d) / float64(time.Millisecond) }
	log.Warnf("store: slow commit %q: total %.1f ms (encode %.1f, statements %.1f, sqlite %.1f)",
		label, ms(d[commitPhaseTotal]), ms(d[commitPhaseEncode]), ms(d[commitPhaseStatements]), ms(d[commitPhaseSQLite]))
}

/*
================
LongestCommit

The commit attempt with the largest total since start: its door label
and each phase's milliseconds, in commitPhaseNames order.
================
*/
type LongestCommit struct {
	Label   string                `json:"label"`
	PhaseMs [commitPhases]float64 `json:"phase_ms"`
}

/*
================
LockTiming

The snapshot served on /transport/metrics as store_lock.
================
*/
type LockTiming struct {
	LongestSlowWrite *SlowWriteHold `json:"longest_slow_write,omitempty"`
	// ReadersWaiting is the readers blocked on the lock when the snapshot
	// was read.
	ReadersWaiting int64                        `json:"readers_waiting"`
	ReadWaitMs     latency.Histogram            `json:"read_wait_ms"`
	WriteWaitMs    latency.Histogram            `json:"write_wait_ms"`
	WriteHoldMs    latency.Histogram            `json:"write_hold_ms"`
	CommitMs       map[string]latency.Histogram `json:"commit_ms"`
	LongestCommit  *LongestCommit               `json:"longest_commit,omitempty"`
	// CharacterRowsWritten / CharacterRowsSkipped: the write skip's
	// running ratio (persistence.go), so a profile can see how much
	// of the dirty set a commit actually had to write.
	CharacterRowsWritten int64 `json:"character_rows_written"`
	CharacterRowsSkipped int64 `json:"character_rows_skipped"`
	// MetaRowsWritten / MetaRowsSkipped: the same ratio for the meta
	// planes (persistence.go).
	MetaRowsWritten int64 `json:"meta_rows_written"`
	MetaRowsSkipped int64 `json:"meta_rows_skipped"`
	// QuietDoors: the doors that changed nothing stored and so ran no
	// commit (quiet_door.go).
	QuietDoors int64 `json:"quiet_doors"`
	// WALBytes / WALBytesMax: the WAL file's size now and its peak
	// since Open, from the background checkpointer (wal_checkpoint.go);
	// zero until its first cycle runs.
	WALBytes    int64 `json:"wal_bytes"`
	WALBytesMax int64 `json:"wal_bytes_max"`
	// CheckpointCycles ran, CheckpointBusyCycles ended still busy
	// behind a reader, and CheckpointBusyStreak is the current run of
	// those - a growing streak with a growing WALBytes is a starved
	// checkpoint. CheckpointResets counts the TRUNCATE resets the lane
	// took when a drained file stood past its ceiling
	// (wal_checkpoint.go); CheckpointResetBusy is a reset a reader
	// refused, retried by a later cycle.
	CheckpointCycles     int64 `json:"checkpoint_cycles"`
	CheckpointBusyCycles int64 `json:"checkpoint_busy_cycles"`
	CheckpointBusyStreak int64 `json:"checkpoint_busy_streak"`
	CheckpointResets     int64 `json:"checkpoint_resets"`
	CheckpointResetBusy  int64 `json:"checkpoint_reset_busy"`
	// CheckpointCaughtUp counts the cycles that ended level with the
	// writer and CheckpointLogRestarts the times the log started over
	// (resets included). A healthy store shows both rising with the
	// cycles and no resets; restarts standing still under load is the
	// log growing toward its ceiling. CheckpointResetHoldMs is how long
	// each reset kept writers out.
	CheckpointCaughtUp    int64             `json:"checkpoint_caught_up"`
	CheckpointLogRestarts int64             `json:"checkpoint_log_restarts"`
	CheckpointResetHoldMs latency.Histogram `json:"checkpoint_reset_hold_ms"`
	// EconomyFold*: the ledger history fold/delete lane (economy_fold.go,
	// #3187): how far the fold and delete watermarks have come, whether
	// the history is fully folded, how many delete batches ran, and how
	// long each batch held the write lock (its bound is 10 ms).
	EconomyFoldSeq       int64             `json:"economy_fold_seq"`
	EconomyFoldDeleteSeq int64             `json:"economy_fold_delete_seq"`
	EconomyFoldDone      bool              `json:"economy_fold_done"`
	EconomyFoldBatches   int64             `json:"economy_fold_batches"`
	EconomyFoldHoldMs    latency.Histogram `json:"economy_fold_hold_ms"`
	// CommitWriter is the asynchronous writer's queue and lag
	// (commit_writer.go); absent while SRO_STORE_ASYNC_COMMIT is off.
	CommitWriter *CommitWriterStats `json:"commit_writer,omitempty"`
}

/*
================
LockTiming

Reads the histograms without taking the store lock, so a metrics read
never waits behind the commit it is measuring.
================
*/
func (s *Store) LockTiming() LockTiming {
	out := LockTiming{
		LongestSlowWrite:     s.mu.longestHold.Load(),
		ReadersWaiting:       s.mu.readersWaiting.Load(),
		ReadWaitMs:           s.mu.readWait.Snapshot(),
		WriteWaitMs:          s.mu.writeWait.Snapshot(),
		WriteHoldMs:          s.mu.writeHold.Snapshot(),
		CommitMs:             make(map[string]latency.Histogram, commitPhases),
		LongestCommit:        s.commits.longest.Load(),
		CharacterRowsWritten: s.commits.charactersWritten.Load(),
		CharacterRowsSkipped: s.commits.charactersSkipped.Load(),
		MetaRowsWritten:      s.commits.metaWritten.Load(),
		MetaRowsSkipped:      s.commits.metaSkipped.Load(),
		QuietDoors:           s.commits.quietDoors.Load(),
	}
	for i, name := range commitPhaseNames {
		out.CommitMs[name] = s.commits.phases[i].Snapshot()
	}
	if f := s.economyFold; f != nil {
		stats := f.stats()
		out.EconomyFoldSeq = stats.FoldSeq
		out.EconomyFoldDeleteSeq = stats.DeleteSeq
		out.EconomyFoldDone = stats.Done
		out.EconomyFoldBatches = stats.Batches
		out.EconomyFoldHoldMs = stats.HoldMs
	}
	if w := s.writer; w != nil {
		stats := w.stats()
		out.CommitWriter = &stats
	}
	if c := s.checkpoints; c != nil {
		out.WALBytes = c.walBytes.Load()
		out.WALBytesMax = c.walBytesMax.Load()
		out.CheckpointCycles = c.cycles.Load()
		out.CheckpointBusyCycles = c.busyCycles.Load()
		out.CheckpointBusyStreak = c.busyStreak.Load()
		out.CheckpointResets = c.resets.Load()
		out.CheckpointResetBusy = c.resetBusy.Load()
		out.CheckpointCaughtUp = c.caughtUp.Load()
		out.CheckpointLogRestarts = c.restarts.Load()
		out.CheckpointResetHoldMs = c.resetHold.Snapshot()
	}
	return out
}
