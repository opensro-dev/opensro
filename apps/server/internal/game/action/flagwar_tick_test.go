/*
===========================================================================

flagwar_tick_test.go - idle tick cost of a full hourly schedule

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
BenchmarkFlagWarIdleHourly
================
*/
func BenchmarkFlagWarIdleHourly(b *testing.B) {
	rt := &Runtime{}
	for hour := 0; hour < 24; hour++ {
		rt.FlagWar.StartMinutes = append(rt.FlagWar.StartMinutes, hour*60)
	}
	rt.FlagWar.Hourly = true
	stamp := time.Date(2026, 1, 1, 10, 12, 0, 0, time.UTC).UnixMilli()
	rt.advanceFlagWar(stamp)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		rt.advanceFlagWar(stamp + int64(i%1000))
	}
}

/*
================
BenchmarkFlagWarFullMatch

Run with -benchtime=12000x for a twenty-minute match at 100 ms per tick.
Includes the action tick, one stationary human and fifteen runtime actors.
================
*/
func BenchmarkFlagWarFullMatch(b *testing.B) {
	paths := gamedatatest.Paths(b)
	human := flagWarPlayer(11, "Alice", 100)
	rig := newFlagWarMatchRuntimeWithItems(b, enterworld.NewTextdataItems(paths.TextdataDir), human)
	rt := rig.rt
	deps := rt.deps.(*enterworld.Deps)
	deps.Skills = enterworld.NewTextdataSkills(paths.TextdataDir)
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(monster.LoadMonsterRefs(paths.TextdataDir), nil))
	rt.FlagWarActors = flagWarTestRoster{deps.Characters.(enterworld.StaticCharacterSource)}
	rt.FlagWar.AI = true
	rt.FlagWar.MinPlayers = 1
	m := rig.startMatch(b, human)
	if len(m.bots) != 15 {
		b.Fatal("incomplete CTF roster")
	}
	tick := rt.TickHook()
	var peak time.Duration
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		now := m.startMs + int64(i%12000)*100
		rig.clock.now = time.UnixMilli(now)
		start := time.Now()
		tick(now)
		peak = max(peak, time.Since(start))
	}
	b.ReportMetric(float64(peak.Microseconds()), "peak-us")
}
