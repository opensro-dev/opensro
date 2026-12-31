/*
===========================================================================

skillpreemptive_test.go - the narrow guard read agrees with the whole row

===========================================================================
*/

package enterworld

import "testing"

/*
================
TestSkillPreemptiveMatchesSkillByID

SkillPreemptive answers exactly what SkillByID's row carries: the guard of
a Noise rank, the zero guard of an ordinary skill, and not-found alike.
================
*/
func TestSkillPreemptiveMatchesSkillByID(t *testing.T) {
	data := &TextdataSkills{}
	data.once.Do(func() {})
	noise := SkillRow{ID: 200}
	noise.TimedEffect.Preemptive = SkillPreemptiveGuard{Present: true, Mask: 3, Level: 33}
	for _, row := range []SkillRow{noise, {ID: 201}} {
		data.rows.set(row.ID, row)
	}
	for _, id := range []uint32{200, 201, 999} {
		row, rowOK := data.SkillByID(id)
		guard, ok := data.SkillPreemptive(id)
		if ok != rowOK || guard != row.TimedEffect.Preemptive {
			t.Errorf("skill %d: SkillPreemptive = %+v %v, SkillByID row guard = %+v %v", id, guard, ok, row.TimedEffect.Preemptive, rowOK)
		}
	}
	if guard, _ := data.SkillPreemptive(200); !guard.Present || guard.Level != 33 {
		t.Fatalf("Noise guard lost: %+v", guard)
	}
}

/*
================
BenchmarkSkillPreemptive

The narrow read against building the whole row for the same field, the
per-effect cost of FirstAttackGuard in every monster leg.
================
*/
func BenchmarkSkillPreemptive(b *testing.B) {
	data := &TextdataSkills{}
	data.once.Do(func() {})
	row := SkillRow{ID: 300, Codename: "SKILL_BENCH"}
	row.TimedEffect.Preemptive = SkillPreemptiveGuard{Present: true, Mask: 1, Level: 10}
	data.rows.set(row.ID, row)
	var sink SkillPreemptiveGuard
	b.Run("narrow", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			sink, _ = data.SkillPreemptive(300)
		}
	})
	b.Run("whole row", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			full, _ := data.SkillByID(300)
			sink = full.TimedEffect.Preemptive
		}
	})
	_ = sink
}
