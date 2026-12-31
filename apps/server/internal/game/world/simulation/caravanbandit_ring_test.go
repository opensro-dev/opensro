/*
===========================================================================

caravanbandit_ring_test.go - the caravan threat walk visits job monsters only

VisitJobMonstersInRing answers the living thief and hunter monsters of the
3x3 region ring. The type filter runs on the hot row's interned reference
before the instance is filled (#4587), so the walk must still visit every
job monster in the ring and no ordinary one.

===========================================================================
*/
package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestVisitJobMonstersInRingVisitsOnlyJobMonsters
================
*/
func TestVisitJobMonstersInRingVisitsOnlyJobMonsters(t *testing.T) {
	const t0 = int64(1_784_000_000_000)
	thief := monster.MonsterRef{RefObjID: 40001, Codename: "MOB_THIEF_NPC_0020", TidWord: 0x00c6, TypeID4: 2,
		Level: 20, MaxHP: 200, BodyRadius: 5, WalkSpeed: 20, RunSpeed: 50}
	hunter := monster.MonsterRef{RefObjID: 40002, Codename: "MOB_HUNTER_NPC_0020", TidWord: 0x00c6, TypeID4: 3,
		Level: 20, MaxHP: 200, BodyRadius: 5, WalkSpeed: 20, RunSpeed: 50}
	ordinary := monster.MonsterRef{RefObjID: 40003, Codename: "MOB_CH_MANGNYANG", TidWord: 0x00c6,
		Level: 20, MaxHP: 200, BodyRadius: 5, WalkSpeed: 20, RunSpeed: 50}
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		thief.RefObjID: thief, hunter.RefObjID: hunter, ordinary.RefObjID: ordinary,
	}, nil))
	state.SetRandomSource(func() float64 { return 0.5 })
	state.StartDivision(monsterTestDivision)
	state.AdvancePopulation(t0)
	lease, exists := state.PopulationLease(monsterTestDivision, instance.Pack(1, 1))
	if !exists {
		t.Fatal("ordinary population absent")
	}
	tactics, ok := monster.CaravanTactics(2004)
	if !ok {
		t.Fatal("thief tactics row 2004 absent")
	}
	vehicle := Spawn{RegionID: monsterTestRegion, X: 1000, Y: 20, Z: 1000}
	if !state.SpawnCaravanBandit(CaravanBanditSpawn{Division: monsterTestDivision, Population: lease, Ref: thief,
		Vehicle: vehicle, Tactics: tactics, NowMs: t0}) {
		t.Fatal("bandit admission failed")
	}
	bandit := state.MaterializedInstances(monsterTestDivision)[0]
	spawn := func(ref monster.MonsterRef) uint32 {
		t.Helper()
		gids := state.SpawnGMMonstersTracked(GMMonsterSpawn{Division: monsterTestDivision, Population: lease,
			RefObjID: ref.RefObjID, Count: 1, Position: vehicle, NowMs: t0})
		if len(gids) != 1 {
			t.Fatalf("spawn of %s created %d instances, want 1", ref.Codename, len(gids))
		}
		return gids[0]
	}
	hunterGID := spawn(hunter)
	ordinaryGID := spawn(ordinary)

	visited := map[uint32]bool{}
	state.VisitJobMonstersInRing(monsterTestDivision, lease, monsterTestRegion, t0,
		func(npc monster.Instance, _ monster.Pose, _ uint32) { visited[npc.Gid] = true })
	if !visited[bandit.Gid] {
		t.Errorf("the ring walk missed the thief bandit %d", bandit.Gid)
	}
	if !visited[hunterGID] {
		t.Errorf("the ring walk missed the hunter %d", hunterGID)
	}
	if visited[ordinaryGID] {
		t.Errorf("the ring walk visited the ordinary monster %d", ordinaryGID)
	}
	if len(visited) != 2 {
		t.Errorf("visited %d monsters, want the 2 job monsters", len(visited))
	}
}
