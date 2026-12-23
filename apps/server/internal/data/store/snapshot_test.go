/*
===========================================================================

snapshot_test.go - a snapshot is the committed generation it was taken from

===========================================================================
*/
package store

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// snapshotHoldProbe is how long a test watches a snapshot that must wait.
const snapshotHoldProbe = 100 * time.Millisecond

/*
================
TestSnapshotCopiesTheCommittedGeneration

The copy holds the committed ledger and characters, a later door changes
the live store but not the copy, and a new snapshot replaces the old one.
================
*/
func TestSnapshotCopiesTheCommittedGeneration(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	c := newLedgerCharacter(t, s, "SnapOne", 250)
	path := filepath.Join(t.TempDir(), "snapshot.db")
	committed := len(ledgerRows(t, s))
	if err := s.SnapshotTo(t.Context(), path); err != nil {
		t.Fatal(err)
	}
	setGoldIn(s, c, "npc-repair", 300)
	copyDB, err := connectDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer copyDB.Close()
	var rows, characters int
	if err := copyDB.QueryRow("SELECT count(*) FROM economy_ledger").Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if err := copyDB.QueryRow("SELECT count(*) FROM characters").Scan(&characters); err != nil {
		t.Fatal(err)
	}
	if rows != committed || characters != 1 {
		t.Fatalf("snapshot holds %d ledger rows and %d characters, want %d and 1", rows, characters, committed)
	}
	if live := ledgerRows(t, s); len(live) != committed+1 {
		t.Fatalf("live ledger %+v", live)
	}
	// A second snapshot replaces the first with the newer generation.
	copyDB.Close()
	if err := s.SnapshotTo(t.Context(), path); err != nil {
		t.Fatal(err)
	}
	again, err := connectDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer again.Close()
	if err := again.QueryRow("SELECT count(*) FROM economy_ledger").Scan(&rows); err != nil || rows != committed+1 {
		t.Fatalf("second snapshot holds %d rows (%v)", rows, err)
	}
}

/*
================
TestDoorCommitsWhileASnapshotReads

A snapshot reads through its own connection; while such a reader holds
its read transaction open (as VACUUM INTO does for the whole copy), a door
still commits, because WAL readers never block the writer.
================
*/
func TestDoorCommitsWhileASnapshotReads(t *testing.T) {
	t.Parallel()

	s := openTest(t, t.TempDir(), newTestClock())
	c := newLedgerCharacter(t, s, "SnapReader", 10)
	// The reader's snapshot starts after the setup rows are on disk (a
	// no-op on the synchronous door, a drain on the asynchronous one).
	s.syncDBLocked()
	reader, err := connectDB(s.dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	tx, err := reader.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback() }()
	var held int
	if err := tx.QueryRow("SELECT count(*) FROM economy_ledger").Scan(&held); err != nil {
		t.Fatal(err)
	}
	setGoldIn(s, c, "npc-repair", 25)
	if health := s.Health(); health.FailedWrites != 0 {
		t.Fatalf("the door failed to commit beside an open reader: %+v", health)
	}
	if rows := ledgerRows(t, s); len(rows) != held+1 {
		t.Fatalf("live ledger %d rows, reader held %d", len(rows), held)
	}
}

/*
================
holdBootReads

Puts the store back into its boot reads: the verifier it returns has not
finished until the test closes stopped.
================
*/
func holdBootReads(s *Store) *bootVerifier {
	held := &bootVerifier{cancel: func() {}, stopped: make(chan struct{})}
	s.mu.Lock()
	s.verifier = held
	s.mu.Unlock()
	return held
}

/*
================
TestSnapshotWaitsForTheBootReads

No copy starts while the boot verifier still reads the file, and the
snapshot is whole once it has finished.
================
*/
func TestSnapshotWaitsForTheBootReads(t *testing.T) {
	t.Parallel()

	s := openTest(t, t.TempDir(), newTestClock())
	held := holdBootReads(s)
	path := filepath.Join(t.TempDir(), "snapshot.db")
	done := make(chan error, 1)
	go func() { done <- s.SnapshotTo(t.Context(), path) }()
	select {
	case err := <-done:
		t.Fatalf("the snapshot ran beside the boot reads (err %v)", err)
	case <-time.After(snapshotHoldProbe):
	}
	close(held.stopped)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestAStopEndsASnapshotThatWaits

A shutdown during the boot reads returns the waiting snapshot at once and
writes nothing.
================
*/
func TestAStopEndsASnapshotThatWaits(t *testing.T) {
	t.Parallel()

	s := openTest(t, t.TempDir(), newTestClock())
	held := holdBootReads(s)
	defer close(held.stopped)
	path := filepath.Join(t.TempDir(), "snapshot.db")
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() { done <- s.SnapshotTo(ctx, path) }()
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("the stopped snapshot answered %v, want a cancellation", err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("a stopped snapshot left a file (err %v)", err)
	}
}

/*
================
TestAClosedStoreRefusesASnapshotThatWaited

Close ends the boot reads itself; the snapshot that waited for them finds
no open database and says so.
================
*/
func TestAClosedStoreRefusesASnapshotThatWaited(t *testing.T) {
	t.Parallel()

	s := openTest(t, t.TempDir(), newTestClock())
	held := holdBootReads(s)
	path := filepath.Join(t.TempDir(), "snapshot.db")
	done := make(chan error, 1)
	go func() { done <- s.SnapshotTo(t.Context(), path) }()
	select {
	case err := <-done:
		t.Fatalf("the snapshot ran beside the boot reads (err %v)", err)
	case <-time.After(snapshotHoldProbe):
	}
	s.mu.Lock()
	held.cancel = func() { close(held.stopped) }
	s.mu.Unlock()
	s.Close()
	if err := <-done; err == nil {
		t.Fatal("a closed store took a snapshot")
	}
}
