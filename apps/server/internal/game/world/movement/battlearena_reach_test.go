/*
===========================================================================

battlearena_reach_test.go - every Score gate reaches every monster spot

Port-only, not native (#3910). The Score arenas are one later-client
object deck each (Score_8 is mayan_08, asset 2153), above water. In
Score_8 each team lands in a gate yard whose ways onto the deck are two
one-way internal edges (flags 0x6: closed from the deck's side, open
from the yard's), so a fighter can leave the yard but not walk back in;
a walker that read those edges as closed both ways stays in the yard,
which this test catches. A live
match scored nothing (2026-11-26) and the yard read as a cage; this pins
that the server's movement query walks from each gate's landing to
every band-1 spot along the planner's route, in all three sizes.

The arena regions exist only in a projection built with
SRO_BATTLE_ARENA=on; without them the test skips.

===========================================================================
*/
package movement

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// scoreSpotArrival is how near a walk's end must come to the spot.
const scoreSpotArrival = 1.0

/*
================
TestScoreGatesReachEveryMonsterSpot
================
*/
func TestScoreGatesReachEveryMonsterSpot(t *testing.T) {
	paths := gamedatatest.Paths(t)
	for _, region := range battlearena.GateRegions() {
		bundle := filepath.Join(paths.WorldAuthorityDir, "movement", "outdoor", "regions", fmt.Sprintf("region-%04x.json", region))
		if _, err := os.Stat(bundle); err != nil {
			t.Skipf("arena region %#x is not projected (SRO_BATTLE_ARENA off): %v", region, err)
		}
	}
	v := realAuthorityValidator(t)
	for _, world := range battlearena.Worlds {
		if world.Rule != battlearena.RuleScore {
			continue
		}
		for _, gate := range world.Gates {
			t.Run(gate.CodeName, func(t *testing.T) {
				// The gate's spot stands above the deck; the landing is the deck under it.
				y, ok := v.WalkableSpawnHeightAt(gate.RegionID, gate.X, gate.Y, gate.Z)
				if !ok {
					t.Fatalf("no surface under the gate")
				}
				from := simulation.Spawn{RegionID: gate.RegionID, X: gate.X, Y: y, Z: gate.Z}
				spots := 0
				for _, spot := range battlearena.SpawnsFor(world, 1) {
					goal := simulation.Spawn{RegionID: spot.RegionID, X: spot.X, Y: spot.Y, Z: spot.Z}
					if rest := walkScoreRoute(t, v, from, goal); simulation.WorldDistance2D(rest, goal) > scoreSpotArrival {
						t.Errorf("%s at (%d %.0f,%.0f): the walk ends at %+v", spot.Codename, spot.RegionID, spot.X, spot.Z, rest)
					}
					spots++
				}
				if spots == 0 {
					t.Fatal("no band-1 spots")
				}
			})
		}
	}
}

// flagPoleArrival is how near a walk's end must come to a pole: the
// flag's touch range (the Capture the Flag event's channel range).
const flagPoleArrival = 15.0

/*
================
TestFlagGatesReachEveryPole

The Flag arenas' half of the reach: from each gate's landing a fighter
walks the planner's route out of the camp to every pole of the world
(the white one, and both teams' own), close enough to touch it. A live
Flag match (2026-11-27) took no flag: every fighter stayed in the camp.
================
*/
func TestFlagGatesReachEveryPole(t *testing.T) {
	paths := gamedatatest.Paths(t)
	for _, region := range battlearena.GateRegions() {
		bundle := filepath.Join(paths.WorldAuthorityDir, "movement", "outdoor", "regions", fmt.Sprintf("region-%04x.json", region))
		if _, err := os.Stat(bundle); err != nil {
			t.Skipf("arena region %#x is not projected (SRO_BATTLE_ARENA off): %v", region, err)
		}
	}
	v := realAuthorityValidator(t)
	for _, world := range battlearena.Worlds {
		if world.Rule != battlearena.RuleFlag {
			continue
		}
		for _, gate := range world.Gates {
			t.Run(gate.CodeName, func(t *testing.T) {
				y, ok := v.WalkableSpawnHeightAt(gate.RegionID, gate.X, gate.Y, gate.Z)
				if !ok {
					t.Fatalf("no surface under the gate")
				}
				from := simulation.Spawn{RegionID: gate.RegionID, X: gate.X, Y: y, Z: gate.Z}
				poles := battlearena.PolesFor(world)
				if len(poles) == 0 {
					t.Fatal("no poles")
				}
				for _, pole := range poles {
					goal := simulation.Spawn{RegionID: pole.RegionID, X: pole.X, Y: pole.Y, Z: pole.Z}
					if rest := walkScoreRoute(t, v, from, goal); simulation.WorldDistance2D(rest, goal) > flagPoleArrival {
						t.Errorf("pole of side %d at (%d %.0f,%.0f): the walk ends at %+v, %.0f away",
							pole.Owner, pole.RegionID, pole.X, pole.Z, rest, simulation.WorldDistance2D(rest, goal))
					}
				}
			})
		}
	}
}

