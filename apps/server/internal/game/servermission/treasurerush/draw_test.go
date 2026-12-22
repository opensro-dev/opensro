/*
===========================================================================

draw_test.go - the region bag and the weighted contents

The bag never repeats a region before it is empty, never starts a new
round with the region that just ran, and every event starts with a full
bag. A chest's contents are distinct items, drawn by weight without
replacement, and a table whose every item is drawn yields them all.

===========================================================================
*/
package treasurerush

import (
	"math/rand/v2"
	"testing"
)

/*
================
TestRushRegionBagNeverRepeatsBeforeItEmpties
================
*/
func TestRushRegionBagNeverRepeatsBeforeItEmpties(t *testing.T) {
	random := rand.New(rand.NewPCG(1, 2))
	for trial := range 200 {
		var bag []int
		last := noRegion
		var drawn []int
		for range 9 {
			var region int
			region, bag = drawRegion(bag, 3, last, random.IntN)
			if region == last {
				t.Fatalf("trial %d: region %d drawn twice in a row (%v)", trial, region, drawn)
			}
			drawn, last = append(drawn, region), region
		}
		for round := 0; round < len(drawn); round += 3 {
			seen := map[int]bool{}
			for _, region := range drawn[round : round+3] {
				if seen[region] {
					t.Fatalf("trial %d: round %v repeats a region", trial, drawn[round:round+3])
				}
				seen[region] = true
			}
		}
	}
}

/*
================
TestRushContentsWeightedWithoutReplacement

One draw follows the weights (1:3 within a few percent over many
chests); several draws are distinct; all draws give the whole table.
================
*/
func TestRushContentsWeightedWithoutReplacement(t *testing.T) {
	random := rand.New(rand.NewPCG(3, 4))
	table := []LootEntry{{Codename: "A", Quantity: 1, Weight: 1}, {Codename: "B", Quantity: 2, Weight: 3}}
	counts := map[string]int{}
	const chests = 40000
	for range chests {
		counts[drawContents(table, nil, 1, random.IntN)[0].Codename]++
	}
	if share := float64(counts["B"]) / chests; share < 0.73 || share > 0.77 {
		t.Fatalf("B drawn %.3f of the time, want 0.75", share)
	}
	wide := []LootEntry{{Codename: "A", Quantity: 1, Weight: 5}, {Codename: "B", Quantity: 1, Weight: 1},
		{Codename: "C", Quantity: 4, Weight: 1}, {Codename: "D", Quantity: 1, Weight: 100}}
	for range 1000 {
		got := drawContents(wide, nil, 3, random.IntN)
		seen := map[string]bool{}
		for _, reward := range got {
			if seen[reward.Codename] {
				t.Fatalf("a chest holds %s twice: %+v", reward.Codename, got)
			}
			seen[reward.Codename] = true
		}
		if len(got) != 3 {
			t.Fatalf("drew %d items, want 3", len(got))
		}
	}
	all := drawContents(wide, nil, 4, random.IntN)
	if len(all) != 4 || all[0].Quantity == 0 {
		t.Fatalf("every item drawn = %+v", all)
	}
}
