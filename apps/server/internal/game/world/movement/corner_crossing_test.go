/*
===========================================================================

corner_crossing_test.go - a walk exactly over a mesh corner meets the edges there

The reference is the same walk a hundredth of a unit to either side of the
corner, where every crossed edge has a span and the ordinary contact test
answers.

===========================================================================
*/
package movement

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

const (
	cornerWalkHalf = 10.0 // the walk goes this far before and past the corner
	cornerAside    = 0.01 // the reference walks' distance from the corner
	edgeFlagKinds  = 4    // open, closed from the one side, the other, both
)

/*
================
cornerWalk

How one walk over a mesh ends: "arrives", "held" or "leaves", and where.
Held from outside, the walker is put off the deck: that leaves it too.
================
*/
func cornerWalk(mesh *objectNavMesh, gate simulation.GateRule, cell int, x0, z0, x1, z1 float64) (string, float64, objectContactPoint) {
	stand := &objectDeckStand{mesh: mesh, cellIndex: cell}
	path := traceObjectCells(stand, x0, z0, x1, z1)
	var rest objectContactPoint
	t, held := objectMeshChordContactDetail(mesh, path.x0, path.z0, 0, path.x1, path.z1, 0, math.Inf(1), nil, &rest, gate, "",
		objectContactOptions{exits: true, path: path, ownedMesh: true, walk: &navWalk{paths: []*objectOwnedPath{path}}})
	if held && rest.outside {
		return "leaves", t, rest
	}
	if held {
		return "held", t, rest
	}
	if len(path.spans) == 0 {
		return "leaves", 0, rest
	}
	if end := path.spans[len(path.spans)-1].to; end < 1-cornerTieFraction {
		return "leaves", end, rest
	}
	return "arrives", 1, rest
}

/*
================
assertCornerWalks

From every cell straight over the corner at (0, 0).
================
*/
func assertCornerWalks(t *testing.T, mesh *objectNavMesh, flags int, cells [][2]float64) {
	t.Helper()
	for cell, side := range cells {
		x, z := side[0]*cornerWalkHalf, side[1]*cornerWalkHalf
		got, at, _ := cornerWalk(mesh, simulation.GateRule{}, cell, x, z, -x, -z)
		dx, dz := side[1]*cornerAside, side[0]*cornerAside
		left, _, _ := cornerWalk(mesh, simulation.GateRule{}, cell, x+dx, z+dz, -x+dx, -z+dz)
		right, _, _ := cornerWalk(mesh, simulation.GateRule{}, cell, x-dx, z-dz, -x-dx, -z-dz)
		if got != left && got != right {
			t.Fatalf("flags %04x from cell %d: %s over the corner, %s and %s beside it", flags, cell, got, left, right)
		}
		if (left == "arrives" || right == "arrives") && got != "arrives" {
			t.Fatalf("flags %04x from cell %d: %s over the corner, though one way round is open", flags, cell, got)
		}
		if got == "held" && math.Abs(at-0.5) > 1e-6 {
			t.Fatalf("flags %04x from cell %d: held at %v, not at the corner", flags, cell, at)
		}
	}
}

/*
================
TestCornerCrossingMeetsInternalEdges

Four cells around a corner, every combination of flags on their four edges.
================
*/
func TestCornerCrossingMeetsInternalEdges(t *testing.T) {
	vertices := [][3]float32{{-20, 0, -20}, {20, 0, -20}, {20, 0, 20}, {-20, 0, 20}, {0, 0, 0}}
	cells := [][3]uint16{{0, 1, 4}, {1, 2, 4}, {2, 3, 4}, {3, 0, 4}}
	outline := []testNavEdge{{0, 1, 0, 0xffff, 0x3}, {1, 2, 1, 0xffff, 0x3}, {2, 3, 2, 0xffff, 0x3}, {3, 0, 3, 0xffff, 0x3}}
	for flags := 0; flags < edgeFlagKinds*edgeFlagKinds*edgeFlagKinds*edgeFlagKinds; flags++ {
		kind := func(edge int) byte { return byte(flags >> (2 * edge) & 3) }
		internal := []testNavEdge{{1, 4, 0, 1, kind(0)}, {2, 4, 1, 2, kind(1)}, {3, 4, 2, 3, kind(2)}, {0, 4, 3, 0, kind(3)}}
		mesh, err := decodeObjectNavPayload(encodeObjectNavPayload(vertices, cells, outline, internal), 0)
		if err != nil {
			t.Fatal(err)
		}
		assertCornerWalks(t, mesh, flags, [][2]float64{{0, -1}, {1, 0}, {0, 1}, {-1, 0}})
	}
}

