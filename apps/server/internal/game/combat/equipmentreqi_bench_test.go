/*
===========================================================================
equipmentreqi_bench_test.go - the job slot read during a player relation check
===========================================================================
*/
package combat

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

const benchJobSuit = "job-suit"

/*
================
TestReqiJobSlotFollowsInventory

The bag can change between checks. Preserve first-match semantics even
when the first matching row has no reference.
================
*/
func TestReqiJobSlotFollowsInventory(t *testing.T) {
	ref := &enterworld.ItemRef{Codename: benchJobSuit}
	rows := []domain.InventoryRow{
		{Slot: int64(domain.EquipmentSlotEnd), Codename: benchJobSuit},
		{Slot: domain.JobSuitSlot},
		{Slot: domain.JobSuitSlot, Codename: benchJobSuit},
	}
	equipment := ReqiEquipment{C: &enterworld.Character{MissionInventory: rows}, Items: itemRefs{benchJobSuit: ref}}
	if _, _, found := equipment.Item(domain.JobSuitSlot); found {
		t.Fatal("an unresolved first match must not fall through to a duplicate")
	}
	rows[1].Slot = int64(domain.EquipmentSlotEnd) + 1
	if got, _, found := equipment.Item(domain.JobSuitSlot); !found || got != ref {
		t.Fatal("late equipment slot missed")
	}
	equipment.C.MissionInventory = rows[:2]
	if _, _, found := equipment.Item(domain.JobSuitSlot); found {
		t.Fatal("removed job suit still counted")
	}
}

/*
================
BenchmarkReqiJobSlot

A full bag can precede a late equip, or the job slot can be empty.
================
*/
func BenchmarkReqiJobSlot(b *testing.B) {
	bag := make([]domain.InventoryRow, domain.MaxInventorySize-domain.EquipmentSlotEnd)
	for i := range bag {
		bag[i].Slot = int64(i) + int64(domain.EquipmentSlotEnd)
	}
	suit := domain.InventoryRow{Slot: domain.JobSuitSlot, Codename: benchJobSuit}
	b.Run("absent", func(b *testing.B) { benchmarkJobSuit(b, bag, false) })
	b.Run("first", func(b *testing.B) { benchmarkJobSuit(b, append([]domain.InventoryRow{suit}, bag...), true) })
	b.Run("last", func(b *testing.B) { benchmarkJobSuit(b, append(bag, suit), true) })
}

/*
================
benchmarkJobSuit
================
*/
func benchmarkJobSuit(b *testing.B, rows []domain.InventoryRow, worn bool) {
	ref := &enterworld.ItemRef{Codename: benchJobSuit}
	equipment := ReqiEquipment{C: &enterworld.Character{MissionInventory: rows}, Items: itemRefs{benchJobSuit: ref}}
	b.ReportAllocs()
	for b.Loop() {
		got, _, found := equipment.Item(domain.JobSuitSlot)
		if found != worn || (found && got != ref) {
			b.Fatal("job suit lookup changed")
		}
	}
}
