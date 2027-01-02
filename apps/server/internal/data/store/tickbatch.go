/*
===========================================================================

tickbatch.go - the simulation tick's one batched commit

The owner chose one batched commit per tick (2026-10-13). Character
updates made by tick-only paths go through the deferred doors below. While
the ticker holds a batch open, those doors mark their rows dirty and
return, and the tick's end commits every row in one transaction. A
deferred row's worst-case loss is the current tick.

The disk stays one consistent image of memory, because:

  - Every commit, immediate or batched, writes the whole dirty set, so an
    immediate door during the tick also commits the rows deferred before
    it, and a later in-tick update to a row wins: the commit writes the
    live record as it stands.
  - Paths that write outside the dirty set commit the deferred rows
    first, so their write never lands ahead of a deferred row: those that
    open their own transaction (storage, mall, silk, rename, deletion,
    fortress forge/staff/tax, guild war, unique kills, ownership
    transfer) through beginTxLocked, and the direct writes (fortress,
    fortress request and structure, alliance, beta silk starter) through
    flushDeferredLocked.
  - A failed commit keeps the dirty set (the fail-open-loud rule in
    persistence.go). The next flush or immediate commit retries it, and
    health and readiness carry the failure meanwhile.

Doors not converted keep their immediate commit: everything a handler
answers is committed before the answer. One that changed nothing stored has
nothing to commit and leaves the batch alone (quiet_door.go). A deferred
door called with no batch open commits at once.

===========================================================================
*/
package store

import (
	"database/sql"
	"time"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
)

/*
================
tickBatch

open is set between BeginTickBatch and FlushTickBatch. pending says a
deferred door left rows (or a ground revision) uncommitted; ground is the
revision the last of them left (quiet_door.go); deferred counts those door
calls since the last flush.
================
*/
type tickBatch struct {
	open     bool
	pending  bool
	ground   uint64
	deferred int
}

/*
================
TickBatchStats

One flush, for the tick's metrics: the deferred door calls it covered,
whether a transaction ran, the character rows it wrote, how long it took
and whether it failed.
================
*/
type TickBatchStats struct {
	Deferred int
	Rows     int
	Duration time.Duration
	Flushed  bool
	Err      error
}

/*
================
BeginTickBatch
================
*/
func (s *Store) BeginTickBatch() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.batch.open = true
	s.mu.ticking.Store(true)
}

/*
================
FlushTickBatch

Closes the batch and commits what its deferred doors left. When nothing
was deferred, or an immediate commit already wrote it, no transaction
runs.
================
*/
func (s *Store) FlushTickBatch() TickBatchStats {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.batch.open = false
	stats := TickBatchStats{Deferred: s.batch.deferred}
	s.batch.deferred = 0
	if !s.batch.pending {
		return stats
	}
	stats.Rows = len(s.changes.characters)
	stats.Flushed = true
	start := time.Now()
	stats.Err = s.commitCheckedLocked("tick-batch")
	stats.Duration = time.Since(start)
	return stats
}

/*
================
finishDoorLocked

The end of every character door (ledger_door.go has its beginning):
the declared characters are marked dirty, the ledgers note what the
door changed under its label, and the door commits now, or leaves the
rows to the open batch when it is a deferred one. A record the store
does not own (a detached fixture or a wiring bug) persists the whole
world for this commit - the lossless answer - and the log names it.

A deferred door over runtime-only actors alone (the AI caravan roster,
never written to character storage) leaves no row and no ledger entry,
so it does not make the batch pending: the tick's flush would otherwise
run a transaction that writes only the commit stamps and syncs the disk
for nothing (#4587). An immediate door that changed nothing stored runs no
transaction either (quiet_door.go).
================
*/
func (s *Store) finishDoorLocked(label string, deferred bool, cs []*domain.Character) {
	batched := deferred && s.batch.open
	if !batched && s.doorIsQuietLocked(cs) {
		s.finishQuietDoorLocked(label, cs)
		return
	}
	durable := false
	for _, c := range cs {
		if c == nil {
			continue
		}
		if _, known := s.charDivision[c]; known {
			s.noteCharacterWriteLocked(c)
			s.markCharacterLocked(c)
			durable = durable || !c.RuntimeOnly
			continue
		}
		s.noteRosterWriteLocked()
		c.CommitRevision++
		s.changes.all = true
		durable = true
		log.Warnf("store: door %q received an unknown character record %q; persisting the whole world for this commit", label, c.Name)
	}
	s.noteDoorLocked(label)
	if batched {
		// The batch commits under its own label: the rows name this door.
		if durable {
			s.batch.pending = true
		}
		s.batch.ground = s.groundRevisionLocked()
		s.batch.deferred++
		return
	}
	s.commitLocked(label)
}

/*
================
flushDeferredLocked

Commits the rows deferred doors left, before a path that is about to
write outside the dirty set.
================
*/
func (s *Store) flushDeferredLocked() error {
	// Ledger rows a failed commit left pending count as deferred too: an
	// own transaction writing their character would otherwise land a
	// copy that holds their change while their rows still wait, and the
	// commit check (ledger_door.go) could not tell them apart.
	if !s.batch.pending && !s.ledgersWaitLocked() {
		return nil
	}
	return s.commitCheckedLocked("tick-batch-early")
}

/*
================
ledgersWaitLocked

Whether noted ledger rows wait for a commit.
================
*/
func (s *Store) ledgersWaitLocked() bool {
	return len(s.ledger.pending) > 0 || len(s.items.pending) > 0 || len(s.items.cards) > 0 || len(s.items.alchemy) > 0
}

/*
================
beginTxLocked

A separate transaction path's own transaction, opened only after the
deferred rows are on disk. A failed flush refuses the path: its
transaction would land rows whose deferred partners are not written.
================
*/
func (s *Store) beginTxLocked() (*sql.Tx, error) {
	if err := s.flushDeferredLocked(); err != nil {
		return nil, err
	}
	return s.syncDBLocked().Begin()
}

//============================================================================

/*
================
MutateCharacterDeferred
================
*/
func (s *Store) MutateCharacterDeferred(c *domain.Character, label string, fn func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.mutateCharacterLocked(c, label, fn, true)
}

/*
================
UpdateCharacterDeferred
================
*/
func (s *Store) UpdateCharacterDeferred(c *domain.Character, label string, update func() bool) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.updateCharacterLocked(c, label, update, true)
}

/*
================
MutateCharactersDeferred
================
*/
func (s *Store) MutateCharactersDeferred(cs []*domain.Character, label string, fn func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.mutateCharactersLocked(cs, label, fn, true)
}

/*
================
UpdateCharactersDeferred
================
*/
func (s *Store) UpdateCharactersDeferred(cs []*domain.Character, label string, update func() bool) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.updateCharactersLocked(cs, label, update, true)
}
