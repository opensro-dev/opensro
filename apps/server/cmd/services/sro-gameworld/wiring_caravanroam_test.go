/*
===========================================================================

wiring_caravanroam_test.go - a roaming escort stays off the canyon wall

#6443: an AI caravan's escort stood partway up the canyon wall south of
Donwhang, where a player on the floor could not attack it.

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// The report point (BR-261213-2132-5D94) on the canyon floor; the
	// wall's foot is 80 to 90 units west, walkable up to 20 units high in
	// a few pockets.
	roamReportRegion uint16  = 0x6497
	roamReportX      float32 = 1178.4
	// The floor rows the leader walks, across both slope pockets.
	roamRowFirst float32 = 1101
	roamRowLast  float32 = 1241
	roamRowStep  float32 = 10
	// The escort roam ring (convoy.go): 150 to 240 units from the leader.
	roamRingInner = 150
	roamRingOuter = 240
	roamRingStep  = 15
	// One tick's walk for an escort, the planner's step argument.
	roamStepUnits float32 = 8
)

/*
================
TestRoamLegsByTheCanyonWallStayOnTheFloor

Every roam slot west of the leader, across the escort ring and the floor
rows past both slope pockets, on the shipped terrain: no leg the planner
walks ends more than caravanRoamClimbMax up the wall.
================
*/
func TestRoamLegsByTheCanyonWallStayOnTheFloor(t *testing.T) {
	game := &gameplayPlane{water: movement.NewAuthorityValidator(gamedatatest.Paths(t).WorldAuthorityDir)}
	walked := 0
	for z := roamRowFirst; z <= roamRowLast; z += roamRowStep {
		leader := caravanai.Waypoint{RegionID: roamReportRegion, X: roamReportX, Z: z}
		floor, ok := game.water.WalkableSpawnHeightAt(leader.RegionID, float64(leader.X), 0, float64(leader.Z))
		if !ok {
			t.Fatalf("no floor under the leader at z %.0f", z)
		}
		for radius := roamRingInner; radius <= roamRingOuter; radius += roamRingStep {
			walked += checkRoamLeg(t, game, leader, radius, floor)
		}
	}
	if walked == 0 {
		t.Fatal("no roam leg moved at all: the check proves nothing")
	}
}

/*
================
checkRoamLeg

Plans one roam toward the slot radius units west of leader and fails when
the leg's end stands more than caravanRoamClimbMax above floor. Returns 1
when the leg moves.
================
*/
func checkRoamLeg(t *testing.T, game *gameplayPlane, leader caravanai.Waypoint, radius int, floor float64) int {
	t.Helper()
	slot := leader
	slot.X -= float32(radius)
	slot.Roam = true
	end, _ := game.planRoamChord("probe", leader, slot, roamStepUnits)
	if chord := game.caravanChords["probe"]; chord != nil {
		rest := chord.path.Rest()
		end = caravanai.Waypoint{RegionID: rest.RegionID, X: float32(rest.X), Y: float32(rest.Y), Z: float32(rest.Z)}
	}
	delete(game.caravanChords, "probe")
	if caravanai.WaypointDistance(end, leader) < 1 {
		return 0
	}
	height, ok := game.water.WalkableSpawnHeightAt(end.RegionID, float64(end.X), float64(end.Y), float64(end.Z))
	if ok && height > floor+caravanRoamClimbMax {
		t.Errorf("slot %d units west at z %.0f: the leg ends %.1f up the wall", radius, leader.Z, height-floor)
	}
	return 1
}
