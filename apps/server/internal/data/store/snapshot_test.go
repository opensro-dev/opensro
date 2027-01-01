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
its read transaction open (as copyDatabase does for the whole copy), a door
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
snapshotGold

Every character's gold a copy holds, summed.
================
*/
func snapshotGold(t *testing.T, path string) int64 {
	t.Helper()
	db, err := connectDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var gold int64
	if err := db.QueryRow("SELECT sum(json_extract(record,'$.gold')) FROM characters").Scan(&gold); err != nil {
		t.Fatal(err)
	}
	return gold
}

/*
================
TestASnapshotDuringTheBootTakesItsSpare

A snapshot that waited for the boot reads becomes the spare copy itself when
that copy began after it was asked for, twice in a row too. One that began
earlier misses what was committed since, so the snapshot copies again.
================
*/
func TestASnapshotDuringTheBootTakesItsSpare(t *testing.T) {
	t.Parallel()

	for _, test := range []struct {
		name  string
		began time.Duration
		takes bool
	}{{"began after the request", time.Hour, true}, {"began before the request", -time.Hour, false}} {
		t.Run(test.name, func(t *testing.T) {
			dir := t.TempDir()
			s := openTest(t, dir, newTestClock())
			s.waitBootVerified()
			c := newLedgerCharacter(t, s, "SnapSpare", 700)
			s.mu.RLock()
			spare := s.dbBakPath
			s.mu.RUnlock()
			if err := s.SnapshotTo(t.Context(), spare); err != nil {
				t.Fatal(err)
			}
			setGoldIn(s, c, "npc-repair", 900)
			held := holdBootReads(s)
			held.spareFrom = time.Now().Add(test.began)
			close(held.stopped)
			path := filepath.Join(dir, "snapshot.db")
			for range 2 {
				if err := s.SnapshotTo(t.Context(), path); err != nil {
					t.Fatal(err)
				}
			}
			assertSpareTaken(t, spare, path, test.takes)
		})
	}
}

/*
================
TestTheBootRecordsWhenItsSpareBegan
================
*/
func TestTheBootRecordsWhenItsSpareBegan(t *testing.T) {
	t.Parallel()

	// Only a database that was there before the open gets a boot verifier.
	dir, clock := t.TempDir(), newTestClock()
	seedBootStore(t, dir, clock)
	opened := time.Now()
	s := openTest(t, dir, clock)
	s.waitBootVerified()
	s.mu.RLock()
	verifier := s.verifier
	s.mu.RUnlock()
	if verifier == nil {
		t.Fatal("the open started no boot verifier")
	}
	began := verifier.spareFrom
	if !began.After(opened) || began.After(time.Now()) {
		t.Fatalf("the spare copy began at %v, the store opened at %v", began, opened)
	}
}

/*
================
assertSpareTaken
================
*/
func assertSpareTaken(t *testing.T, spare, path string, taken bool) {
	t.Helper()
	first, err := os.Stat(spare)
	if err != nil {
		t.Fatal(err)
	}
	second, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	want := int64(900)
	if taken {
		want = 700
	}
	if gold := snapshotGold(t, path); os.SameFile(first, second) != taken || gold != want {
		t.Fatalf("same file %v with %d gold, want %v with %d", os.SameFile(first, second), gold, taken, want)
	}
	if _, err := os.Stat(path + ".partial"); !os.IsNotExist(err) {
		t.Fatalf("a partial copy stayed behind (err %v)", err)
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
