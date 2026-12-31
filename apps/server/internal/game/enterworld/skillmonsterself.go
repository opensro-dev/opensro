/*
===========================================================================

skillmonsterself.go - monster self-buff skill rows

Two programs a monster casts on itself: the timed self buff its AI casts
from a conditional entry (defp, cr, dru), and the persistent mom buff an
event casts (the Roc's hour-mark enrage). Each row type says what the
runtime may install; the stat writes live in combat/monster_self_effect.go.

===========================================================================
*/

package enterworld

/*
================
SkillMonsterSelfEffect

A complete, unlinked monster self-buff program. The self selector and
ContinueBasicAttack column distinguish it from player timed effects.
Admission still measures the skill's range to the enemy. A Group effect also
reaches every other monster that fights the same enemy.

Drawn marks an effect of the ordinary AI type: the weighted choice draws it
like an attack, unless the AI table gives it a condition of its own. Overlap
holds the effect's groups, one per byte: a monster carries one effect of a
group at a time, and an effect of no group beside any other.
================
*/
type SkillMonsterSelfEffect struct {
	Pinned        bool
	Group         bool
	Drawn         bool
	Overlap       uint32
	Tag           uint32
	First, Second uint32
}

// A monster's group area (efr): the action area, the shape that takes the
// caster's comrades, and the mask that takes the caster too. The original
// reads neither the range nor the count for this shape.
const (
	groupAreaKind  = 1
	groupAreaShape = 7
	groupAreaMask  = 1
)

// The AI type (column 67) of a skill in the ordinary list. The other types
// are a phase's own skills ('X', 'Y'), the fight's start ('S') and death ('D').
const (
	skilldataColAIType = 67
	aiTypeOrdinary     = "66"
)

// The original reads three groups of the overlap word and skips two values.
const (
	overlapGroupMask  = 0xff
	overlapGroupBits  = 8
	overlapGroups     = 3
	overlapSkippedOne = 29
	overlapSkippedTwo = 35
)

/*
================
parseSkillMonsterSelfCasts

A monster's self-selected casts: its AI self buff, then the dummy attack
the self-buff parse refuses.
================
*/
func parseSkillMonsterSelfCasts(fields []string, row *SkillRow) {
	parseSkillMonsterSelfEffect(fields, row)
	parseSkillMonsterDummyAttack(fields, row)
}

/*
================
parseSkillMonsterSelfEffect
================
*/
func parseSkillMonsterSelfEffect(fields []string, row *SkillRow) {
	if len(fields) != 118 || fields[0] != "1" || fields[8] != "2" || fields[68] != "3" ||
		fields[9] != "0" || fields[19] != "1" || fields[26] != "1" ||
		!row.ActionCastingTimePinned || !row.ActionDurationPinned || !row.TimingPinned ||
		!row.ActionRangePinned || !row.ReplacementPinned || row.CoolTimeMs == 0 ||
		!row.SpawnToken || row.SpawnStatus || row.EffectRider || !row.EffectDurationPresent || row.EffectDurationMs == 0 {
		return
	}
	// No implicit target domains, resource debits, projectiles or repeats.
	if !columnsZero(fields, 16, 17, 20, 24, 25, 28, 29, 30, 31, 32, 33, 52, 53, 54, 55, 56) ||
		fields[50] != "255" || fields[51] != "255" {
		return
	}
	program, err := CompileSkillProgram(fields)
	if err != nil {
		return
	}
	group := program.Len() == 3 && monsterGroupArea(program.Instruction(1))
	// Only a group effect names its comrades as targets.
	if !group && (program.Len() != 2 || !columnsZero(fields, 22, 23, 27)) {
		return
	}
	duration, effect := program.Instruction(0), program.Instruction(program.Len()-1)
	if duration.Tag != tagDura || duration.Count != 1 || duration.Arguments[0] != row.EffectDurationMs {
		return
	}
	switch effect.Tag {
	case tagTimedDefense:
		if effect.Count != 3 || effect.Arguments[2] != 0 {
			return
		}
	case 0x6372, tagTimedDamageRate:
		if effect.Count != 2 {
			return
		}
	default:
		return
	}
	// A buff without values is the dummy attack below.
	if effect.Arguments[0] == 0 && effect.Arguments[1] == 0 {
		return
	}
	row.MonsterSelfEffect = SkillMonsterSelfEffect{Pinned: true, Group: group, Tag: effect.Tag, First: effect.Arguments[0], Second: effect.Arguments[1],
		Drawn: fields[skilldataColAIType] == aiTypeOrdinary, Overlap: effectOverlapGroups(fields[skilldataColActionOverlap])}
}

