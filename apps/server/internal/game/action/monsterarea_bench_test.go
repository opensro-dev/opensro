/*
===========================================================================
monsterarea_bench_test.go - exercise splash selection in a busy division.
===========================================================================
*/
package action

import (
	"strconv"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	areaPopulation    = 200
	areaFixtureHP     = 100
	areaNearOffset    = 12
	areaFarOffset     = 200
	areaSampleRadius  = 20
	areaSampleTargets = 3
)

/*
================
BenchmarkMonsterAreaCrowd

Only one neighbouring player should be in range after excluding the primary.
================
*/
func BenchmarkMonsterAreaCrowd(b *testing.B) {
	rt, clock, primary, caster := newCombatTestRuntime(b, areaFixtureHP)
	players := fixtureCharacters(rt.deps.(*enterworld.Deps).Characters)
	x := *primary.World.Spawn.X
	nearby := areaPeer(primary, primary.ID+1, "Nearby", x+areaNearOffset)
	roster := append(players[testDivision], nearby)
	for len(roster) < areaPopulation {
		id := int64(len(roster))
		roster = append(roster, areaPeer(primary, primary.ID+id, "Far"+strconv.FormatInt(id, 10), x+areaFarOffset))
	}
	players[testDivision] = roster
	standInWorld(rt, roster...)
	in := monsterStrikeInput{division: testDivision, instance: caster, now: clock.NowMs()}
	in.skill.ActionArea = enterworld.SkillOffensiveArea{Shape: 1, Radius: areaSampleRadius, MaxTargets: areaSampleTargets}
	target := monsterStrike{gid: enterworld.ObjectIDForCharacter(primary), owner: primary, pose: rt.liveSpawn(simulation.WorldKey(testDivision, primary.Name), primary, in.now)}
	want := enterworld.ObjectIDForCharacter(nearby)
	b.ReportAllocs()
	for b.Loop() {
		got := rt.monsterAreaVictims(in, target.pose, target)
		if len(got) != 1 || got[0].gid != want {
			b.Fatalf("want only nearby player %d, got %d victims", want, len(got))
		}
	}
}
