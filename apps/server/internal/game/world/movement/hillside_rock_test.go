/*
===========================================================================

hillside_rock_test.go - a rock set into a slope is a wall on every side

A player report: monsters walked into the back of a rock and could not be
attacked there. Region 0x5EA1 carries asset 449 (stone_field05.bms) at
(551.70, 985.43, 552.67): one closed nav mesh at height 990. The ground is
at 992 along its foot and climbs to 1157 behind it, so the buried-lane rule
of #3667, asked at the crossing alone, dropped the uphill walls while the
downhill ones stood: a monster came in from the hill, and the player's
attack met the rock.

===========================================================================
*/
package movement

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	hillsideRockRegion = 0x5EA1
	hillsideRockX      = 555.0
	hillsideRockZ      = 555.0
	// hillsideRockReach is outside the rock's footprint in every direction.
	hillsideRockReach = 260.0
	degreesToRadians  = math.Pi / 180
)

/*
================
squareRock

A closed 20 by 20 mesh of two cells at height 0, every outline edge
blocking (flag 3), as the shipped rocks and trees are.
================
*/
func squareRock() *objectNavMesh {
	return &objectNavMesh{
		vertices: []float32{0, 0, 0, 20, 0, 0, 20, 0, 20, 0, 0, 20},
		cellA:    []uint16{0, 0}, cellB: []uint16{1, 2}, cellC: []uint16{2, 3},
		outline: objectNavEdges{
			vertA: []uint16{0, 1, 2, 3}, vertB: []uint16{1, 2, 3, 0},
			srcCell: []uint16{0, 0, 1, 1}, dstCell: []uint16{0xffff, 0xffff, 0xffff, 0xffff},
			flags: []byte{3, 3, 3, 3},
		},
		maxX: 20, maxZ: 20,
	}
}

/*
================
TestOnlyAWhollyBuriedObjectLosesItsWalls

The chord comes in over the uphill edge (x = 20) in every case. Only the
object with no outline vertex near the ground stops being a wall.
================
*/
func TestOnlyAWhollyBuriedObjectLosesItsWalls(t *testing.T) {
	flat := func(y float64) func(x, z float64) (float64, bool) {
		return func(_, _ float64) (float64, bool) { return y, true }
	}
	cases := []struct {
		name   string
		ground func(x, z float64) (float64, bool)
		walled bool
	}{
		{"at grade", flat(1), true},
		{"on a slope, deep at one side", func(x, _ float64) (float64, bool) { return x * 10, true }, true},
		{"sunk but in view", flat(buriedOutlineDepthUnits - 1), true},
		{"wholly buried", flat(buriedOutlineDepthUnits + 1), false},
		{"buried where the ground is known", func(x, _ float64) (float64, bool) { return 200, x > 0 }, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			startY, _ := c.ground(30, 10)
			goalY, _ := c.ground(10, 10)
			opts := objectContactOptions{
				exits: true, terrainYAt: c.ground,
				terrainEntry: func(float64) bool { return true },
			}
			_, walled := objectMeshChordContactDetail(squareRock(), 30, 10, startY, 10, 10, goalY,
				math.Inf(1), nil, nil, simulation.GateRule{}, "", opts)
			if walled != c.walled {
				t.Fatalf("walled = %v, want %v", walled, c.walled)
			}
		})
	}
}

/*
================
TestHillsideRockWallsMonstersFromEverySide
================
*/
func TestHillsideRockWallsMonstersFromEverySide(t *testing.T) {
	v := realAuthorityValidator(t)
	pose := func(x, z float64) monster.Pose {
		y, ok := v.TerrainHeightAt(hillsideRockRegion, x, z)
		if !ok {
			t.Fatalf("no ground at (%v, %v)", x, z)
		}
		return monster.Pose{RegionID: hillsideRockRegion, X: x, Y: y, Z: z}
	}
	middle := pose(hillsideRockX, hillsideRockZ)
	for degrees := 0; degrees < 360; degrees += 10 {
		sin, cos := math.Sincos(float64(degrees) * degreesToRadians)
		from := pose(hillsideRockX+cos*hillsideRockReach, hillsideRockZ+sin*hillsideRockReach)
		path := v.PlanMonsterPath(from, middle)
		if path == nil {
			t.Fatalf("%d degrees: no path planned", degrees)
		}
		if rest := path.Rest(); math.Hypot(rest.X-middle.X, rest.Z-middle.Z) < 1 {
			t.Errorf("%d degrees: the monster walked into the rock from y=%.0f", degrees, from.Y)
		}
	}
	// A monster the old rule let in walks back out up the slope.
	if rest := v.PlanMonsterPath(middle, pose(hillsideRockX+hillsideRockReach, hillsideRockZ)).Rest(); rest.X < hillsideRockX+hillsideRockReach-1 {
		t.Errorf("a monster inside the rock is held at (%.0f, %.0f)", rest.X, rest.Z)
	}
}
