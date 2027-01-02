/*
===========================================================================

wiring_treasurerush_reach_test.go - every chest stands where players can walk

===========================================================================
*/
package main

import (
	"math/rand/v2"
	"testing"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/treasurerush"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/townarea"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// reachDraws is how many chests the test draws in each hunting ground.
const reachDraws = 20

/*
================
TestTreasureChestsStandOnOpenGround

Draws chests in every hunting ground of the shipped file, on the real
terrain: none may stand on a closed hilltop.
================
*/
func TestTreasureChestsStandOnOpenGround(t *testing.T) {
	textdata, authority := gamedatatest.TextdataDir(t), gamedatatest.WorldAuthorityDir(t)
	fields, err := townarea.LoadFields(textdata)
	if err != nil {
		t.Fatal(err)
	}
	water := movement.NewAuthorityValidator(authority)
	state := simulation.NewMonsterState(monster.LoadTemplate(textdata))
	state.SetSpawnGroundResolver(water.WalkableSpawnHeightAt)
	state.SetSpawnRegionAvailability(water.SpawnRegionAvailable)
	world := &treasureWorld{monsters: state, water: water, fields: fields, random: rand.New(rand.NewPCG(27, 1)).Float64}
	params := rawTreasureParams(t, servermission.DefaultFile)
	drawn, closed := 0, 0
	for _, region := range params.Regions {
		for _, ground := range world.Grounds(region.Field) {
			request := treasurerush.SearchRequest{Field: region.Field, Ground: ground, Attempts: params.Spawn.MaxAttempts}
			for range reachDraws {
				at, ok := world.Search("", request)
				if !ok {
					t.Errorf("%s: no point for a chest in ground %+v", region.Name, ground)
					break
				}
				drawn++
				if !water.OpenGround(simulation.Spawn{RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z}) {
					closed++
				}
			}
		}
	}
	if drawn == 0 || closed > 0 {
		t.Fatalf("%d of %d chests stand on closed hilltops", closed, drawn)
	}
	t.Logf("%d chests drawn", drawn)
}