/*
================
walkScoreRoute

Plans the route and walks it leg by leg through the movement query,
each leg from the owner the previous one reached, as a fighter clicking
the waypoints would. Returns where the walk ends.
================
*/
func walkScoreRoute(t *testing.T, v *WaterValidator, from, goal simulation.Spawn) simulation.Spawn {
	t.Helper()
	route := v.SettleMonsterGlobalRoute(
		monster.Pose{RegionID: from.RegionID, X: from.X, Y: from.Y, Z: from.Z},
		monster.Pose{RegionID: goal.RegionID, X: goal.X, Y: goal.Y, Z: goal.Z})
	if route == nil || route.Status() != monster.NavigationRouteReady {
		return from
	}
	at, owner := from, simulation.NavOwner{}
	for index := range route.Len() {
		point := route.Point(index)
		report := v.ClipMovementPathFrom(at, owner, simulation.Spawn{RegionID: point.RegionID, X: point.X, Y: point.Y, Z: point.Z})
		at, owner = report.Rest, report.RestOwner
	}
	return at
}

/*
================
TestArenaCampsAreOneWay

The other half of the yards' one-way edges, in the Score and the flag
arenas alike: a fighter who left the camp never walks back in, neither
along the planner's route nor by a straight click at the gate; only the
revival returns them there. They start from the band-1 monster spots
and from the other team's landing.
================
*/
func TestArenaCampsAreOneWay(t *testing.T) {
	paths := gamedatatest.Paths(t)
	for _, region := range battlearena.GateRegions() {
		bundle := filepath.Join(paths.WorldAuthorityDir, "movement", "outdoor", "regions", fmt.Sprintf("region-%04x.json", region))
		if _, err := os.Stat(bundle); err != nil {
			t.Skipf("arena region %#x is not projected (SRO_BATTLE_ARENA off): %v", region, err)
		}
	}
	v := realAuthorityValidator(t)
	for _, world := range battlearena.Worlds {
		landings := make([]simulation.Spawn, len(world.Gates))
		for side, gate := range world.Gates {
			y, ok := v.WalkableSpawnHeightAt(gate.RegionID, gate.X, gate.Y, gate.Z)
			if !ok {
				t.Fatalf("%s: no surface under the gate", gate.CodeName)
			}
			landings[side] = simulation.Spawn{RegionID: gate.RegionID, X: gate.X, Y: y, Z: gate.Z}
		}
		for side, gate := range world.Gates {
			t.Run(gate.CodeName, func(t *testing.T) {
				landing := landings[side]
				if !v.InCamp(landing, landing) {
					t.Fatal("the landing is not in its own camp")
				}
				var starts []simulation.Spawn
				for _, spot := range battlearena.SpawnsFor(world, 1) {
					starts = append(starts, simulation.Spawn{RegionID: spot.RegionID, X: spot.X, Y: spot.Y, Z: spot.Z})
				}
				for other := range landings {
					if other != side {
						starts = append(starts, landings[other])
					}
				}
				for _, from := range starts {
					if v.InCamp(landing, from) {
						t.Fatalf("%+v lies in the camp", from)
					}
					if rest := walkScoreRoute(t, v, from, landing); v.InCamp(landing, rest) {
						t.Errorf("from %+v the route walks back into the camp, to %+v", from, rest)
					}
					report := v.ClipMovementPathFrom(from, simulation.NavOwner{}, landing)
					if v.InCamp(landing, report.Rest) {
						t.Errorf("from %+v a straight click walks back into the camp, to %+v", from, report.Rest)
					}
				}
			})
		}
	}
}
