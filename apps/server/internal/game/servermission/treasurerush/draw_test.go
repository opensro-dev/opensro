/*
===========================================================================

draw_test.go - the region bag and the weighted contents

The bag never repeats a region before it is empty, never starts a new
round with the region that just ran, and every event starts with a full
bag. The contents' weighted draw is rewarddraw's (rewarddraw_test.go).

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
