/*
===========================================================================

job_gear_upgrade_test.go - the schema 108 step (the worn job gear)

===========================================================================
*/
package store

import (
	"errors"
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/testsupport/tier"
)

// preJobGearVersion is the schema before the worn job gear (107).
const preJobGearVersion = 107

/*
================
TestJobGearUpgradeRewritesNothing

A schema 107 authority upgrades to 108 with its records untouched, and a
piece worn afterwards survives a restart.
================
*/
func TestJobGearUpgradeRewritesNothing(t *testing.T) {
	tier.Long(t, "a schema-107 authority upgrades to 108 with its records untouched")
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
	rewriteDatabaseMeta(t, dir, metaKeySchemaVersion, preJobGearVersion)
	if backup, err := UpgradeAuthority(dir, true); err != nil || backup == "" {
		t.Fatalf("upgrade %q: %v", backup, err)
	}
	reopened := openTest(t, dir, clock)
	if err := reopened.syncDBLocked().QueryRow(recordQuery, testDivision, c.ID).Scan(&after); err != nil {
		t.Fatal(err)
	}
	loaded := reopened.Characters().CharactersForDivision(testDivision)[0]
	if before != after || loaded.JobGear != nil {
		t.Fatalf("the upgrade changed the character: %+v", loaded.JobGear)
	}
	want := []domain.InventoryRow{{Slot: 9, RefObjID: 640000, Codename: "RING", VarianceBits: "7", StackCount: 1}}
	if !reopened.UpdateCharacter(loaded, "job-gear-transfer", func() bool { loaded.WearJobGear(want); return true }) {
		t.Fatal("the gear was not written")
	}
	reopened.Close()
	if _, err := UpgradeAuthority(dir, true); !errors.Is(err, ErrAuthorityCurrent) {
		t.Fatalf("second upgrade = %v, want ErrAuthorityCurrent", err)
	}
	got := openTest(t, dir, clock).Characters().CharactersForDivision(testDivision)[0]
	if !reflect.DeepEqual(got.WornJobGear(), want) {
		t.Fatalf("the gear after a restart = %+v, want %+v", got.WornJobGear(), want)
	}
}
