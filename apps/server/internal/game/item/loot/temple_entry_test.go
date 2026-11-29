/*
===========================================================================

temple_entry_test.go - the native Hole ratios retain their zero-or-one tries

===========================================================================
*/
package loot

import (
	"fmt"
	"testing"
)

/*
================
TestTempleEntryRewards
================
*/
func TestTempleEntryRewards(t *testing.T) {
	before := consumables
	t.Cleanup(func() { consumables = before })
	consumables = nativeConsumables
	source := cap110Rewards{Version: 1, Groups: map[int][]groupDrop{}}
	bands := []struct {
		family, band string
		grades       int
	}{
		{"TOGUI", "35_50", 2}, {"TOGUI", "51_60", 2}, {"TOGUI", "61_70", 2},
		{"FLAME", "71_80", 4}, {"FLAME", "81_90", 4},
		{"WRECK", "91_100", 4}, {"WRECK", "100_110", 4},
	}
	ratios := [...]float32{0.3, 0.2, 0.2, 0.1}
	for _, row := range bands {
		for grade := 1; grade <= row.grades; grade++ {
			source.Fixed = append(source.Fixed, assignedDrop{
				Monster:     "MOB_GOD_PILLAR_ENVY_DROP_" + row.band,
				Item:        fmt.Sprintf("ITEM_ETC_TELEPORT_HOLE_%s_%s_LEVEL_%d", row.family, row.band, grade),
				Min:         0,
				Max:         1,
				Probability: ratios[grade-1],
			})
		}
	}
	dir := t.TempDir()
	writeRewards(t, dir, "temple-entry-rewards.txt", source)
	if err := InitTempleEntry(dir, false); err != nil {
		t.Fatal(err)
	}
	if got, err := AssignedDropChances(source.Fixed[0].Monster); err != nil || len(got) != 0 {
		t.Fatal("flag off installed Hole drops")
	}
	if err := InitTempleEntry(dir, true); err != nil {
		t.Fatal(err)
	}
	count := 0
	for _, band := range bands {
		rows, err := AssignedDropChances("MOB_GOD_PILLAR_ENVY_DROP_" + band.band)
		if err != nil || len(rows) != band.grades {
			t.Fatalf("band %s: %v, %v", band.band, rows, err)
		}
		for grade, row := range rows {
			want := millionChance(uint32(float64(ratios[grade]) * 1e6))
			if row.Min != 0 || row.Max != 1 || row.Chance != want || row.PerKill != countedChance(0, 1, want) {
				t.Fatalf("native 0..1 tries lost: %+v", row)
			}
			count++
		}
	}
	if count != 22 {
		t.Fatalf("Hole rows %d", count)
	}
}
