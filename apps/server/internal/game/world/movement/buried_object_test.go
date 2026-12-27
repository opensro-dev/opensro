/*
===========================================================================

buried_object_test.go - tests for buried_object.go

===========================================================================
*/
package movement

import (
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

/*
================
flatGround

A region whose ground lies at one height everywhere.
================
*/
func flatGround(region uint16, height float32) *groundSurface {
	const vertices = 97
	heights := make([]float32, vertices*vertices)
	for i := range heights {
		heights[i] = height
	}
	return &groundSurface{
		seedRegionID:    region,
		regionSize:      simulation.NativeRegionSize,
		heightsByOffset: map[int64]*heightGrid{offsetKey(0, 0): {axisVertices: vertices, vertexStep: 20, heights: heights}},
	}
}

/*
================
TestGroundUnderReachesOverTheRegionBorder

A surface knows its own region only. The neighbour's ground comes from the
neighbour, and a region nobody published stays unknown.
================
*/
func TestGroundUnderReachesOverTheRegionBorder(t *testing.T) {
	const here, east, north = 0x5050, 0x5051, 0x5150
	v := NewWaterValidator(t.TempDir())
	v.surfaceByRegion[here] = flatGround(here, 5)
	v.surfaceByRegion[east] = flatGround(east, 7)
	v.surfaceByRegion[north] = nil
	const size = simulation.NativeRegionSize
	x, z := 0x50*size+100.0, 0x50*size+100.0
	cases := []struct {
		name string
		x, z float64
		want float64
		ok   bool
	}{
		{"own region", x, z, 5, true},
		{"east neighbour", x + size, z, 7, true},
		{"unknown neighbour", x, z + size, 0, false},
		{"off the map", -100, z, 0, false},
	}
	for _, c := range cases {
		if got, ok := v.groundUnder(v.surfaceByRegion[here], c.x, c.z); got != c.want || ok != c.ok {
			t.Errorf("%s: %v %v, want %v %v", c.name, got, ok, c.want, c.ok)
		}
	}
}

/*
================
TestBuriedObjectAcrossABorderWallsNoWalker

Region 0x5FC9 carries a tree whose outline lies 131 to 136 under the ground
and reaches into the next region. The walk crosses it on the surface.
================
*/
func TestBuriedObjectAcrossABorderWallsNoWalker(t *testing.T) {
	const region = 0x5FC9
	v := realAuthorityValidator(t)
	from := simulation.Spawn{RegionID: region, X: 1725.13, Z: 1900.09}
	groundY, ok := v.TerrainHeightAt(region, from.X, from.Z)
	if !ok {
		t.Skip("this game data has no region 0x5FC9")
	}
	from.Y = groundY
	to := simulation.Spawn{RegionID: region, X: 1665.08, Y: from.Y, Z: 1892.95}
	report, _ := v.clipMovementPathFromWithWalk(from, simulation.TerrainOwner(), to)
	if report.Outcome != ClipArrived {
		t.Fatalf("the walk ended %v at (%.2f, %.2f)", report.Outcome, report.Rest.X, report.Rest.Z)
	}
}
