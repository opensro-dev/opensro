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
  - The item identity counter moves forward across a reopen.

===========================================================================
*/
package store

import (
	"database/sql"
	"errors"
	"math"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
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

	done := make(chan uint64, 1)
	go func() {
		var id uint64
		s.UpdateCharacter(c, "reinforce", func() bool {
			c.Gold = int64Ptr(9)
			id, _ = s.AllocateItemRecordInDoor()
			s.AppendServerMissionContributionInDoor(testDivision, domain.ServerMissionContribution{Instance: 1, Kind: "alchemy-success", Key: "k", Amount: 1, AtMs: 1})
			return true
		})
		done <- id
	}()
	wait.Consistently(t, asyncQueueBlocked, "the durable door waits for the parked batch", func() bool { return len(done) == 0 })
	park.free()
	var id uint64
	select {
	case id = <-done:
	case <-time.After(durableWait):
		t.Fatal("the durable door never answered")
	}
	if id != domain.ItemRecordBase {
		t.Fatalf("first identity = %d, want %d", id, domain.ItemRecordBase)
	}
	if raw := rawMeta(t, dir, metaKeyServerMissions); !strings.Contains(raw, `"alchemy-success"`) {
		t.Fatalf("the contribution is not on disk when the door answers: %q", raw)
	}
	if raw := rawMeta(t, dir, metaKeyItemRecords); raw == "" {
		t.Fatal("the identity counter is not on disk when the door answers")
	}
}

/*
================
TestItemRecordAllocatorMovesForward

Identities never repeat: not within a run, not across a reopen, and a
failed commit does not hand its identity to a later door.
================
*/
func TestItemRecordAllocatorMovesForward(t *testing.T) {
	dir := t.TempDir()
	s := openTestSync(t, dir, newTestClock())
	c := &enterworld.Character{Name: "allocator", Gold: int64Ptr(1)}
	if err := s.CreateCharacter(testDivision, "acct", c); err != nil {
		t.Fatal(err)
	}
	seen := map[uint64]bool{}
	allocate := func(store *Store, char *domain.Character) uint64 {
		var id uint64
		store.UpdateCharacter(char, "reinforce", func() bool {
			id, _ = store.AllocateItemRecordInDoor()
			return true
		})
		if seen[id] || id < domain.ItemRecordBase {
			t.Fatalf("identity %d handed out again or out of range", id)
		}
		seen[id] = true
		return id
	}
	allocate(s, c)
	allocate(s, c)
	s.Close()
	reopened := openTestSync(t, dir, newTestClock())
	again := reopened.Characters().CharactersForDivision(testDivision)[0]
	if got := allocate(reopened, again); got != domain.ItemRecordBase+2 {
		t.Fatalf("after a reopen = %d, want %d", got, domain.ItemRecordBase+2)
	}
}

/*
================
TestItemRecordIdentityKeepsExactPrecision

An identity past 2^53 (no float64 holds it) survives the counter, the
character record and a reopen digit for digit: both are written as JSON
strings, so a tool that parses them as JavaScript numbers or float64
cannot round them.
================
*/
func TestItemRecordIdentityKeepsExactPrecision(t *testing.T) {
	const high = domain.ItemRecordBase + 1<<53 + 1
	dir := t.TempDir()
	s := openTestSync(t, dir, newTestClock())
	c := &enterworld.Character{Name: "precise", Gold: int64Ptr(1)}
	if err := s.CreateCharacter(testDivision, "acct", c); err != nil {
		t.Fatal(err)
	}
	s.Close()
	rawExec(t, dir, `INSERT OR REPLACE INTO meta (key, value) VALUES ('itemRecords', '{"next":"`+strconv.FormatUint(high, 10)+`"}')`)
	reopened := openTestSync(t, dir, newTestClock())
	char := reopened.Characters().CharactersForDivision(testDivision)[0]
	var id uint64
	reopened.UpdateCharacter(char, "reinforce", func() bool {
		id, _ = reopened.AllocateItemRecordInDoor()
		char.MissionInventory = append(char.MissionInventory, domain.InventoryRow{Slot: 13, RefObjID: 1, RecordID: id})
		return true
	})
	if id != high {
		t.Fatalf("allocated %d, want %d", id, high)
	}
	reopened.Close()
	want := strconv.FormatUint(high+1, 10)
	if raw := rawMeta(t, dir, "itemRecords"); !strings.Contains(raw, `"next":"`+want+`"`) {
		t.Fatalf("counter record %s does not hold %s as a string", raw, want)
	}
	last := openTestSync(t, dir, newTestClock())
	row := last.Characters().CharactersForDivision(testDivision)[0].MissionInventory
	if len(row) == 0 || row[len(row)-1].RecordID != high {
		t.Fatalf("identity after a reopen = %v, want %d", row, high)
	}
	if got := last.ItemRecordNext(); got != high+1 {
		t.Fatalf("next after a reopen = %d, want %d", got, high+1)
	}
	var record string
	if err := last.syncDBLocked().QueryRow("SELECT record FROM characters WHERE division = ?", testDivision).Scan(&record); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(record, `"recordId":"`+strconv.FormatUint(high, 10)+`"`) {
		t.Fatal("the character record does not hold the identity as a string")
	}
}

/*
================
TestItemRecordCounterRefusesDamagedRows

The writer puts no counter row down before the first allocation, so a
present row below the allocator's range is damage. Reading it as a
fresh store would restart at ItemRecordBase and hand out identities
that items already carry; the open fails instead.
================
*/
func TestItemRecordCounterRefusesDamagedRows(t *testing.T) {
	for name, value := range map[string]string{
		"empty object": `{}`,
		"zero":         `{"next":"0"}`,
		"below base":   `{"next":"5"}`,
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			s := openTestSync(t, dir, newTestClock())
			s.Close()
			rawExec(t, dir, `INSERT OR REPLACE INTO meta (key, value) VALUES ('itemRecords', '`+value+`')`)
			reopened, err := Open(dir, Options{Now: newTestClock().Now, DefaultSkills: testSkillSeeder})
			if err == nil {
				reopened.Close()
				t.Fatalf("Open accepted the counter row %s", value)
			}
		})
	}
}

/*
================
TestItemRecordAllocatorStopsAtTheEnd

A counter at the last value refuses the allocation instead of wrapping
to zero and starting over at ItemRecordBase.
================
*/
func TestItemRecordAllocatorStopsAtTheEnd(t *testing.T) {
	dir := t.TempDir()
	s := openTestSync(t, dir, newTestClock())
	c := &enterworld.Character{Name: "last", Gold: int64Ptr(1)}
	if err := s.CreateCharacter(testDivision, "acct", c); err != nil {
		t.Fatal(err)
	}
	s.Close()
	last := strconv.FormatUint(math.MaxUint64, 10)
	rawExec(t, dir, `INSERT OR REPLACE INTO meta (key, value) VALUES ('itemRecords', '{"next":"`+last+`"}')`)
	reopened := openTestSync(t, dir, newTestClock())
	char := reopened.Characters().CharactersForDivision(testDivision)[0]
	var ok bool
	reopened.UpdateCharacter(char, "reinforce", func() bool {
		_, ok = reopened.AllocateItemRecordInDoor()
		return true
	})
	if ok {
		t.Fatal("allocated past the last identity")
	}
	if got := reopened.ItemRecordNext(); got != math.MaxUint64 {
		t.Fatalf("next after a refused allocation = %d, want %d", got, uint64(math.MaxUint64))
	}
}
