/*
===========================================================================

item_sockets_upgrade_test.go - the schema 101 and 104 steps (item sockets, #3911)

===========================================================================
*/
package store

import (
	"errors"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/testsupport/tier"
)

// preItemSocketsVersion is the schema before item sockets (98).
const preItemSocketsVersion = 98

/*
================
TestItemSocketsUpgradeRewritesNothing

A schema 98 authority upgrades to 104 with its records untouched, every item
reads without sockets, and sockets written afterwards survive a restart.
================
*/
func TestItemSocketsUpgradeRewritesNothing(t *testing.T) {
	tier.Long(t, "a schema-98 authority upgrades to 104 with its records untouched")
	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)
	c := seededCharacter()
	c.MissionInventory = []domain.InventoryRow{{Slot: 13, RefObjID: 77, Codename: "ITEM_CH_SWORD_05_A", VarianceBits: "0", StackCount: 1}}
	if err := s.CreateCharacter(testDivision, "account", c); err != nil {
		t.Fatal(err)
	}
	const recordQuery = "SELECT record FROM characters WHERE division = ? AND id = ?"
	var before, after string
	if err := s.syncDBLocked().QueryRow(recordQuery, testDivision, c.ID).Scan(&before); err != nil {
		t.Fatal(err)
	}
	s.Close()
	rewriteDatabaseMeta(t, dir, metaKeySchemaVersion, preItemSocketsVersion)
	if backup, err := UpgradeAuthority(dir, true); err != nil || backup == "" {
		t.Fatalf("upgrade %q: %v", backup, err)
	}
	reopened := openTest(t, dir, clock)
	if err := reopened.syncDBLocked().QueryRow(recordQuery, testDivision, c.ID).Scan(&after); err != nil {
		t.Fatal(err)
	}
	if before != after {
		t.Fatal("the upgrade rewrote the character")
	}
	loaded := reopened.Characters().CharactersForDivision(testDivision)[0]
	if loaded.MissionInventory[0].Sockets != (domain.ItemSockets{}) {
		t.Fatalf("an upgraded item reads sockets: %+v", loaded.MissionInventory[0])
	}
	want := domain.ItemSockets{0: {Made: true, Stone: 9, Level: 2, Skill: 77}, 2: {Made: true}}
	if !reopened.UpdateCharacter(loaded, "socket", func() bool {
		loaded.MissionInventory[0].Sockets = want
		return true
	}) {
		t.Fatal("the sockets were not written")
	}
	reopened.Close()
	if _, err := UpgradeAuthority(dir, true); !errors.Is(err, ErrAuthorityCurrent) {
		t.Fatalf("second upgrade = %v, want ErrAuthorityCurrent", err)
	}
	again := openTest(t, dir, clock)
	if got := again.Characters().CharactersForDivision(testDivision)[0].MissionInventory[0].Sockets; got != want {
		t.Fatalf("the sockets after a restart = %+v, want %+v", got, want)
	}
}
