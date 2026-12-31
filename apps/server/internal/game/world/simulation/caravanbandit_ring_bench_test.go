/*
===========================================================================

caravanbandit_ring_bench_test.go - what one caravan threat ring walk costs

VisitJobMonstersInRing answers the living job monsters of a 3x3 region
ring. The type filter runs on the hot slot's cached verdict before the
instance is filled, so a ring of ordinary monsters is the cost of the
walk: this builds one with 200 ordinary monsters and four job bandits
and visits it.

===========================================================================
*/
package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

func ringBenchState(b *testing.B) (*MonsterState, instance.Lease) {
	const t0 = int64(1_784_000_000_000)
	thief := monster.MonsterRef{RefObjID: 40001, Codename: "MOB_THIEF_NPC_0020", TidWord: 0x00c6, TypeID4: 2,
		Level: 20, MaxHP: 200, BodyRadius: 5, WalkSpeed: 20, RunSpeed: 50}
	ordinary := monster.MonsterRef{RefObjID: 40003, Codename: "MOB_CH_MANGNYANG", TidWord: 0x00c6,
		Level: 20, MaxHP: 200, BodyRadius: 5, WalkSpeed: 20, RunSpeed: 50}
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		thief.RefObjID: thief, ordinary.RefObjID: ordinary,
	}, nil))
	state.SetRandomSource(func() float64 { return 0.5 })
	state.StartDivision(monsterTestDivision)
	state.AdvancePopulation(t0)
	lease, exists := state.PopulationLease(monsterTestDivision, instance.Pack(1, 1))
	if !exists {
		b.Fatal("ordinary population absent")
	}
	pos := Spawn{RegionID: monsterTestRegion, X: 1000, Y: 20, Z: 1000}
	for i := 0; i < 200; i++ {
		p := pos
		p.X = 200 + float64(i%20)*80
		p.Z = 200 + float64(i/20)*80
		state.SpawnGMMonstersTracked(GMMonsterSpawn{Division: monsterTestDivision, Population: lease,
			RefObjID: ordinary.RefObjID, Count: 1, Position: p, NowMs: t0})
	}
	tactics, ok := monster.CaravanTactics(2004)
	if !ok {
		b.Fatal("thief tactics row 2004 absent")
	}
	for i := 0; i < 4; i++ {
		p := pos
		p.X = 300 + float64(i)*100
		if !state.SpawnCaravanBandit(CaravanBanditSpawn{Division: monsterTestDivision, Population: lease, Ref: thief,
			Vehicle: p, Tactics: tactics, NowMs: t0}) {
			b.Fatal("bandit admission failed")
		}
	}
	return state, lease
}

/*
================
BenchmarkVisitJobMonstersInRing

One ring walk over 200 ordinary monsters and four job bandits.
================
*/
func BenchmarkVisitJobMonstersInRing(b *testing.B) {
	state, lease := ringBenchState(b)
	visited := 0
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		state.VisitJobMonstersInRing(monsterTestDivision, lease, monsterTestRegion, 1_784_000_000_000,
			func(npc monster.Instance, _ monster.Pose, _ uint32) { visited += int(npc.Gid & 1) })
	}
	_ = visited
}
