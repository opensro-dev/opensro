/*
===========================================================================

hwan_trial_floor_test.go - the Military Test's commander on the real deck

===========================================================================
*/
package movement

import (
	"math/rand"
	"testing"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	hwanTrialRegion = 0x57b6
	hwanTrialCode   = "MOB_QT_EU_SOLDIER_02_1"
	hwanTrialSpawns = 600
	hwanTrialDeckY  = 85
)

/*
================
hwanTrialLowSpawns

How many of hwanTrialSpawns commanders land below the deck, over the
shipped geometry (skipped without the cap-110 arena in the built data).
================
*/
func hwanTrialLowSpawns(t *testing.T, keepFloor bool) int {
	t.Helper()
	v := realAuthorityValidator(t)
	centre := simulation.Spawn{RegionID: hwanTrialRegion, X: 1102, Y: 91, Z: 704}
	if _, ok := v.WalkableSpawnHeightAt(centre.RegionID, centre.X, centre.Y, centre.Z); !ok {
		t.Skip("the built data has no Military Test arena (SRO_CAP110_QUESTS)")
	}
	s := simulation.NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: hwanTrialCode, TidWord: 0xc6, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
	}, nil))
	s.SetRandomSource(rand.New(rand.NewSource(1)).Float64)
	s.SetSpawnGroundResolver(v.WalkableSpawnHeightAt)
	s.SetSpawnCollisionTest(v.SpawnMoveTest)
	s.StartDivision("arena")
	lease, _ := s.PopulationLease("arena", instance.Pack(1, 1))
	for range hwanTrialSpawns {
		if !s.SpawnQuestMonster(simulation.QuestMonsterSpawn{Division: "arena", Population: lease, Codename: hwanTrialCode,
			Position: centre, FixedPosition: true, NowMs: 1000, RadiusMin: 90, RadiusSpan: 10, KeepFloor: keepFloor}) {
			t.Fatal("the commander did not spawn")
		}
	}
	low := 0
	for _, actor := range s.MaterializedInstances("arena") {
		if actor.Spawn.Y < hwanTrialDeckY {
			low++
		}
	}
	return low
}

/*
================
TestHwanTrialCommanderSpawnsOnTheDeck

About one commander in fifty used to land on the ground below the deck,
where the player cannot reach it.
================
*/
func TestHwanTrialCommanderSpawnsOnTheDeck(t *testing.T) {
	if hwanTrialLowSpawns(t, false) == 0 {
		t.Fatal("the plain ring no longer leaves the deck, so this test proves nothing")
	}
	if low := hwanTrialLowSpawns(t, true); low != 0 {
		t.Fatalf("%d of %d commanders landed below the deck", low, hwanTrialSpawns)
	}
}
