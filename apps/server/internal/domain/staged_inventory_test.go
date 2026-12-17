/*
===========================================================================
staged_inventory_test.go - unchanged bags and late edits in staged saves
===========================================================================
*/
package domain

import "testing"

/*
================
TestStagedInventoryLateChange
================
*/
func TestStagedInventoryLateChange(t *testing.T) {
	live := []InventoryRow{{Slot: 1, MagicOptions: []uint64{1}}, {Slot: 2, MagicOptions: []uint64{2}}}
	old := stagedInventoryRows(live, nil)
	if got := testing.AllocsPerRun(25, func() { stagedInventoryRows(live, old) }); got != 0 {
		t.Fatalf("unchanged inventory allocated %g times", got)
	}
	live[1].MagicOptions[0] = 3
	next := stagedInventoryRows(live, old)
	live[0].MagicOptions[0], live[1].MagicOptions[0] = 4, 5
	if next[0].MagicOptions[0] != 1 || next[1].MagicOptions[0] != 3 || old[1].MagicOptions[0] != 2 {
		t.Fatal("late edit lost the detached prefix or mutated an earlier stage")
	}
	short := stagedInventoryRows(next[:1], next)
	if len(short) != 1 || short[0].Slot != 1 {
		t.Fatal("shortened bag retained trailing rows")
	}
}

/*
================
BenchmarkUnchangedInventory
================
*/
func BenchmarkUnchangedInventory(b *testing.B) {
	rows := make([]InventoryRow, 120)
	previous := stagedInventoryRows(rows, nil)
	b.ReportAllocs()
	for b.Loop() {
		stagedInventoryRows(rows, previous)
	}
}
