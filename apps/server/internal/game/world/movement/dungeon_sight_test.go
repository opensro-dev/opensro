/*
===========================================================================

dungeon_sight_test.go - Combat sight across stacked cave floors and ramps.

===========================================================================
*/
package movement

import (
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestLineOfSightDonwhangFloors

BR-261212-2117-E82C. The report pins the lower corridor. Place
synthetic attackers on the overlapping floors of the shipped mesh.
================
*/
func TestLineOfSightDonwhangFloors(t *testing.T) {
	v := realAuthorityValidator(t)
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: v}}
	for _, tc := range []struct {
		name     string
		from, to simulation.Spawn
		clear    bool
	}{
		{"upper to corridor", donwhangCaveSpawn(594, 420, -82), donwhangCaveSpawn(624, 0, -52), false},
		{"middle to corridor", donwhangCaveSpawn(650.7, 140, -107.7), donwhangCaveSpawn(635.7, 0, -101.7), false},
		{"upper room", donwhangCaveSpawn(594, 420, -82), donwhangCaveSpawn(624, 420, -52), true},
		{"overhead", donwhangCaveSpawn(624, 420, -52), donwhangCaveSpawn(624, 0, -52), false},
		{"below", donwhangCaveSpawn(624, 0, -52), donwhangCaveSpawn(624, 420, -52), false},
		{"lower corridor", donwhangCaveSpawn(624, 0, -52), donwhangCaveSpawn(625, 0, -53), true},
		{"down ramp", donwhangCaveSpawn(629, -2.220184, 74), donwhangCaveSpawn(630, -9.984, 125), true},
		{"down ramp with rounded hint", donwhangCaveSpawn(629, -2.220184, 74), donwhangCaveSpawn(630, 0, 125), true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			owner, _, ok := v.ResolveNavOwner(tc.from, simulation.NavOwner{})
			if !ok {
				t.Fatal("no caster floor")
			}
			for _, o := range []simulation.NavOwner{owner, {}} {
				if got := rt.LineOfSight(tc.from, o, tc.to); got != tc.clear {
					t.Errorf("caster owner %+v sight = %v, want %v", o, got, tc.clear)
				}
			}
		})
	}
}

/*
================
TestLineOfSightDonwhangDoorways
================
*/
func TestLineOfSightDonwhangDoorways(t *testing.T) {
	v := realAuthorityValidator(t)
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: v}}
	surface := v.caveSurface(donwhangCaveRegion)
	if surface == nil {
		t.Fatal("no cave surface")
	}
	for _, pair := range rampDoorwayPairs {
		from, to := rampDoorwayCells(t, surface, pair[1], pair[0])
		if !rt.LineOfSight(from, simulation.NavOwner{}, to) {
			t.Errorf("connected doorway %d -> %d lost sight", pair[1], pair[0])
		}
	}
}

/*
================
TestLineOfSightDungeonNeedsFinalFloor
================
*/
func TestLineOfSightDungeonNeedsFinalFloor(t *testing.T) {
	from := donwhangCaveSpawn(624, 420, -52)
	to := donwhangCaveSpawn(624, 0, -52)
	v := &fakeSegmentClipValidator{}
	for leg := 0; leg < maxLineOfSightLegs; leg++ {
		v.reports = append(v.reports, ClipReport{Outcome: ClipArrived, Rest: from, continuation: true})
	}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: v}}
	if rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("unresolved doorway chain cleared a different floor")
	}
}

/*
================
TestLineOfSightDungeonNearDoorwaySettles
================
*/
func TestLineOfSightDungeonNearDoorwaySettles(t *testing.T) {
	from := donwhangCaveSpawn(624, 0, -52)
	to := donwhangCaveSpawn(626, 0, -52)
	v := &fakeSegmentClipValidator{reports: []ClipReport{{Outcome: ClipArrived, Rest: from, continuation: true}}}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: v}}
	if !rt.LineOfSight(from, simulation.NavOwner{}, to) || len(v.froms) != 1 {
		t.Fatal("a nearby same-floor doorway should settle on its first leg")
	}
}
