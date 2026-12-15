/*
===========================================================================
monster_boot_admission_test.go - first dispatch and wake ordering
===========================================================================
*/
package simulation

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestBootAdmissionPrioritizesViewersAndLeavesCombatAlone
================
*/
func TestBootAdmissionPrioritizesViewersAndLeavesCombatAlone(t *testing.T) {
	state := &divisionMonsterState{instances: newMonsterStorage(nil)}
	far, near := sleepCell{region: 1}, sleepCell{region: 2}
	q := &state.bootAI
	q.cells = map[sleepCell][]int{}
	for i := 0; i < bootActorsPerTick+4; i++ {
		gid := uint32(i + 1)
		cell := far
		if i >= bootActorsPerTick {
			cell = near
		}
		q.order = append(q.order, gid)
		q.cells[cell] = append(q.cells[cell], i)
		if i != bootActorsPerTick+3 {
			state.instances.set(gid, monster.Instance{Gid: gid, CurrentHP: 1})
		}
	}
	const engaged = bootActorsPerTick + 1
	state.behavior.set(engaged, 999)
	state.wakeBootCell(near)
	if state.behavior.Len() != 3 || state.behavior.slots[state.behavior.byGID[engaged]].at != 999 {
		t.Fatal("viewer wake lost a neighbor, revived a despawn or changed combat")
	}
	state.drainBootAI()
	if state.behavior.Len() != bootActorsPerTick+3 || q.cursor != bootActorsPerTick {
		t.Fatal("background slice")
	}
	state.drainBootAI()
	if state.behavior.Len() != bootActorsPerTick+3 || q.cells != nil || q.order != nil {
		t.Fatal("stale entries after boot")
	}
}

/*
================
BenchmarkBootAdmission

One iteration doubles the nest table and runs 32 seconds of AI ticks.
The two arms differ only in whether background admission is phased.
================
*/
func BenchmarkBootAdmission(b *testing.B) {
	dir := gamedatatest.TextdataDir(b)
	template := monster.LoadTemplate(dir)
	var err error
	template, err = monster.AppendCap110(template, dir, monster.Cap110Enabled())
	if err != nil {
		b.Fatal(err)
	}
	template, err = template.WithAlexandriaExtraNests(monster.AlexandriaExtraNestsEnabled(), monster.Cap110Enabled())
	if err != nil {
		b.Fatal(err)
	}
	if monster.QinShiTombFromEnv() {
		template, err = template.WithQinShiTomb(dir)
		if err != nil {
			b.Fatal(err)
		}
		template, err = template.WithJanganCaveExtraNests(monster.JanganCaveExtraNestsEnabled())
		if err != nil {
			b.Fatal(err)
		}
	}
	// Duplicate hives with distinct keys so the two populations keep
	// independent limits. The beta settings yield about 134k monsters.
	extra := append([]monster.NestRow(nil), template.Nests...)
	for i := range extra {
		if extra[i].HiveKey != "" {
			extra[i].HiveKey = "copy/" + extra[i].HiveKey
		}
	}
	template = template.WithAdditionalNests(extra)
	for _, phased := range []bool{false, true} {
		name := "burst"
		if phased {
			name = "phased"
		}
		b.Run(name, func(b *testing.B) {
			for i := 0; i < b.N; i++ {
				benchmarkBootWorld(b, template, phased)
			}
		})
	}
}

/*
================
benchmarkBootWorld
================
*/
func benchmarkBootWorld(b *testing.B, template monster.Template, phased bool) {
	b.StopTimer()
	s := NewMonsterState(template)
	s.SetRandomSource(bootFillTestRandom())
	if phased {
		s.EnableRegionDormancy()
	}
	s.StartDivision("world")
	end := time.Now().UnixMilli()
	s.RunBootFill(end, bootFillTestSpan, bootFillTestStep)
	s.EnableRegionDormancy()
	state := s.division("world")
	b.Logf("placed=%d, phased=%d", state.spawns, len(state.bootAI.order))
	ops := MonsterMoverOps{Monsters: s}
	b.StartTimer()
	var peak time.Duration
	var over int
	for i := 0; i < 320; i++ {
		ops.RunMonsterLeg(end+int64(i)*DefaultTickInterval.Milliseconds(), nil, discardPusher{})
		if i == 0 {
			b.ReportMetric(float64(ops.lastLeg.actors), "actors/first")
		}
		peak = max(peak, ops.lastLeg.total)
		if ops.lastLeg.total > DefaultTickInterval {
			over++
		}
	}
	if phased && state.bootAI.order != nil {
		b.Fatal("first dispatch backlog beyond the run")
	}
	b.ReportMetric(float64(peak.Microseconds()), "peak-us")
	b.ReportMetric(float64(over), "overruns")
}
