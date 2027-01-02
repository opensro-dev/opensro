/*
===========================================================================

unique_kills_test.go - tests for unique_kills.go and the schema 22 step

===========================================================================
*/
package store

import (
	"errors"
	"path/filepath"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/testsupport/tier"
)

// killAnswerWait is far longer than an answer from memory takes.
const killAnswerWait = 5 * time.Second

/*
================
TestCommunityUpgradeAddsTheUniqueKillTable

A schema 21 authority at layout 8 upgrades to 22 with an empty unique-kill
table and its records untouched; a second upgrade has nothing to do.
================
*/
func TestCommunityUpgradeAddsTheUniqueKillTable(t *testing.T) {
	tier.Long(t, "a schema-21 layout-8 authority upgrades to 22 with an empty unique-kill table")

	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	c := seededCharacter()
	if err := s.CreateCharacter(testDivision, "account", c); err != nil {
		t.Fatal(err)
	}
	var before string
	if err := s.syncDBLocked().QueryRow("SELECT record FROM characters WHERE division = ? AND id = ?", testDivision, c.ID).Scan(&before); err != nil {
		t.Fatal(err)
	}
	s.Close()
	db, err := connectDB(filepath.Join(dir, DBFileName))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("DROP TABLE unique_kills; DROP TABLE economy_ledger"); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	rewriteDatabaseMeta(t, dir, metaKeyLayoutVersion, preUniqueKillLayoutVersion)
	rewriteDatabaseMeta(t, dir, metaKeySchemaVersion, preCommunityVersion)
	if backup, err := UpgradeAuthority(dir, true); err != nil || backup == "" {
		t.Fatalf("upgrade %q: %v", backup, err)
	}
	reopened := openTest(t, dir, newTestClock())
	var after string
	if err := reopened.syncDBLocked().QueryRow("SELECT record FROM characters WHERE division = ? AND id = ?", testDivision, c.ID).Scan(&after); err != nil {
		t.Fatal(err)
	}
	if before != after {
		t.Fatal("the upgrade rewrote the character")
	}
	kills, err := reopened.UniqueKillsAfter(testDivision, 0)
	if err != nil || len(kills) != 0 {
		t.Fatalf("fresh unique-kill table %+v %v", kills, err)
	}
	reopened.Close()
	if _, err := UpgradeAuthority(dir, true); !errors.Is(err, ErrAuthorityCurrent) {
		t.Fatalf("second upgrade = %v, want ErrAuthorityCurrent", err)
	}
}

/*
================
TestUniqueKillsAppendInOrderAndSurviveReopen

Each kill takes the division's next sequence; a reopen validates and reads
them back oldest first, and a reader holding a sequence gets only newer ones.
================
*/
func TestUniqueKillsAppendInOrderAndSurviveReopen(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	for i, kill := range []domain.UniqueKill{
		{AtMs: 1000, RefObjID: 1954, KillerCharID: 7, KillerName: "Kekw"},
		{AtMs: 2000, RefObjID: 1982, KillerCharID: 8, KillerName: "Lune"},
	} {
		recorded, err := s.RecordUniqueKill(testDivision, kill)
		if err != nil || recorded.Seq != int64(i+1) {
			t.Fatalf("kill %d recorded as %+v: %v", i, recorded, err)
		}
	}
	if _, err := s.RecordUniqueKill(testDivision, domain.UniqueKill{AtMs: 3000}); err == nil {
		t.Fatal("a kill without a unique was recorded")
	}
	s.Close()
	reopened := openTest(t, dir, newTestClock())
	defer reopened.Close()
	all, err := reopened.UniqueKillsAfter(testDivision, 0)
	if err != nil || len(all) != 2 || all[0].KillerName != "Kekw" || all[1].Seq != 2 {
		t.Fatalf("kills after reopen %+v %v", all, err)
	}
	recent, err := reopened.UniqueKillsAfter(testDivision, 1)
	if err != nil || len(recent) != 1 || recent[0].RefObjID != 1982 {
		t.Fatalf("kills after sequence 1 %+v %v", recent, err)
	}
}

