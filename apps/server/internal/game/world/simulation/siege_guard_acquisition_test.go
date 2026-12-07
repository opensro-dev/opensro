/*
===========================================================================

siege_guard_acquisition_test.go - a summoned fortress guard finds the enemy

A guard raised from a guard scroll is a summon with its owner guild. Its
level row resolves the guard's v1.188 default tactics through its original
reference (the _001 row): the siege-object query, sight and aggression, so
the guard takes the nearest player its guild's rule calls hostile.

===========================================================================
*/

package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// A level-5 Chinese bow guard; every level row names the _001 row as
	// its original reference (characterdata).
	siegeGuardTestCode     = "COS_GUARD_CH_BOW_01_005"
	siegeGuardTestOriginal = "COS_GUARD_CH_BOW_01_001"
	// TID 1/2/4/4 with the character bit, the guards' type word.
	siegeGuardTestTidWord = 0x2246
	siegeGuardTestGuild   = 7
	siegeGuardTestFoe     = 2
)

/*
================
TestSummonedSiegeGuardAcquiresAHostilePlayer
================
*/
func TestSummonedSiegeGuardAcquiresAHostilePlayer(t *testing.T) {
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: siegeGuardTestCode, OriginalCodename: siegeGuardTestOriginal,
			TidWord: siegeGuardTestTidWord, MaxHP: 1000, WalkSpeed: 8, RunSpeed: 20},
	}, nil))
	state.SetRandomSource(func() float64 { return 0 })
	state.StartDivision("siege")
	lease, exists := state.PopulationLease("siege", instance.Pack(1, 1))
	if !exists {
		t.Fatal("ordinary population absent")
	}
	at := Spawn{RegionID: monsterTestRegion, X: 1000, Y: 0, Z: 1000}
	if !state.SpawnQuestMonster(QuestMonsterSpawn{Division: "siege", Population: lease, Codename: siegeGuardTestCode,
		Position: at, FixedPosition: true, NowMs: 1000, SiegeGuildID: siegeGuardTestGuild}) {
		t.Fatal("the guard did not spawn")
	}
	actors := state.MaterializedInstances("siege")
	if len(actors) != 1 {
		t.Fatalf("%d actors, want the guard", len(actors))
	}
	guard := actors[0]
	if guard.Nest.NativeTacticsFlags&tacticsQuerySiege == 0 || !guard.Nest.Aggressive || guard.Nest.SightRange <= 0 {
		t.Fatalf("the guard has no siege tactics: flags %#x aggressive %v sight %v",
			guard.Nest.NativeTacticsFlags, guard.Nest.Aggressive, guard.Nest.SightRange)
	}
	players := []playerPose{
		{Gid: 1, Pose: Spawn{RegionID: monsterTestRegion, X: 1010, Z: 1000}},
		{Gid: siegeGuardTestFoe, Pose: Spawn{RegionID: monsterTestRegion, X: 1050, Z: 1000}},
	}
	hostile := func(candidate siegeCandidate, body bool) bool { return candidate.Gid == siegeGuardTestFoe && body }
	from := monster.Pose{RegionID: at.RegionID, X: at.X, Z: at.Z}
	if got, ok := nearestEligiblePlayer(&guard, from, players, guard.Nest.SightRange, hostile); !ok || got.Gid != siegeGuardTestFoe {
		t.Fatalf("the guard took %d (%v), want the hostile player %d", got.Gid, ok, siegeGuardTestFoe)
	}
}
