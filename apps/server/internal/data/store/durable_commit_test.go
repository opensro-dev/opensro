/*
===========================================================================

durable_commit_test.go - Server Mission commits are on disk before they
answer, under SRO_STORE_ASYNC_COMMIT too

The proofs read the database through a second connection that never
drains the writer: what it sees is what a crash at that instant keeps.

  - A mission save queued behind a parked batch waits for it, then is on
    disk when it returns, after the batch it waited for (the prefix holds).
  - A failing writer refuses the save, and the engine's state comes back.
  - An in-door contribution and its door's records reach disk together,
    before the door answers.

===========================================================================
*/
package store

import (
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/testsupport/wait"
)

const (
	// durableWait bounds the waits on a durable door.
	durableWait = 5 * time.Second
	// probeTable is the table a failing batch writes to; it exists only
	// once the test creates it, which ends the failure.
	probeTable = "durable_probe"
)

/*
================
rawMeta

The meta row as a crash would leave it: read on a connection of its own,
which never drains the asynchronous writer.
================
*/
func rawMeta(t *testing.T, dir, key string) string {
	t.Helper()
	db, err := sql.Open("sqlite", filepath.Join(dir, DBFileName))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var raw string
	err = db.QueryRow("SELECT value FROM meta WHERE key = ?", key).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return ""
	}
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

/*
================
rawExec
================
*/
func rawExec(t *testing.T, dir, query string) {
	t.Helper()
	db, err := sql.Open("sqlite", filepath.Join(dir, DBFileName))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(query); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestServerMissionSaveIsDurableUnderAsyncCommit
================
*/
func TestServerMissionSaveIsDurableUnderAsyncCommit(t *testing.T) {
	dir := t.TempDir()
	s, c := asyncStoreWithCharacter(t, dir, "durablesave")
	park := newParkedCommit(t)
	s.mu.Lock()
	s.beforeSQLiteCommit = park.seam
	s.mu.Unlock()

	s.MutateCharacter(c, "async-before", func() { c.Gold = int64Ptr(500) })
	<-park.inCommit
	saved := make(chan error, 1)
	go func() { saved <- s.SaveServerMissionState(testDivision, serverMissionStateFixture()) }()
	wait.Consistently(t, asyncQueueBlocked, "the durable save waits for the parked batch", func() bool { return len(saved) == 0 })
	park.free()
	select {
	case err := <-saved:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(durableWait):
		t.Fatal("the durable save never returned")
	}
	if raw := rawMeta(t, dir, metaKeyServerMissions); !strings.Contains(raw, `"generation":2`) {
		t.Fatalf("the saved state is not on disk when the save returns: %q", raw)
	}
	if raw := readCharacterRecordRaw(t, s, testDivision, "durablesave"); !strings.Contains(raw, "500") {
		t.Fatalf("the batch queued before the save is not on disk: %s", raw)
	}
}

/*
================
TestServerMissionSaveRefusedWhileWriterFails

A head batch that keeps failing blocks the queue: a durable commit cannot
pass it without leaving a gap, so the save fails and the state is the
previous one. Once the batch lands the next save goes through.
================
*/
func TestServerMissionSaveRefusedWhileWriterFails(t *testing.T) {
	dir := t.TempDir()
	s, _ := asyncStoreWithCharacter(t, dir, "durablefail")
	first := serverMissionStateFixture()
	if err := s.SaveServerMissionState(testDivision, first); err != nil {
		t.Fatal(err)
	}
	failing := &commitBatch{}
	if _, err := failing.Exec("INSERT INTO " + probeTable + " (x) VALUES (1)"); err != nil {
		t.Fatal(err)
	}
	s.mu.Lock()
	s.writer.enqueue(failing, nil)
	s.mu.Unlock()

	second := serverMissionStateFixture()
	second.Revision = first.Revision + 1
	if err := s.SaveServerMissionState(testDivision, second); !errors.Is(err, errDurableUnavailable) {
		t.Fatalf("save past a failing writer = %v", err)
	}
	if got := s.ServerMissions(testDivision).State.Revision; got != first.Revision {
		t.Fatalf("revision after the refused save = %d, want %d", got, first.Revision)
	}
	rawExec(t, dir, "CREATE TABLE "+probeTable+" (x INTEGER)")
	if err := s.SaveServerMissionState(testDivision, second); err != nil {
		t.Fatal(err)
	}
	if got := s.ServerMissions(testDivision).State.Revision; got != second.Revision {
		t.Fatalf("revision after the writer recovered = %d, want %d", got, second.Revision)
	}
}

/*
================
TestInDoorContributionRidesItsDoorDurably
================
*/
func TestInDoorContributionRidesItsDoorDurably(t *testing.T) {
	dir := t.TempDir()
	s, c := asyncStoreWithCharacter(t, dir, "durabledoor")
	park := newParkedCommit(t)
	s.mu.Lock()
	s.beforeSQLiteCommit = park.seam
	s.mu.Unlock()
	s.MutateCharacter(c, "async-before", func() { c.Gold = int64Ptr(7) })
	<-park.inCommit

	done := make(chan int64, 1)
	go func() {
		var seq int64
		s.UpdateCharacter(c, "contribute", func() bool {
			c.Gold = int64Ptr(9)
			seq = s.AppendServerMissionContributionInDoor(testDivision, domain.ServerMissionContribution{Instance: 1, Kind: "test-counter", Key: "k", Amount: 1, AtMs: 1})
			return true
		})
		done <- seq
	}()
	wait.Consistently(t, asyncQueueBlocked, "the durable door waits for the parked batch", func() bool { return len(done) == 0 })
	park.free()
	var seq int64
	select {
	case seq = <-done:
	case <-time.After(durableWait):
		t.Fatal("the durable door never answered")
	}
	if seq != 1 {
		t.Fatalf("first contribution sequence = %d, want 1", seq)
	}
	if raw := rawMeta(t, dir, metaKeyServerMissions); !strings.Contains(raw, `"test-counter"`) {
		t.Fatalf("the contribution is not on disk when the door answers: %q", raw)
	}
}