/*
================
TestLevelReachedRecordsOnlyCrossedMilestones

A gain records the milestones it crossed; a character that predates the
record never claims a lower milestone, and a recorded time is kept.
================
*/
func TestLevelReachedRecordsOnlyCrossedMilestones(t *testing.T) {
	t.Parallel()

	c := &domain.Character{}
	if !c.RecordLevelReached(18, 31, 500) || c.LevelReachedAt[20] != 500 || c.LevelReachedAt[30] != 500 || len(c.LevelReachedAt) != 2 {
		t.Fatalf("18 -> 31 recorded %v", c.LevelReachedAt)
	}
	if c.RecordLevelReached(31, 39, 600) {
		t.Fatal("31 -> 39 crossed no milestone")
	}
	old := &domain.Character{}
	if old.RecordLevelReached(80, 81, 700) || len(old.LevelReachedAt) != 0 {
		t.Fatalf("an existing level 80 claimed %v", old.LevelReachedAt)
	}
	c.LevelReachedAt[40] = 650
	c.RecordLevelReached(35, 41, 900)
	if c.LevelReachedAt[40] != 650 {
		t.Fatal("a recorded milestone time was overwritten")
	}
}

// --- Restart, provenance and UTC interval boundaries share the same history. ---
func TestMonthlyKillIndex(t *testing.T) {
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	if err := s.EnableMonthlyUniques(); err != nil {
		t.Fatal(err)
	}
	for i, eligible := range []bool{false, true, true, false} {
		k := domain.UniqueKill{AtMs: int64(i + 1), RefObjID: 1954, KillerCharID: 7, KillerName: "Hunter"}
		if _, err := s.RecordRankedUniqueKill(testDivision, k, eligible); err != nil {
			t.Fatal(err)
		}
	}
	s.Close()
	db := openTest(t, dir, newTestClock())
	defer db.Close()
	if err := db.EnableMonthlyUniques(); err != nil {
		t.Fatal(err)
	}
	rows, err := db.MonthlyKills(testDivision, 1, 3)
	if err != nil || len(rows) != 1 || rows[0].Seq != 2 {
		t.Fatalf("monthly rows %+v: %v", rows, err)
	}
	all, err := db.UniqueKillsAfter(testDivision, 0)
	if err != nil || len(all) != 4 {
		t.Fatalf("history changed: %d %v", len(all), err)
	}
}

/*
================
TestAskingForNewKillsNeverWaitsForTheStore

The Unique Status feed asks every second from inside the game tick. A reader
that has seen every kill gets its answer while a writer holds the store, and
the next kill is found at once.
================
*/
func TestAskingForNewKillsNeverWaitsForTheStore(t *testing.T) {
	s := openTest(t, t.TempDir(), newTestClock())
	first, err := s.RecordUniqueKill(testDivision, domain.UniqueKill{RefObjID: 1954, AtMs: 1})
	if err != nil {
		t.Fatal(err)
	}
	answered := make(chan error, 1)
	s.mu.Lock()
	go func() {
		kills, err := s.UniqueKillsAfter(testDivision, first.Seq)
		if len(kills) != 0 {
			err = errors.New("a kill after the newest one")
		}
		answered <- err
	}()
	select {
	case err = <-answered:
	case <-time.After(killAnswerWait):
		err = errors.New("the question waited for the store lock")
	}
	s.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.RecordUniqueKill(testDivision, domain.UniqueKill{RefObjID: 1982, AtMs: 2})
	if err != nil {
		t.Fatal(err)
	}
	kills, err := s.UniqueKillsAfter(testDivision, first.Seq)
	if err != nil || len(kills) != 1 || kills[0].Seq != second.Seq {
		t.Fatalf("after a new kill: %+v %v", kills, err)
	}
}

/*
================
TestAReadLearnsTheNewestKill

After a restart the store has recorded nothing yet, so the first read names
the newest kill. A page that ends before it must not hide the rest.
================
*/
func TestAReadLearnsTheNewestKill(t *testing.T) {
	dir := t.TempDir()
	s := openTest(t, dir, newTestClock())
	for at := int64(1); at <= 3; at++ {
		if _, err := s.RecordUniqueKill(testDivision, domain.UniqueKill{RefObjID: 1954, AtMs: at}); err != nil {
			t.Fatal(err)
		}
	}
	s.Close()
	s = openTest(t, dir, newTestClock())
	if s.newestKills.none(testDivision, 3) {
		t.Fatal("a fresh store claims to know its newest kill")
	}
	if kills, err := s.UniqueKillsAfter(testDivision, 3); err != nil || len(kills) != 0 {
		t.Fatalf("past the newest: %+v %v", kills, err)
	}
	if !s.newestKills.none(testDivision, 3) || s.newestKills.none(testDivision, 2) {
		t.Fatal("the read did not learn that kill 3 is the newest")
	}
	if kills, err := s.UniqueKillsAfter(testDivision, 1); err != nil || len(kills) != 2 {
		t.Fatalf("kills after the first: %+v %v", kills, err)
	}
}
