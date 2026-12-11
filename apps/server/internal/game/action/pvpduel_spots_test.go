/*
===========================================================================

pvpduel_spots_test.go - every duel spot is open field, away from nests

The table in pvpduel_spots.go was chosen once from the game data; this
holds each row to the rules its banner states, against the projected
tree (skips without it): a battlefield region, walkable terrain within
pvpDuelSpotHeightSlack of the row's y, both sides' marks reachable in a
straight walk, outside every closed object, and pvpDuelSpotNestClear
from every open-world monster nest.

===========================================================================
*/
package action

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// The spot rules, in world units (10 per metre).
const (
	// pvpDuelSpotNestClear is the least distance to any nest: 60 m.
	pvpDuelSpotNestClear = 600
	// pvpDuelSpotHeightSlack is how far the row's y may sit from the
	// terrain: 1 m.
	pvpDuelSpotHeightSlack = 10
	// pvpDuelOpenWorld is the open world's nest code (empty or default).
	pvpDuelOpenWorld = "INS_DEFAULT"
)

/*
================
TestPvpDuelSpotsAreOpenField
================
*/
func TestPvpDuelSpotsAreOpenField(t *testing.T) {
	validator := movement.NewAuthorityValidator(gamedatatest.WorldAuthorityDir(t))
	var nests []simulation.Spawn
	for _, nest := range monster.LoadTemplate(gamedatatest.TextdataDir(t)).Nests {
		if nest.WorldCode == "" || nest.WorldCode == pvpDuelOpenWorld {
			nests = append(nests, simulation.Spawn{RegionID: nest.RegionID, X: nest.X, Z: nest.Z})
		}
	}
	if len(nests) == 0 {
		t.Fatal("the tree holds no open-world nests")
	}
	for i, spot := range pvpDuelSpots {
		assertDuelSpotGround(t, validator, i, spot)
		assertDuelSpotClear(t, nests, i, spot)
	}
}

/*
================
assertDuelSpotGround
================
*/
func assertDuelSpotGround(t *testing.T, v *movement.WaterValidator, i int, spot simulation.Spawn) {
	t.Helper()
	if allowed, known := world.RegionPlayerCombat(spot.RegionID); !known || !allowed {
		t.Fatalf("spot %d region 0x%04X is not a battlefield", i, spot.RegionID)
	}
	y, walkable := v.WalkableTerrainHeightAt(spot.RegionID, spot.X, spot.Z)
	if !walkable || math.Abs(y-spot.Y) > pvpDuelSpotHeightSlack {
		t.Fatalf("spot %d: walkable %v at y %.1f, the row says %.1f", i, walkable, y, spot.Y)
	}
	if _, inside := v.InsideClosedObject(spot); inside {
		t.Fatalf("spot %d stands inside a closed object", i)
	}
	for side := 0; side < pvpDuelSides; side++ {
		if report := v.ValidateMovementPath(spot, pvpDuelMark(i, side, 0)); report.Verdict != movement.PathLegal {
			t.Fatalf("spot %d side %d: the walk to the mark is %s", i, side, report.Verdict)
		}
	}
}

/*
================
assertDuelSpotClear
================
*/
func assertDuelSpotClear(t *testing.T, nests []simulation.Spawn, i int, spot simulation.Spawn) {
	t.Helper()
	for _, nest := range nests {
		if d := simulation.WorldDistance2D(spot, nest); d < pvpDuelSpotNestClear {
			t.Fatalf("spot %d stands %.0f units from a nest in region 0x%04X", i, d, nest.RegionID)
		}
	}
}
