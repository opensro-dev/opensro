/*
===========================================================================

monster_dormancy_census_test.go - who may sleep, and the census of why
not

A settled pending actor no player is near sleeps whatever its nest's
Respawn flag says, and a detached one sleeps only when the tomb chain
owns it. Every verdict lands in the leg's census under its name.

===========================================================================
*/

package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

const (
	// censusTestNow is the reschedule clock, well past the grace a
	// first prepareDormancy with no players leaves.
	censusTestNow int64  = 100000
	censusTestGid uint32 = 123
)

/*
================
censusTestState

One division with dormancy on and one settled pending actor, edited
by arrange before it is rescheduled.
================
*/
func censusTestState(t *testing.T, arrange func(s *MonsterState, d *divisionMonsterState, actor *monster.Instance)) (*MonsterState, *divisionMonsterState) {
	t.Helper()
	s := NewMonsterState(monster.Template{})
	s.EnableRegionDormancy()
	s.StartDivision("sleep")
	d := s.divs["sleep"]
	d.movers = newMoverStorage(nil)
	s.prepareDormancy(censusTestNow, "sleep", nil)
	actor := monster.Instance{Gid: censusTestGid, Ref: monster.MonsterRef{MaxHP: 100}, Nest: monster.NestRow{Respawn: true}, CurrentHP: 100}
	arrange(s, d, &actor)
	pose := monster.Pose{RegionID: 0x6060, X: 123, Z: 678}
	d.instances.set(actor.Gid, actor)
	d.movers.set(actor.Gid, monster.PendingMover{Pose: pose, Activity: monster.ActivityCadence{Interval: 1500, LastCheck: 90000}}.Expand())
	d.behavior.set(actor.Gid, 0)
	s.scheduleBehavior(d, actor.Gid, censusTestNow)
	return s, d
}

/*
================
TestDormancyVerdictByOwner
================
*/
func TestDormancyVerdictByOwner(t *testing.T) {
	cases := []struct {
		name    string
		arrange func(s *MonsterState, d *divisionMonsterState, actor *monster.Instance)
		want    dormancyRefusal
	}{
		{"respawning nest", func(*MonsterState, *divisionMonsterState, *monster.Instance) {}, dormancySlept},
		{"one-shot nest", func(_ *MonsterState, _ *divisionMonsterState, a *monster.Instance) { a.Nest.Respawn = false }, dormancySlept},
		{"detached, no owner that reads it by gid", func(_ *MonsterState, _ *divisionMonsterState, a *monster.Instance) { a.NestDetached = true }, dormancyDetached},
		{"detached tomb chain spawn", func(s *MonsterState, d *divisionMonsterState, a *monster.Instance) {
			a.NestDetached = true
			s.tombChain = &TombChain{populations: map[*divisionMonsterState]*tombPopulation{d: {liveGids: map[uint32]string{censusTestGid: "stage"}}}}
		}, dormancySlept},
		{"summoned, summoner alive", func(_ *MonsterState, d *divisionMonsterState, a *monster.Instance) {
			a.SummonerGID, a.NestDetached = 44, true
			d.instances.set(44, monster.Instance{Gid: 44, Ref: monster.MonsterRef{MaxHP: 100}, CurrentHP: 100})
		}, dormancySummoned},
		{"summoned, summoner a corpse", func(_ *MonsterState, d *divisionMonsterState, a *monster.Instance) {
			a.SummonerGID, a.NestDetached = 44, true
			d.instances.set(44, monster.Instance{Gid: 44, Ref: monster.MonsterRef{MaxHP: 100}})
		}, dormancySlept},
		{"summoned, summoner gone", func(_ *MonsterState, _ *divisionMonsterState, a *monster.Instance) {
			a.SummonerGID, a.NestDetached = 44, true
		}, dormancySlept},
		{"hurt", func(_ *MonsterState, _ *divisionMonsterState, a *monster.Instance) { a.CurrentHP = 50 }, dormancyHurt},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s, d := censusTestState(t, c.arrange)
			if asleep := len(d.dormant) == 1; asleep != (c.want == dormancySlept) {
				t.Fatalf("asleep %v, want verdict %s", asleep, dormancyRefusalNames[c.want])
			}
			var census [dormancyRefusalCount]int
			s.drainSleepCensus("sleep", &census)
			if census[c.want] != 1 {
				t.Fatalf("census %v, want one %s", census, dormancyRefusalNames[c.want])
			}
			s.drainSleepCensus("sleep", &census)
			if census[c.want] != 1 {
				t.Fatal("a drain did not empty the census")
			}
		})
	}
}
