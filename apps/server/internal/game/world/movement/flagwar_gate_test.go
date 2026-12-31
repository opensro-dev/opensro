/*
===========================================================================
flagwar_gate_test.go - exercise both named CTF doors on the shipped mesh
===========================================================================
*/
package movement

import (
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestFlagWarRoomDoors

Each room has two event triangles across the entrance to the passage.
Trace a leg through them before and after the matching key is taken.
================
*/
func TestFlagWarRoomDoors(t *testing.T) {
	v, _, _ := dungeonValidators(t)
	for _, door := range []struct {
		x    float64
		zone string
	}{
		{619.65, "STRUCTURE_POS_EVENT_GATE_BLUE"},
		{1299.65, "STRUCTURE_POS_EVENT_GATE_RED"},
	} {
		from := simulation.Spawn{RegionID: 0x8009, X: door.x, Z: -85}
		to := from
		to.Z = -125
		locked := true
		gate := testGateRule(func(zone string, entering bool) (bool, bool) {
			if zone != door.zone {
				t.Fatalf("walk at %f encountered %s, want %s", door.x, zone, door.zone)
			}
			return locked && entering, true
		})
		stop := v.walkDungeon(from, simulation.NavOwner{}, to, gate)
		if stop.Outcome != ClipBlocked || stop.Rest.Z < -100.5 {
			t.Fatalf("walk crossed closed %s: %v at %v", door.zone, stop.Outcome, stop.Rest)
		}
		locked = false
		pass := v.walkDungeon(from, simulation.NavOwner{}, to, gate)
		if pass.Outcome != ClipArrived || pass.Rest.Z > -105.3 {
			t.Fatalf("walk stopped at open %s: %v at %v", door.zone, pass.Outcome, pass.Rest)
		}
	}
}

/*
================
TestFlagWarCampPassages

The full map has open routes from both revival rooms to the home
poles before a master key drops. The compact map has neither camp.
================
*/
func TestFlagWarCampPassages(t *testing.T) {
	v, _, _ := dungeonValidators(t)
	surface := v.dungeonSpawnSurfaces[0x8009]
	if surface == nil {
		t.Fatal("no CTF floor")
	}
	if len(surface.blocks) == 5 {
		return
	}
	locked := testGateRule(func(zone string, entering bool) (bool, bool) { return entering, true })
	for _, route := range [][][2]float64{
		{{2104, -8}, {1760, 0}, {1760, 200}, {1578, 202}, {1300, 200}},
		{{-183, 5}, {160, 0}, {160, 200}, {339, 198}, {620, 200}},
	} {
		from := simulation.Spawn{RegionID: 0x8009, X: route[0][0], Z: route[0][1]}
		for _, point := range route[1:] {
			to := simulation.Spawn{RegionID: 0x8009, X: point[0], Z: point[1]}
			leg, _ := v.clipMovementPathFromWithGate(from, simulation.NavOwner{}, to, locked)
			if leg.Outcome != ClipArrived {
				t.Fatalf("camp passage %v to %v stopped at %v", from, to, leg.Rest)
			}
			from = leg.Rest
		}
	}
}
