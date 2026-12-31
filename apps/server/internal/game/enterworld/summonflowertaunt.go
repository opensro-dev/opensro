/*
===========================================================================

summonflowertaunt.go - the Magic POP taunt flower's field program

SKILL_SUMMON_FLOWER_01 (the Evil Scented Flower's kind skill) plants a
field that selects monsters and, every puls, adds its tant aggression on
each of them from the flower, so they leave their targets and attack it.
Its program names no status block, which the timed compiler requires of a
monster field, so it has this producer of its own. Port-only,
later-native (v1.696): v1.150 has neither the item nor the kind.

===========================================================================
*/

package enterworld

const (
	// tauntFieldWords are the words of each instruction the row authors:
	// dura {ms}, puls {ms}, efr {kind, shape, radius, most, reduction,
	// select}, tant {flat, percent}, tmc {one ignored word}.
	tauntFieldDuraWords = 1
	tauntFieldPulsWords = 1
	tauntFieldEfrWords  = 6
	tauntFieldTantWords = 2
	tauntFieldTmcWords  = 1
)

// tauntFieldZeroColumns are the envelope columns the flower rows leave
// zero: no target reach, no selection flags beyond the monster field's
// target-required column (22), which the slow flower authors too.
var tauntFieldZeroColumns = []int{16, 17, 20, 21, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 56}

/*
================
compileSummonFlowerTaunt

The taunt field: the flower envelope (an active timed row, column 68 = 3)
whose program is exactly dura, puls, a monster-selecting field efr, tant
with a flat amount and no percent, and tmc, each once. Anything else is
left to the timed compiler, which refuses a monster field with no status.
================
*/
func compileSummonFlowerTaunt(fields []string, row SkillRow) (SkillTimedEffect, bool) {
	if len(fields) != 118 || fields[0] != "1" || fields[8] != "2" || fields[68] != "3" ||
		row.ChainNext != 0 || !row.Consumption.Pinned || !row.TimingPinned || row.EffectDurationMs == 0 {
		return SkillTimedEffect{}, false
	}
	for _, column := range tauntFieldZeroColumns {
		if fields[column] != "0" {
			return SkillTimedEffect{}, false
		}
	}
	program, err := CompileSkillProgram(fields)
	if err != nil {
		return SkillTimedEffect{}, false
	}
	var out SkillTimedEffect
	seen := make(map[uint32]bool)
	for i := 0; i < program.Len(); i++ {
		op := program.Instruction(i)
		if seen[op.Tag] || !tauntFieldInstruction(op, &out) {
			return SkillTimedEffect{}, false
		}
		seen[op.Tag] = true
	}
	if len(seen) != 5 || !out.Field.Present || out.Field.PulseMs == 0 || out.FieldTaunt == 0 {
		return SkillTimedEffect{}, false
	}
	out.Pinned = true
	return out, true
}

/*
================
tauntFieldInstruction

One instruction of the taunt field, written into out. False refuses the
row: an unknown tag, a wrong word count or a value the field cannot hold.
================
*/
func tauntFieldInstruction(op SkillInstruction, out *SkillTimedEffect) bool {
	a := op.Arguments
	switch op.Tag {
	case tagDura:
		return op.Count == tauntFieldDuraWords && a[0] != 0
	case tagTimedPulse:
		out.Field.PulseMs = a[0]
		return op.Count == tauntFieldPulsWords && a[0] != 0
	case tagEfr:
		out.Field = SkillRecipientArea{Present: true, Radius: a[2], MaxTargets: a[3], Select: a[5], PulseMs: out.Field.PulseMs}
		return op.Count == tauntFieldEfrWords && a[0] == efrKindField && a[1] == efrShapeCircle &&
			a[2] != 0 && a[4] == 0 && a[5] == SelectMonster
	case tagStatusThreat:
		out.FieldTaunt = a[0]
		return op.Count == tauntFieldTantWords && a[0] != 0 && a[1] == 0
	case tagProgramIgnoredOneWord:
		return op.Count == tauntFieldTmcWords
	}
	return false
}
