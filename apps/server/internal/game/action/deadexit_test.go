/*
===========================================================================

deadexit_test.go - tests for the dead player's exit place (rebirth.go)

#4490 U20-10: the original saves the town's return position as the place
of a character that leaves the world dead, so the next entry stands in
town with its rebirth still to choose. A living player's place, and a
dead place inside a non-type-0 world, are never rewritten.

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestDeadExitSavesAppointedTownPlace
================
*/
func TestDeadExitSavesAppointedTownPlace(t *testing.T) {
	character := rebirthTestCharacter(20, 0)
	appointed := simulation.EuropeStartProfile()
	character.World.RebirthPoint = worldSpawnFromMission(appointed)
	corpse := missionSpawnFromWorld(character.World.Spawn, simulation.Spawn{})
	character.World.LastDeathPoint = &domain.WorldPoint{WorldSpawn: *character.World.Spawn}
	rt, _ := newTestRuntime(character, testItems())

	rt.SettleDeadExitPlace(testDivision, character, 1)

	if enterworld.CharacterAlive(character) {
		t.Fatal("the exit settlement revived the character")
	}
	if got := missionSpawnFromWorld(character.World.Spawn, simulation.Spawn{}); got != appointed {
		t.Fatalf("saved place after a dead exit = %+v, want the appointed town %+v (corpse was %+v)", got, appointed, corpse)
	}
	if character.World.LastDeathPoint == nil ||
		missionSpawnFromWorld(&character.World.LastDeathPoint.WorldSpawn, simulation.Spawn{}) != corpse {
		t.Fatalf("the exit settlement moved the recorded death point: %+v", character.World.LastDeathPoint)
	}
}

/*
================
TestDeadExitLeavesLivingPlace
================
*/
func TestDeadExitLeavesLivingPlace(t *testing.T) {
	character := rebirthTestCharacter(20, 100)
	appointed := simulation.EuropeStartProfile()
	character.World.RebirthPoint = worldSpawnFromMission(appointed)
	before := missionSpawnFromWorld(character.World.Spawn, simulation.Spawn{})
	rt, _ := newTestRuntime(character, testItems())

	rt.SettleDeadExitPlace(testDivision, character, 1)

	if got := missionSpawnFromWorld(character.World.Spawn, simulation.Spawn{}); got != before {
		t.Fatalf("a living exit moved the saved place: %+v -> %+v", before, got)
	}
}

/*
================
TestDeadExitLeavesInstanceWorldPlace
================
*/
func TestDeadExitLeavesInstanceWorldPlace(t *testing.T) {
	character := rebirthTestCharacter(20, 0)
	appointed := simulation.EuropeStartProfile()
	character.World.RebirthPoint = worldSpawnFromMission(appointed)
	standInArena(t, character)
	before := missionSpawnFromWorld(character.World.Spawn, simulation.Spawn{})
	rt, _ := newTestRuntime(character, testItems())

	rt.SettleDeadExitPlace(testDivision, character, 1)

	if got := missionSpawnFromWorld(character.World.Spawn, simulation.Spawn{}); got != before {
		t.Fatalf("a dead exit inside an instance world moved the saved place: %+v -> %+v", before, got)
	}
}
