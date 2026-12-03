/*
===========================================================================

dungeon_gate_test.go - a shut gate's doorway cells stop the dungeon walk

The Forgotten World's Flame Mountain (dungeon 0x8012) names its big
gates' doorway cells in the room mesh itself
("pos_structure_god_big_gate_flame_1_r90", finding
forgotten-world-named-gate-doorways-v1188.md claim 2): two cells carrying
both direction bits (0xc0), reached over ordinary passable internal edges.
These tests walk a synthetic block of the same shape: a closed gate stops
the walk at the doorway from either side with bit 28, an open gate and a
zone the rule does not decide pass, and no rule keeps the old walk.

===========================================================================
*/
package movement

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// testFlameGateName is a doorway cell's event name as the Flame room
	// meshes write it; testFlameGateZone is the codename it registers.
	testFlameGateName = "pos_structure_god_big_gate_flame_1_r90"
	testFlameGateZone = "POS_STRUCTURE_GOD_BIG_GATE_FLAME_1"
	// testFlameDoorwayBits is the shipped doorway cells' extra byte: both
	// the entering (0x40) and the leaving (0x80) event.
	testFlameDoorwayBits = cellEventEntering | cellEventLeaving
)

/*
================
doorwayStripMesh

Three cells along z 30 over x 0..200: west (x up to 100), the doorway
(x 100 to 200 - z) and east (from 200 - z), joined by two passable
internal edges. The middle cell is the named doorway; the outline is
wall all round, as on the shipped Flame block (flags 3).
================
*/
func doorwayStripMesh() *objectNavMesh {
	m := &objectNavMesh{
		vertices: []float32{0, 0, 0, 100, 0, 0, 100, 0, 100, 0, 0, 100, 200, 0, 0, 200, 0, 100},
		cellA:    []uint16{0, 1, 4}, cellB: []uint16{1, 4, 5}, cellC: []uint16{2, 2, 2},
		minX: 0, maxX: 200, minZ: 0, maxZ: 100,
		internal: objectNavEdges{
			vertA: []uint16{1, 4}, vertB: []uint16{2, 2},
			srcCell: []uint16{0, 1}, dstCell: []uint16{1, 2}, flags: []byte{4, 4},
		},
		outline: objectNavEdges{
			vertA: []uint16{0, 2, 1, 4, 5}, vertB: []uint16{1, 0, 4, 5, 2},
			srcCell: []uint16{0, 0, 1, 2, 2}, dstCell: []uint16{65535, 65535, 65535, 65535, 65535},
			flags: []byte{3, 3, 3, 3, 3},
		},
		eventNames:     []string{testFlameGateName},
		cellEvents:     []int8{noCellEvent, 0, noCellEvent},
		cellEventBytes: []byte{0, testFlameDoorwayBits, 0},
	}
	resolveEventZones(m)
	m.cellNeighbors = buildObjectCellNeighbors(m)
	return m
}

/*
================
doorwayWalk

One dungeon leg across the strip, from x fromX to x toX along z 30, under
the given rule.
================
*/
func doorwayWalk(v *WaterValidator, fromX, toX float64, gate simulation.GateRule) ClipReport {
	return v.walkDungeon(donwhangCaveSpawn(fromX, 0, 30), simulation.NavOwner{}, donwhangCaveSpawn(toX, 0, 30), gate)
}

/*
================
TestDungeonWalkStopsAtAShutGate

A rule that holds the Flame gate closed stops the walk at the doorway
from either side, short of the doorway cell, with bit 28 (an edge event);
the rule is asked with the zone the cell's name carries. An open gate, a
rule that decides only another zone and no rule at all let the walk
through.
================
*/
func TestDungeonWalkStopsAtAShutGate(t *testing.T) {
	v := stepValidator(doorwayStripMesh())
	asked := ""
	closed := testGateRule(func(zone string, _ bool) (bool, bool) {
		asked = zone
		return zone == testFlameGateZone, zone == testFlameGateZone
	})

	west := doorwayWalk(v, 80, 190, closed)
	if west.Outcome != ClipBlocked || west.NativeResult != monster.NavResultBlocked || west.Rest.X > 100 {
		t.Fatalf("from the west into a closed gate: %v %#x at %+v, want blocked short of x 100", west.Outcome, west.NativeResult, west.Rest)
	}
	if asked != testFlameGateZone {
		t.Fatalf("the rule was asked for %q, want %q", asked, testFlameGateZone)
	}
	east := doorwayWalk(v, 190, 80, closed)
	// The east boundary is the diagonal x + z = 200.
	if east.Outcome != ClipBlocked || east.NativeResult != monster.NavResultBlocked || east.Rest.X+east.Rest.Z < 200 {
		t.Fatalf("from the east into a closed gate: %v %#x at %+v, want blocked on the east side of x + z = 200", east.Outcome, east.NativeResult, east.Rest)
	}

	open := testGateRule(func(zone string, _ bool) (bool, bool) { return false, zone == testFlameGateZone })
	other := testGateRule(func(zone string, _ bool) (bool, bool) { return zone == "OTHER", zone == "OTHER" })
	for name, gate := range map[string]simulation.GateRule{"open": open, "another zone": other, "no rule": {}} {
		for _, leg := range [][2]float64{{80, 190}, {190, 80}} {
			if got := doorwayWalk(v, leg[0], leg[1], gate); got.Outcome != ClipArrived {
				t.Fatalf("%s, x %.0f to %.0f: %v %#x at %+v, want arrived", name, leg[0], leg[1], got.Outcome, got.NativeResult, got.Rest)
			}
		}
	}
}

/*
================
TestDungeonWalkGateKeepsOneSidedEdges

The gate test adds to the one-sided edge test, never replaces it: with the
gate open, a side bit on the west edge still clips the walk (bit 0) out of
the west cell.
================
*/
func TestDungeonWalkGateKeepsOneSidedEdges(t *testing.T) {
	mesh := doorwayStripMesh()
	mesh.internal.flags[0] |= dungeonSideFromSource
	v := stepValidator(mesh)
	open := testGateRule(func(zone string, _ bool) (bool, bool) { return false, zone == testFlameGateZone })
	got := doorwayWalk(v, 80, 190, open)
	if got.Outcome != ClipBlocked || got.NativeResult != monster.NavResultClipped || got.Rest.X > 100 {
		t.Fatalf("a one-sided edge under an open gate: %v %#x at %+v, want clipped short of x 100", got.Outcome, got.NativeResult, got.Rest)
	}
}
