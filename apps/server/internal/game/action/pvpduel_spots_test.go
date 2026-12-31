/*
===========================================================================

pvpduel_spots_test.go - every duel spot is open field, away from nests

The table in pvpduel_spots.go was chosen once from the game data; this
holds each row to the rules its banner states, against the projected
tree (skips without it): a battlefield region, walkable terrain within
pvpDuelSpotHeightSlack of the row's y, both sides' marks reachable in a
straight walk, outside every closed object, with no object deck over
the terrain (owner, 2026-12-12: a fighter landed under a platform at
spot 0x6781), and pvpDuelSpotNestClear from every open-world monster
nest.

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
	// pvpDuelSpotNestClear is the least distance to any nest: 70 m.
	pvpDuelSpotNestClear = 700
	// pvpDuelSpotHeightSlack is how far the row's y may sit from the
	// terrain at a spawn: 10 cm. Allow 40 cm between marks.
	pvpDuelSpotHeightSlack = 1
	pvpDuelLaneSlack       = 4
	pvpDuelLaneSample      = 10
	// pvpDuelSpotRoofReach is how high over the terrain an object deck
	// still counts as a roof over the spot: 60 m.
	pvpDuelSpotRoofReach = 600
	// pvpDuelSpotFlushDeck is how far over the terrain a deck may lie
	// and still be the ground itself (a paving, a low step): 2 m.
	pvpDuelSpotFlushDeck = 20
	// pvpDuelSpotRoom is the least distance from the spot and from every
	// mark to a wall or blocked ground: 5 m, sampled every half metre.
	pvpDuelSpotRoom       = 50
	pvpDuelSpotRoomSample = 5
	// pvpDuelOpenWorld is the open world's nest code (empty or default).
	pvpDuelOpenWorld = "INS_DEFAULT"
)

// pvpDuelMarkPairs is every (side 0 mark, side 1 mark) of a 2v2; the
// 1v1 marks are the first pair.
var pvpDuelMarkPairs = [][2]int{{0, 0}, {0, 1}, {1, 0}, {1, 1}}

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
	assertDuelSpotMarksMeet(t, v, i)
	for dx := -pvpDuelSideOffset; dx <= pvpDuelSideOffset; dx += pvpDuelLaneSample {
		sample := spot
		sample.X += float64(dx)
		sample = simulation.NormalizeSpawnFrame(sample)
		ground, ok := v.WalkableTerrainHeightAt(sample.RegionID, sample.X, sample.Z)
		if !ok || math.Abs(ground-spot.Y) > pvpDuelLaneSlack {
			t.Errorf("spot %d: uneven or blocked lane at offset %d, ground %.1f, centre %.1f", i, dx, ground, spot.Y)
		}
	}
}

/*
================
assertDuelSpotMarksMeet

Every mark stands on walkable ground outside every closed object and
walks straight to every opposing mark. The 2026-12-11 bot run at
0x6B6D put one side's mark inside a closed object: the other side's
fighter was held at its wall, 89 units short, for six replayed rounds.
================
*/
func assertDuelSpotMarksMeet(t *testing.T, v *movement.WaterValidator, i int) {
	t.Helper()
	for _, mark := range append(pvpDuelSpotMarks(i), spot(i)) {
		if _, inside := v.InsideClosedObject(mark); inside {
			t.Errorf("spot %d: the mark at %+v stands inside a closed object", i, mark)
		}
		if roofed(v, mark) {
			t.Errorf("spot %d: an object deck lies over the terrain at %+v", i, mark)
		}
		ground, walkable := v.WalkableTerrainHeightAt(mark.RegionID, mark.X, mark.Z)
		if math.Abs(mark.Y-ground) > pvpDuelSpotHeightSlack {
			t.Errorf("spot %d: spawn height %.1f misses ground %.1f", i, mark.Y, ground)
		}
		if !walkable {
			t.Errorf("spot %d: the mark at %+v is not walkable", i, mark)
		}
		if at, blocked := blockedNear(v, mark); blocked {
			t.Errorf("spot %d: blocked ground at %+v, too near the mark at %+v", i, at, mark)
		}
	}
	for _, pair := range pvpDuelMarkPairs {
		from, to := pvpDuelMark(i, 0, pair[0]), pvpDuelMark(i, 1, pair[1])
		if report := v.ValidateMovementPath(from, to); report.Verdict != movement.PathLegal {
			t.Errorf("spot %d: the walk from side 0 mark %d to side 1 mark %d is %s", i, pair[0], pair[1], report.Verdict)
		}
	}
}

/*
================
blockedNear

The first wall or blocked ground within pvpDuelSpotRoom of at. Until
2026-12-25 four spots had a mark 1 to 3 m from one, and fighters
reported starting inside the wall.
================
*/
func blockedNear(v *movement.WaterValidator, at simulation.Spawn) (simulation.Spawn, bool) {
	for dx := -pvpDuelSpotRoom; dx <= pvpDuelSpotRoom; dx += pvpDuelSpotRoomSample {
		for dz := -pvpDuelSpotRoom; dz <= pvpDuelSpotRoom; dz += pvpDuelSpotRoomSample {
			p := at
			p.X += float64(dx)
			p.Z += float64(dz)
			if math.Hypot(float64(dx), float64(dz)) > pvpDuelSpotRoom {
				continue
			}
			p = simulation.NormalizeSpawnFrame(p)
			_, inside := v.InsideClosedObject(p)
			if _, walkable := v.WalkableTerrainHeightAt(p.RegionID, p.X, p.Z); inside || !walkable {
				return p, true
			}
		}
	}
	return at, false
}

/*
================
spot

Spot i at its terrain height, as the marks are.
================
*/
func spot(i int) simulation.Spawn {
	return simulation.NormalizeSpawnFrame(pvpDuelSpots[i])
}

/*
================
roofed

Whether an object deck (a platform, a bridge, a roof) lies over the
terrain at p, higher than a flush deck: a fighter sent to the terrain
height would stand under it. The marks carry the spot's terrain height,
so the search starts from the terrain under p.
================
*/
func roofed(v *movement.WaterValidator, p simulation.Spawn) bool {
	ground, walkable := v.WalkableTerrainHeightAt(p.RegionID, p.X, p.Z)
	if !walkable {
		ground = p.Y
	}
	top := p
	top.Y = ground + pvpDuelSpotRoofReach
	return v.ObjectDeckUnder(top, pvpDuelSpotRoofReach-pvpDuelSpotFlushDeck)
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

/*
================
pvpDuelSpotMarks

Every mark of a spot: both sides, both 2v2 places.
================
*/
func pvpDuelSpotMarks(i int) []simulation.Spawn {
	var marks []simulation.Spawn
	for side := 0; side < pvpDuelSides; side++ {
		marks = append(marks, pvpDuelMark(i, side, 0), pvpDuelMark(i, side, 1))
	}
	return marks
}
