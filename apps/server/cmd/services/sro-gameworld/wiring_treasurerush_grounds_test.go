/*
===========================================================================

wiring_treasurerush_grounds_test.go - the Treasure Rush's hunting grounds
in the real world

The adapter's grounds are the shipped fields' ordinary nests, grouped by
monster; a chest's point is drawn around one of its ground's nests.

===========================================================================
*/
package main

import (
	"encoding/json"
	"math"
	"math/rand/v2"
	"slices"
	"testing"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/treasurerush"
	"opensro.online/server/internal/game/world/guidearea"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/townarea"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestTreasureWorldGroundsAreTheFieldsNests

Every field of the shipped files holds grounds, each a monster on one
of its world map guide tiles, and every nest of a ground stands in its
field and its tile (so the client's tint covers the chests).
================
*/
func TestTreasureWorldGroundsAreTheFieldsNests(t *testing.T) {
	textdata := gamedatatest.TextdataDir(t)
	fields, err := townarea.LoadFields(textdata)
	if err != nil {
		t.Fatal(err)
	}
	world := &treasureWorld{monsters: simulation.NewMonsterState(monster.LoadTemplate(textdata)), fields: fields}
	params := rawTreasureParams(t, servermission.DefaultFile)
	total := 0
	for _, region := range params.Regions {
		grounds := world.Grounds(region.Field)
		if len(grounds) == 0 || !slices.IsSortedFunc(grounds, compareGrounds) {
			t.Fatalf("%s: grounds %v (want some, sorted)", region.Name, grounds)
		}
		inField := map[uint16]bool{}
		for _, id := range fields[region.Field].Regions() {
			inField[id] = true
		}
		for _, ground := range grounds {
			tile := guidearea.Tiles(ground.Codename)[ground.Tile]
			if ground.Centre != tile.Centre() {
				t.Fatalf("%s: ground %+v is not centred on its tile's middle 0x%x", region.Name, ground, tile.Centre())
			}
			nests := world.groundNests(region.Field, ground)
			if len(nests) == 0 {
				t.Fatalf("%s: ground %+v holds no nest", region.Name, ground)
			}
			for _, nest := range nests {
				if !inField[nest.RegionID] || !tile.Holds(nest.RegionID) {
					t.Fatalf("%s: a %+v nest stands in region 0x%x, outside the field or tile %+v", region.Name, ground, nest.RegionID, tile)
				}
			}
		}
		total += len(grounds)
	}
	t.Logf("%d hunting grounds over %d regions", total, len(params.Regions))
}

/*
================
TestTreasureScatterStaysAroundTheNest
================
*/
func TestTreasureScatterStaysAroundTheNest(t *testing.T) {
	random := rand.New(rand.NewPCG(9, 10))
	for _, radius := range []float64{0, 40} {
		nest := monster.NestRow{RegionID: 0x6a9e, X: 960, Z: 960, GenerateRadius: radius}
		reach := radius
		if reach <= 0 {
			reach = treasureNestScatter
		}
		for range 200 {
			point := scatterAroundNest(nest, random.Float64)
			if point.RegionID != nest.RegionID {
				t.Fatalf("a point near the region's centre left it: %+v", point)
			}
			if distance := math.Hypot(point.X-nest.X, point.Z-nest.Z); distance > reach+1e-9 {
				t.Fatalf("a point %.1f units from the nest, reach %.1f", distance, reach)
			}
		}
	}
}

/*
================
rawTreasureParams

The file's Treasure Rush params, read without the engine (which would
need the world to validate them).
================
*/
func rawTreasureParams(t *testing.T, name string) treasurerush.Params {
	t.Helper()
	var file struct {
		Events []servermission.EventDef `json:"events"`
	}
	if err := json.Unmarshal(readMissionFile(t, name), &file); err != nil {
		t.Fatal(err)
	}
	return treasureParamsOf(t, file.Events)
}
