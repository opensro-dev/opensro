/*
===========================================================================

area_floor_test.go - A cave splash cannot spend a target slot across floors.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestMonsterAreaDungeonSightBeforeLimit
================
*/
func TestMonsterAreaDungeonSightBeforeLimit(t *testing.T) {
	from := simulation.Spawn{RegionID: 0x8001}
	above := from
	above.Y = 140
	calls := 0
	rt := &Runtime{LineOfSight: func(a simulation.Spawn, _ simulation.NavOwner, b simulation.Spawn) bool {
		calls++
		return a.Y == b.Y
	}}
	candidates := []monsterAreaVictim{{gid: 1, pose: above}, {gid: 2, pose: from}, {gid: 3, pose: from}}
	skill := enterworld.SkillRow{ActionArea: enterworld.SkillOffensiveArea{Shape: 1, Radius: 200, MaxTargets: 2}}
	got := rt.selectCreatureArea(skill, from, from, 0, candidates)
	if len(got) != 1 || got[0].gid != 2 || calls != 2 {
		t.Fatalf("splash = %+v after %d queries, want first visible target 2", got, calls)
	}
	skill.ActionArea.Shape = 2
	got = rt.selectCreatureArea(skill, from, above, 0, candidates)
	if len(got) != 1 || got[0].gid != 1 {
		t.Fatal("target-centred splash did not start at the impact point")
	}
	calls = 0
	outside := simulation.Spawn{RegionID: 0x6B4F}
	if got := rt.limitCreatureArea(outside, candidates, 1); len(got) != 1 || got[0].gid != 1 || calls != 0 {
		t.Fatal("outdoor selection changed")
	}
	if got := rt.limitCreatureArea(from, candidates, 0); len(got) != 2 || got[0].gid != 2 || got[1].gid != 3 {
		t.Fatal("uncapped fixed cast must reach exactly the two visible targets")
	}
}

/*
================
TestPlayerAreaDungeonSightBeforeLimit
================
*/
func TestPlayerAreaDungeonSightBeforeLimit(t *testing.T) {
	rt, clock, c, m := newCombatTestRuntime(t, 100000)
	origin := simulation.Spawn{RegionID: 0x8001, X: 620, Z: -52}
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) { w.Spawn = origin })
	var nests []monster.NestRow
	for i, y := range []float64{0, 140, 0} {
		point := m.Spawn
		point.RegionID, point.X, point.Y, point.Z = origin.RegionID, origin.X+10+float64(i), y, origin.Z
		nests = append(nests, monster.NestRow{SpawnPoint: point, RetailEvidence: true, MaxCount: 1})
	}
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{m.Ref.RefObjID: m.Ref}, nests))
	rt.Monsters.SetTimeSource(clock.Now)
	rt.Monsters.StartDivision(testDivision)
	rt.Monsters.AdvancePopulation(rt.Monsters.CurrentTimeMillis())
	targets := rt.Monsters.InstancesInRegions(testDivision, []uint16{origin.RegionID})
	if len(targets) != 3 {
		t.Fatalf("got %d dungeon targets", len(targets))
	}
	rt.LineOfSight = func(a simulation.Spawn, _ simulation.NavOwner, b simulation.Spawn) bool { return a.Y == b.Y }
	for _, shape := range []uint8{1, 2, 3, 4, 6} {
		area := enterworld.SkillOffensiveArea{Shape: shape, Radius: 200, MaxTargets: 2, Select: 24}
		got := areaTestVictims(rt, c, targets[0], area, 150, clock.NowMs())
		if len(got) != 2 || got[0].Gid != targets[0].Gid || got[1].Gid != targets[2].Gid {
			t.Errorf("shape %d must select the two downstairs targets", shape)
		}
	}
}
