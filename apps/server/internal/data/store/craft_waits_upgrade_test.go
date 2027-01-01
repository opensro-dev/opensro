/*
===========================================================================

craft_waits_upgrade_test.go - the schema 109 step (a recipe's wait)

===========================================================================
*/
package store

import (
	"testing"

	"opensro.online/server/internal/testsupport/tier"
)

const (
	// preCraftWaitsVersion is the schema before the waits (108).
	preCraftWaitsVersion = 108
	waitingRecipe        = 20901
	waitSeconds          = 10_800
)

/*
================
TestCraftWaitsUpgradeRewritesNothing

A schema 108 authority upgrades with its records untouched, and a wait
started afterwards survives a restart.
================
*/
func TestCraftWaitsUpgradeRewritesNothing(t *testing.T) {
	tier.Long(t, "a schema-108 authority upgrades to 109 with its records untouched")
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
	rewriteDatabaseMeta(t, dir, metaKeySchemaVersion, preCraftWaitsVersion)
	if backup, err := UpgradeAuthority(dir, true); err != nil || backup == "" {
		t.Fatalf("upgrade %q: %v", backup, err)
	}
	reopened := openTest(t, dir, clock)
	if err := reopened.syncDBLocked().QueryRow(recordQuery, testDivision, c.ID).Scan(&after); err != nil {
		t.Fatal(err)
	}
	loaded := reopened.Characters().CharactersForDivision(testDivision)[0]
	if before != after || loaded.CraftWaits != nil {
		t.Fatalf("the upgrade changed the character: %+v", loaded.CraftWaits)
	}
	if !reopened.UpdateCharacter(loaded, "craft-piece", func() bool { loaded.StartCraftWait(waitingRecipe, waitSeconds, 0); return true }) {
		t.Fatal("the wait was not written")
	}
	reopened.Close()
	got := openTest(t, dir, clock).Characters().CharactersForDivision(testDivision)[0]
	if left := got.CraftWaitLeft(waitingRecipe, 1); left != waitSeconds {
		t.Fatalf("%d seconds left after a restart, want %d", left, waitSeconds)
	}
}
