/*
===========================================================================

sanctum_keeper_test.go - a Pharaoh Temple keeper's nest waits for its
sanctum window, and a quest spawn keeps its authored home radius

===========================================================================
*/
package simulation

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestSanctumKeeperNestStartsDisabled

A keeper nest is marked SanctumKeeper, so the normal population pass
never stands a keeper while its sanctum is closed. Its ordinary sibling
still spawns, and the sanctum runtime's lookup finds the keeper nest.
================
*/
func TestSanctumKeeperNestStartsDisabled(t *testing.T) {
	keeperRef := monster.MonsterRef{TidWord: 0x00C6, RefObjID: 1, Codename: "MOB_SD_SELKIS", MaxHP: 100, MonsterType: 3, ScaleDenom: 100}
	ordinaryRef := monster.MonsterRef{TidWord: 0x00C6, RefObjID: 2, Codename: "MOB_SD_PRIEST_GUARD", MaxHP: 100, MonsterType: 0, ScaleDenom: 100}
	region := uint16(0x800A)
	keeper := monster.NestRow{
		SpawnPoint: monster.SpawnPoint{RefObjID: 1, RegionID: region, X: -8055.81, Y: 32.08, Z: 3410.32},
		WorldCode:  "INS_DEFAULT", PolicyPinned: true, MaxCount: 1, Respawn: true,
		RespawnDelayMinSec: 1, RespawnDelayMaxSec: 1, SanctumKeeper: true, Radius: 1000,
	}
	ordinary := monster.NestRow{
		SpawnPoint: monster.SpawnPoint{RefObjID: 2, RegionID: 25000, X: 100, Y: 10, Z: 100},
		WorldCode:  "INS_DEFAULT", PolicyPinned: true, MaxCount: 1, Respawn: true,
		RespawnDelayMinSec: 1, RespawnDelayMaxSec: 1,
	}
	state := NewMonsterState(monster.TemplateFromParts(
		map[uint32]monster.MonsterRef{1: keeperRef, 2: ordinaryRef}, []monster.NestRow{keeper, ordinary}))
	now := time.Unix(1000, 0)
	state.SetTimeSource(func() time.Time { return now })
	state.StartDivision("d")
	state.AdvancePopulation(now.UnixMilli() + 1000)
	if got := state.CountByCodename("d", keeperRef.Codename); got != 0 {
		t.Fatalf("%d keepers stood before their sanctum opened", got)
	}
	if got := state.CountByCodename("d", ordinaryRef.Codename); got != 1 {
		t.Fatalf("ordinary sibling count = %d, want 1", got)
	}
	nest, ok := state.SanctumKeeperNest(keeperRef.Codename, region)
	if !ok || nest.RegionID != region || nest.Radius != 1000 || nest.MaxCount != 1 {
		t.Fatalf("keeper nest lookup = %+v, ok %v", nest, ok)
	}
	if _, ok := state.SanctumKeeperNest(keeperRef.Codename, region+1); ok {
		t.Fatal("keeper nest matched another region")
	}
}

/*
================
TestQuestMonsterKeepsNestRadius

A named-point quest spawn carries the home containment radius its
caller passes, so a sanctum keeper keeps the leash of its authored nest.
================
*/
func TestQuestMonsterKeepsNestRadius(t *testing.T) {
	ref := monster.MonsterRef{TidWord: 0x00C6, RefObjID: 1, Codename: "MOB_SD_SELKIS", MaxHP: 100, MonsterType: 3, ScaleDenom: 100}
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{1: ref}, nil))
	state.StartDivision("d")
	populations := state.OpenWorldPopulations()
	if len(populations) != 1 {
		t.Fatalf("%d open populations, want 1", len(populations))
	}
	gid, ok := state.SpawnQuestMonsterGID(QuestMonsterSpawn{
		Division: "d", Population: populations[0].Lease, Codename: ref.Codename,
		Position: Spawn{RegionID: 25000, X: 100, Y: 10, Z: 100}, FixedPosition: true,
		NowMs: state.CurrentTimeMillis(), LifetimeMs: 60000, NestRadius: 400,
	})
	if !ok {
		t.Fatal("quest spawn failed")
	}
	actor, found := state.Get("d", gid)
	if !found || actor.Nest.Radius != 400 {
		t.Fatalf("spawned actor = %+v (found %v), want home radius 400", actor.Nest, found)
	}
}
