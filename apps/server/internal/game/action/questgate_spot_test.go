/*
===========================================================================

questgate_spot_test.go - a gate stands where its owner can walk to it

===========================================================================
*/
package action

import (
	"math/rand/v2"
	"testing"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// gateSpotLow and gateSpotHigh are the rolls of a gate at the near and at
// the far end of its offset.
const (
	gateSpotLow  = 0.0
	gateSpotHigh = 1.0
)

/*
================
rollsOf

A roll source that answers the given values in turn, then the last one.
================
*/
func rollsOf(values ...float64) func() float64 {
	next := 0
	return func() float64 {
		value := values[min(next, len(values)-1)]
		next++
		return value
	}
}

/*
================
TestGateSpotTriesUntilAWalkArrives

A spot behind a wall is passed over for the next one, also when the walk
stops short of it without a refusal. With every spot walled off the gate
stands at its origin.
================
*/
func TestGateSpotTriesUntilAWalkArrives(t *testing.T) {
	const wallX, ground = 50.0, 7.0
	at := simulation.Spawn{RegionID: 25000, X: 0, Y: 5, Z: 300, Angle: 9}
	stops := func(_ string, from, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) {
		to.X, to.Y = min(to.X, wallX), ground
		return to, nil
	}
	refuses := func(_ string, from, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) {
		if to.X > wallX {
			return to, &simulation.MoveError{Reason: "blocked"}
		}
		to.Y = ground
		return to, nil
	}
	for name, wall := range map[string]func(string, simulation.Spawn, simulation.Spawn) (simulation.Spawn, *simulation.MoveError){
		"the walk stops at the wall": stops, "the walk is refused": refuses,
	} {
		rt := &Runtime{ConstrainMovement: wall}
		got := rt.gateSpot("", at, rollsOf(gateSpotHigh, gateSpotHigh, gateSpotLow, gateSpotHigh))
		want := simulation.Spawn{RegionID: at.RegionID, X: 20, Y: ground, Z: 400, Angle: at.Angle}
		if got != want {
			t.Errorf("%s: gate at %+v, want %+v", name, got, want)
		}
		if got := rt.gateSpot("", at, rollsOf(gateSpotHigh)); got != at {
			t.Errorf("%s: no spot in reach, gate at %+v, want the origin", name, got)
		}
	}
}

/*
================
TestGateSpotOverARegionBorder
================
*/
func TestGateSpotOverARegionBorder(t *testing.T) {
	at := simulation.Spawn{RegionID: 25000, X: 1900, Z: 300}
	got := (&Runtime{}).gateSpot("", at, rollsOf(gateSpotLow))
	if want := (simulation.Spawn{RegionID: 25001, X: 0, Z: 320}); got != want {
		t.Fatalf("gate at %+v, want %+v", got, want)
	}
}

/*
================
TestGatesInTownStandInTheOpen

BR-261227-1257-0867: a Hole used in Jangan put its gate where the owner
could not reach it. Every gate raised across the town is one straight walk
from its owner.
================
*/
func TestGatesInTownStandInTheOpen(t *testing.T) {
	const jangan, step, walked = 25000, 60, 400
	water := movement.NewAuthorityValidator(gamedatatest.WorldAuthorityDir(t))
	mv := movement.NewRuntime(nil, simulation.NewWorldStore())
	mv.Validator, mv.Nav = water, water
	mv.ClientClip = &movement.ClientClip{Mode: movement.ClipApply, Validator: water}
	rt := &Runtime{ConstrainMovement: mv.ConstrainMovement, portals: &portalCatalog{questGate: &questGateBuilding{ref: 19076}}}
	rt.questGates.roll = rand.New(rand.NewPCG(1, 2)).Float64

	owners, beside := 0, 0
	for x := 30.0; x < simulation.NativeRegionSize; x += step {
		for z := 30.0; z < simulation.NativeRegionSize; z += step {
			y, ok := water.WalkableTerrainHeightAt(jangan, x, z)
			if !ok {
				continue
			}
			owners++
			owner := simulation.Spawn{RegionID: jangan, X: x, Y: y, Z: z}
			gid, raised := rt.spawnOffsetGate(questGate{world: instance.ID(1), spawn: owner, owner: "Owner"})
			if !raised {
				t.Fatal("the gate was not raised")
			}
			gate := rt.questGates.byGID[gid].spawn
			if gate.X == owner.X && gate.Z == owner.Z {
				continue
			}
			beside++
			if report := water.ClipMovementPath(owner, gate); report.Outcome != movement.ClipArrived {
				t.Errorf("owner at (%.0f, %.0f): the gate at %+v is out of reach", x, z, gate)
			}
		}
	}
	if owners < walked || beside < owners*3/4 {
		t.Fatalf("%d owners, %d gates beside them", owners, beside)
	}
}
