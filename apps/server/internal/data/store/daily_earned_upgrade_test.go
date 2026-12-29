/*
===========================================================================

daily_earned_upgrade_test.go - the schema 106 step (the day's match reward
counts)

===========================================================================
*/
package store

import (
	"errors"
	"testing"

	"opensro.online/server/internal/testsupport/tier"
)

// preDailyEarnedVersion is the schema before the daily counts (105).
const preDailyEarnedVersion = 105

/*
================
TestDailyEarnedUpgradeRewritesNothing

A schema 105 authority upgrades to 106 with its records untouched, and a
count taken afterwards survives a restart.
================
*/
func TestDailyEarnedUpgradeRewritesNothing(t *testing.T) {
	tier.Long(t, "a schema-105 authority upgrades to 106 with its records untouched")
	const recordQuery = "SELECT record FROM characters WHERE division = ? AND id = ?"
	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)
	c := seededCharacter()
	if err := s.CreateCharacter(testDivision, "account", c); err != nil {
		t.Fatal(err)
	}
	var before, after string
	if err := s.syncDBLocked().QueryRow(recordQuery, testDivision, c.ID).Scan(&before); err != nil {
		t.Fatal(err)
	}
	s.Close()
	rewriteDatabaseMeta(t, dir, metaKeySchemaVersion, preDailyEarnedVersion)
	if backup, err := UpgradeAuthority(dir, true); err != nil || backup == "" {
		t.Fatalf("upgrade %q: %v", backup, err)
	}
	reopened := openTest(t, dir, clock)
	if err := reopened.syncDBLocked().QueryRow(recordQuery, testDivision, c.ID).Scan(&after); err != nil {
		t.Fatal(err)
	}
	loaded := reopened.Characters().CharactersForDivision(testDivision)[0]
	if before != after || loaded.DailyEarned != nil {
		t.Fatalf("the upgrade changed the character: %+v", loaded.DailyEarned)
	}
	const source, dayMs, count = "styria-win-items", int64(1), 3
	if !reopened.UpdateCharacter(loaded, "earn-daily", func() bool { loaded.CountDaily(source, dayMs, count); return true }) {
		t.Fatal("the count was not written")
	}
	reopened.Close()
	if _, err := UpgradeAuthority(dir, true); !errors.Is(err, ErrAuthorityCurrent) {
		t.Fatalf("second upgrade = %v, want ErrAuthorityCurrent", err)
	}
	restored := openTest(t, dir, clock)
	if n := restored.DailyEarnedByAccount(source, dayMs)["account"]; n != count {
		t.Fatalf("account earned %d, want %d", n, count)
	}
	got := restored.Characters().CharactersForDivision(testDivision)[0]
	if kept := got.DailyCount(source, dayMs); kept != count {
		t.Fatalf("a restart left a count of %d, want %d", kept, count)
	}
}