/*
================
effectOverlapGroups

The overlap word's groups that count, zero where one does not. Later tables
write the word signed, so only its bits matter.
================
*/
func effectOverlapGroups(column string) uint32 {
	word, ok := textdataInt(column)
	if !ok {
		return 0
	}
	groups := uint32(0)
	for n := range overlapGroups {
		group := uint32(word) >> (n * overlapGroupBits) & overlapGroupMask
		if group != overlapSkippedOne && group != overlapSkippedTwo {
			groups |= group << (n * overlapGroupBits)
		}
	}
	return groups
}

/*
================
columnsZero
================
*/
func columnsZero(fields []string, columns ...int) bool {
	for _, column := range columns {
		if fields[column] != "0" {
			return false
		}
	}
	return true
}

/*
================
monsterGroupArea
================
*/
func monsterGroupArea(op SkillInstruction) bool {
	a := op.Arguments
	return op.Tag == tagEfr && op.Count == 6 && a[0] == groupAreaKind && a[1] == groupAreaShape && a[4] == 0 && a[5] == groupAreaMask
}

/*
================
parseSkillMonsterDummyAttack

A monster attack that strikes nobody: the winter Snow Slave's
MSKILL_EV_DUMMY_ATTACK01 (the v1.696 row the winter import adds). It is
authored as a self-selected cast with an action range, timing and a
weight, whose only program is a duration over a defense buff with no
values: the monster plays its attack at a target in reach and nothing
lands, on the target or on itself. The self-buff parse above refuses it
for its empty buff.
================
*/
func parseSkillMonsterDummyAttack(fields []string, row *SkillRow) {
	if len(fields) != 118 || fields[0] != "1" || fields[26] != "1" || row.TargetRequired ||
		row.Attack.Present || row.Summon.Present || row.MonsterSelfEffect.Pinned ||
		!row.TimingPinned || row.CoolTimeMs == 0 || !row.ActionRangePinned || row.ActionRange <= 0 {
		return
	}
	if lifecycle, pinned := row.ActionLifecycleMs(); !pinned || lifecycle == 0 {
		return
	}
	program, err := CompileSkillProgram(fields)
	if err != nil || program.Len() != 2 {
		return
	}
	duration, buff := program.Instruction(0), program.Instruction(1)
	if duration.Tag != tagDura || buff.Tag != tagTimedDefense || buff.Arguments != [6]uint32{} {
		return
	}
	row.MonsterDummyAttack = true
}

// TagMonsterStacking is the mom program: a monster's persistent self buff
// that grows in steps (monster.SelfEffect.Steps, combat's stat writes).
const TagMonsterStacking = 0x6d6f6d // mom

/*
================
SkillMonsterStackingEffect

A monster's persistent self buff that grows in steps (mom: period, step,
an unread word, multiplier). The v1.188 server's persistent pass counts a
step when the cast lands and one more each PeriodMs after; each pass
writes count * multiplier * step (StepValue) to the caster's damage
rates, defences, evasion and hit rate (combat/monster_self_effect.go).
It has no duration: it lasts while the caster lives. No AI path casts
it; an event does (the Roc's hour mark, action/roc.go).
================
*/
type SkillMonsterStackingEffect struct {
	Pinned    bool
	PeriodMs  uint32
	StepValue uint32
}

/*
================
parseSkillMonsterStackingEffect

A self-targeted row whose whole program is one mom instruction, with no
duration of its own (the event casts it, so its reuse delay is unread).
================
*/
func parseSkillMonsterStackingEffect(fields []string, row *SkillRow) {
	if len(fields) != 118 || fields[0] != "1" || fields[26] != "1" || row.EffectDurationPresent {
		return
	}
	program, err := CompileSkillProgram(fields)
	if err != nil || program.Len() != 1 {
		return
	}
	mom := program.Instruction(0)
	if mom.Tag != TagMonsterStacking || mom.Count != 4 {
		return
	}
	period, step, multiplier := mom.Arguments[0], mom.Arguments[1], mom.Arguments[3]
	if period == 0 || step == 0 || multiplier == 0 {
		return
	}
	row.MonsterStackingEffect = SkillMonsterStackingEffect{Pinned: true, PeriodMs: period, StepValue: step * multiplier}
}
