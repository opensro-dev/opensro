/*
===========================================================================

public_roster_test.go - the website's copies are renewed only when written

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
)

const (
	rosterTestShard = "test"
	rosterTestWorn  = 6
	rosterTestBag   = domain.EquipmentSlotEnd + 3
	rosterTestItem  = 101
)

/*
================
newRosterTestStore

A store with the named characters, each with a worn item that has an option,
a bag item and an avatar item.
================
*/
func newRosterTestStore(t *testing.T, names ...string) (*store.Store, []*domain.Character) {
	t.Helper()
	authority, err := store.Open(t.TempDir(), store.Options{DefaultSkills: func(string, []uint32) ([]uint32, error) { return []uint32{1}, nil }})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	var out []*domain.Character
	for _, name := range names {
		c := &domain.Character{Name: name, ModelCodename: "CHAR_CH_MAN_ADVENTURER"}
		if err := authority.CreateCharacter(rosterTestShard, name, c); err != nil {
			t.Fatal(err)
		}
		authority.MutateCharacter(c, "test-items", func() {
			c.MissionInventory = []domain.InventoryRow{
				{Slot: rosterTestWorn, RefObjID: rosterTestItem, Plus: 3, MagicOptions: []uint64{7}},
				{Slot: rosterTestBag, RefObjID: rosterTestItem},
			}
			c.AvatarInventory = &domain.AvatarInventory{Rows: []domain.InventoryRow{{Slot: 0, RefObjID: rosterTestItem}}}
		})
		out = append(out, c)
	}
	return authority, out
}

/*
================
rosterCopyNamed
================
*/
func rosterCopyNamed(t *testing.T, copies []*domain.Character, name string) *domain.Character {
	t.Helper()
	for _, c := range copies {
		if c.Name == name {
			return c
		}
	}
	t.Fatalf("%s is not in the roster", name)
	return nil
}

/*
================
TestRosterCopiesRenewOnlyWrittenRecords

A record nobody wrote keeps its copy. A written one gets a new copy with the
new values, by an immediate write and by one that waits for the tick's commit
alike. A copy taken before a write never shows it.
================
*/
func TestRosterCopiesRenewOnlyWrittenRecords(t *testing.T) {
	authority, live := newRosterTestStore(t, "Still", "Busy")
	busy := live[1]
	copies := &rosterCopies{}
	before := copies.read(authority, rosterTestShard)
	stillBefore, busyBefore := rosterCopyNamed(t, before, "Still"), rosterCopyNamed(t, before, "Busy")

	authority.MutateCharacter(busy, "test-plus", func() {
		busy.MissionInventory[0].Plus = 9
		busy.MissionInventory[0].MagicOptions[0] = 8
		busy.AvatarInventory.Rows[0].RefObjID++
	})
	after := copies.read(authority, rosterTestShard)
	if rosterCopyNamed(t, after, "Still") != stillBefore {
		t.Error("a record nobody wrote was copied again")
	}
	busyAfter := rosterCopyNamed(t, after, "Busy")
	if row := busyAfter.MissionInventory[0]; row.Plus != 9 || row.MagicOptions[0] != 8 || busyAfter.AvatarInventory.Rows[0].RefObjID != rosterTestItem+1 {
		t.Errorf("the new copy misses the write: %+v", busyAfter.MissionInventory)
	}
	if row := busyBefore.MissionInventory[0]; row.Plus != 3 || row.MagicOptions[0] != 7 || busyBefore.AvatarInventory.Rows[0].RefObjID != rosterTestItem {
		t.Errorf("the write reached a copy taken before it: %+v", busyBefore.MissionInventory)
	}

	authority.MutateCharacterDeferred(busy, "test-hidden", func() { busy.PublicHidden = true })
	if !rosterCopyNamed(t, copies.read(authority, rosterTestShard), "Busy").PublicHidden {
		t.Error("a deferred write did not renew the copy")
	}
}

/*
================
TestRosterCopiesFollowTheRoster

A new character appears in the next read, the copies leave the bag out and
keep what is worn, and the copy of a record off the roster is let go.
================
*/
func TestRosterCopiesFollowTheRoster(t *testing.T) {
	authority, _ := newRosterTestStore(t, "First")
	copies := &rosterCopies{}
	first := rosterCopyNamed(t, copies.read(authority, rosterTestShard), "First")
	if len(first.MissionInventory) != 1 || first.MissionInventory[0].Slot != rosterTestWorn || first.AvatarInventory == nil {
		t.Fatalf("copied items: %+v", first.MissionInventory)
	}
	second := &domain.Character{Name: "Second", ModelCodename: "CHAR_CH_MAN_ADVENTURER"}
	if err := authority.CreateCharacter(rosterTestShard, "alpha", second); err != nil {
		t.Fatal(err)
	}
	if got := copies.read(authority, rosterTestShard); len(got) != 2 || len(copies.kept) != 2 {
		t.Fatalf("%d copies, %d kept after a creation", len(got), len(copies.kept))
	}
	if got := copies.read(authority, "another"); len(got) != 0 || len(copies.kept) != 0 {
		t.Fatalf("%d copies, %d kept for an empty roster", len(got), len(copies.kept))
	}
}
