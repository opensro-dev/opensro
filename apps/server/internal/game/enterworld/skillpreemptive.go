/*
===========================================================================

skillpreemptive.go - a skill's first-attack guard without its whole row

The monster leg reads the Noise guard (pola) of every live effect on every
player each tick. SkillByID builds the whole row for that one field, which
the 2026-12-13 live capture showed as most of FirstAttackGuard's cost
(#4587). This is the narrow read, the same shape as SkillGroupRanker.

===========================================================================
*/

package enterworld

/*
================
SkillPreemptiveReader

An optional SkillDataSource capability: a skill's first-attack guard
without its whole row. Sources that lack it are read through SkillByID.
================
*/
type SkillPreemptiveReader interface {
	SkillPreemptive(id uint32) (guard SkillPreemptiveGuard, ok bool)
}

/*
================
SkillPreemptive

The same row's TimedEffect.Preemptive as SkillByID answers, without
building the row.
================
*/
func (t *TextdataSkills) SkillPreemptive(id uint32) (SkillPreemptiveGuard, bool) {
	t.once.Do(t.load)
	return t.rows.preemptive(id)
}