/*
================
TestCornerCrossingMeetsOutlineEdges

The east cell is missing, so the corner lies on the outline: two rails or
exits there, and two edges on the way to them.
================
*/
func TestCornerCrossingMeetsOutlineEdges(t *testing.T) {
	vertices := [][3]float32{{-20, 0, -20}, {20, 0, -20}, {20, 0, 20}, {-20, 0, 20}, {0, 0, 0}}
	cells := [][3]uint16{{0, 1, 4}, {2, 3, 4}, {3, 0, 4}}
	for flags := 0; flags < edgeFlagKinds*edgeFlagKinds*edgeFlagKinds*edgeFlagKinds; flags++ {
		kind := func(edge int) byte { return byte(flags >> (2 * edge) & 3) }
		outline := []testNavEdge{{0, 1, 0, 0xffff, 0x3}, {2, 3, 1, 0xffff, 0x3}, {3, 0, 2, 0xffff, 0x3},
			{1, 4, 0, 0xffff, kind(0)}, {2, 4, 1, 0xffff, kind(1)}}
		internal := []testNavEdge{{3, 4, 1, 2, kind(2)}, {0, 4, 2, 0, kind(3)}}
		mesh, err := decodeObjectNavPayload(encodeObjectNavPayload(vertices, cells, outline, internal), 0)
		if err != nil {
			t.Fatal(err)
		}
		stand := [2]float64{-cornerWalkHalf, 0}
		got, _, _ := cornerWalk(mesh, simulation.GateRule{}, 2, stand[0], 0, cornerWalkHalf, 0)
		north, _, _ := cornerWalk(mesh, simulation.GateRule{}, 2, stand[0], cornerAside, cornerWalkHalf, cornerAside)
		south, _, _ := cornerWalk(mesh, simulation.GateRule{}, 2, stand[0], -cornerAside, cornerWalkHalf, -cornerAside)
		if got != north && got != south {
			t.Fatalf("flags %04x: %s over the corner, %s and %s beside it", flags, got, north, south)
		}
	}
}

/*
================
assertGateAtCorner

One walk from the west cell with every set of the mesh's cells in a gate
zone, shut for those who enter, who leave, or both.
================
*/
func assertGateAtCorner(t *testing.T, mesh *objectNavMesh, west int) {
	t.Helper()
	mesh.eventZones, mesh.genericEvents, mesh.namedEventZones = []string{"GATE"}, []bool{false}, true
	for zone := 0; zone < 1<<mesh.cellCount(); zone++ {
		mesh.cellEvents, mesh.cellEventBytes = make([]int8, mesh.cellCount()), make([]byte, mesh.cellCount())
		for cell := range mesh.cellEvents {
			mesh.cellEvents[cell] = noCellEvent
			if zone>>cell&1 == 1 {
				mesh.cellEvents[cell], mesh.cellEventBytes[cell] = 0, cellEventEntering|cellEventLeaving
			}
		}
		for shut := 0; shut < edgeFlagKinds; shut++ {
			gate := simulation.GateRule{Blocks: func(_ simulation.GateMover, _ string, entering bool) (bool, bool) {
				return entering && shut&1 != 0 || !entering && shut&2 != 0, true
			}}
			got, _, _ := cornerWalk(mesh, gate, west, -cornerWalkHalf, 0, cornerWalkHalf, 0)
			north, _, _ := cornerWalk(mesh, gate, west, -cornerWalkHalf, cornerAside, cornerWalkHalf, cornerAside)
			south, _, _ := cornerWalk(mesh, gate, west, -cornerWalkHalf, -cornerAside, cornerWalkHalf, -cornerAside)
			if got != north && got != south {
				t.Fatalf("zone cells %04b, shut %02b: %s over the corner, %s and %s beside it", zone, shut, got, north, south)
			}
		}
	}
}

/*
================
TestCornerCrossingAsksTheGate

Open edges all round the corner, to the cell past it and off the mesh: the
gate's answer stops the walk over the corner too.
================
*/
func TestCornerCrossingAsksTheGate(t *testing.T) {
	vertices := [][3]float32{{-20, 0, -20}, {20, 0, -20}, {20, 0, 20}, {-20, 0, 20}, {0, 0, 0}}
	closed, err := decodeObjectNavPayload(encodeObjectNavPayload(vertices, [][3]uint16{{0, 1, 4}, {1, 2, 4}, {2, 3, 4}, {3, 0, 4}},
		[]testNavEdge{{0, 1, 0, 0xffff, 0x3}, {1, 2, 1, 0xffff, 0x3}, {2, 3, 2, 0xffff, 0x3}, {3, 0, 3, 0xffff, 0x3}},
		[]testNavEdge{{1, 4, 0, 1, 0}, {2, 4, 1, 2, 0}, {3, 4, 2, 3, 0}, {0, 4, 3, 0, 0}}), 0)
	if err != nil {
		t.Fatal(err)
	}
	assertGateAtCorner(t, closed, 3)
	leaving, err := decodeObjectNavPayload(encodeObjectNavPayload(vertices, [][3]uint16{{0, 1, 4}, {2, 3, 4}, {3, 0, 4}},
		[]testNavEdge{{0, 1, 0, 0xffff, 0x3}, {2, 3, 1, 0xffff, 0x3}, {3, 0, 2, 0xffff, 0x3}, {1, 4, 0, 0xffff, 0}, {2, 4, 1, 0xffff, 0}},
		[]testNavEdge{{3, 4, 1, 2, 0}, {0, 4, 2, 0, 0}}), 0)
	if err != nil {
		t.Fatal(err)
	}
	assertGateAtCorner(t, leaving, 2)
}
