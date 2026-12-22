/*
===========================================================================

skilltimedbuff.go - compiling the general timed buff program

The whole program is qualified before any modifier is enabled: the row's
envelope and target shape, then one admission per instruction (the table
here; the bodies in skilltimedbuffwords.go and skilltimedbufflinks.go),
then the rules between instructions.

===========================================================================
*/

package enterworld

import (
	"slices"

	"opensro.online/server/internal/game/abnormal"
)

const (
	// timedBuffFields is the column count of a skill row.
	timedBuffFields = 118
	// The columns the shape reads, by their zero-based place.
	timedColumnFieldRange     = 15
	timedColumnRange          = 21
	timedColumnTargetRequired = 22
	timedColumnTargetAnimal   = 23
	timedColumnSelf           = 26
	timedColumnAlly           = 27
	timedColumnParty          = 28
	timedColumnEnemyMonster   = 29
	timedColumnEnemyPlayer    = 30
)

var (
	// timedZeroColumns belong to other selection, projectile, repeat and
	// periodic producers. A timed buff leaves them zero, except where
	// columnAdmitted says otherwise. Column 19 (continueBasicAttackColumn)
	// is not among them: it only says whether the basic attack resumes
	// after the cast. The bow buffs (White Hawk Summon, Demon Soul Arrow)
	// author 2, which the server does not resume.
	timedZeroColumns = []int{15, 16, 17, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 56}
	// timedByteColumns only have to hold a byte.
	timedByteColumns = []int{continueBasicAttackColumn, 50, 51}
	// timedTargetColumns are what the one targeted shape authors.
	timedTargetColumns = []int{timedColumnRange, timedColumnTargetRequired, timedColumnTargetAnimal,
		timedColumnSelf, timedColumnAlly, timedColumnParty}
)

/*
================
timedBuff

One row under compilation. targeted, disguise and the two link marks are
its shape, read before the walk; the rest is what the walk collects.
================
*/
type timedBuff struct {
	fields  []string
	row     *SkillRow
	program SkillProgram
	result  SkillTimedEffect

	targeted, disguise   bool
	damageLink, huntLink bool

	duration, defense, movement, musicParameters bool
	// fieldHeal and pulseMs are the Magic POP summon flowers' field words
	// (port-only, not native): a field that heals each recipient once per
	// puls. No v1.150 field carries heal or puls.
	fieldHeal bool
	pulseMs   uint32
	// attributes are the SkillTimedAttributes tags already read.
	attributes map[uint32]bool
	// statusBlocks are the roll of an abnb link (Scream Mask) alone.
	statusBlocks int
	link         timedLinkWords
}

/*
================
timedAdmissions

Each instruction's admission; false refuses the row, and so does a tag
the table does not name.
================
*/
var timedAdmissions = map[uint32]func(*timedBuff, SkillInstruction) bool{
	tagDura:                     (*timedBuff).admitDuration,
	tagTimedDefense:             (*timedBuff).admitDefense,
	tagTimedHaste:               (*timedBuff).admitMovement,
	tagTimedOverride:            (*timedBuff).admitMovement,
	tagTimedIndependent:         (*timedBuff).admitMovement,
	tagTimedBlock:               (*timedBuff).admitBlock,
	tagTimedStrength:            (*timedBuff).admitStrength,
	tagTimedIntellect:           (*timedBuff).admitIntellect,
	tagTimedMaxHP:               (*timedBuff).admitMaxHP,
	tagTimedAttack:              (*timedBuff).admitAttack,
	tagTimedDamagePenalty:       (*timedBuff).admitDamagePenalty,
	tagTimedDamageRate:          (*timedBuff).admitDamageRate,
	tagTimedMaxHPPenalty:        (*timedBuff).admitMaxHPPenalty,
	tagTimedDefensePenalty:      (*timedBuff).admitDefensePenalty,
	tagTimedThreat:              (*timedBuff).admitThreat,
	tagTimedDamageToMP:          (*timedBuff).admitDamageToMP,
	tagTimedIncomingReduction:   (*timedBuff).admitIncomingReduction,
	skillTagHitRate:             (*timedBuff).admitHitRate,
	skillTagParry:               (*timedBuff).admitParry,
	skillTagRange:               (*timedBuff).admitRange,
	tagDamageReturn:             (*timedBuff).admitDamageReturn,
	tagTimedPreemptive:          (*timedBuff).admitPreemptive,
	tagTimedStatusReduction:     (*timedBuff).admitStatusReduction,
	tagTimedElementResistance:   (*timedBuff).admitElementResistance,
	tagTimedStatusResistance:    (*timedBuff).admitStatusResistance,
	tagTimedShieldAttack:        (*timedBuff).admitShieldAttack,
	tagTimedRecovery:            (*timedBuff).admitRecovery,
	tagTimedHeal:                (*timedBuff).admitFieldHeal,
	tagTimedPulse:               (*timedBuff).admitFieldPulse,
	tagTimedDisguise:            (*timedBuff).admitDisguise,
	tagSkc:                      (*timedBuff).admitDisguiseWord,
	tagStatusThreat:             (*timedBuff).admitDisguiseWord,
	tagTimedOverlap:             (*timedBuff).admitElsewhere,
	tagNbuf:                     (*timedBuff).admitElsewhere,
	tagBbuf:                     (*timedBuff).admitElsewhere,
	tagReqi:                     (*timedBuff).admitElsewhere,
	tagTimedRequireNot:          (*timedBuff).admitElsewhere,
	tagEfr:                      (*timedBuff).admitElsewhere,
	tagTimedIgnoreDefense:       (*timedBuff).admitIgnoreDefense,
	tagGetv:                     (*timedBuff).admitParameter,
	uint32(skillMultiImpactTag): (*timedBuff).admitFieldIgnored,
	tagProgramIgnoredOneWord:    (*timedBuff).admitFieldIgnored,
	tagCbuf:                     (*timedBuff).admitPersistent,
	skillTagSummon:              (*timedBuff).admitHawk,
	tagTimedLink:                (*timedBuff).admitLink,
	tagTimedLinkedThreat:        (*timedBuff).admitLinkedThreat,
	tagTimedLinkPerTarget:       (*timedBuff).admitLinkPerTarget,
	tagTimedLinkedDamage:        (*timedBuff).admitLinkedDamage,
	tagTimedHunt:                (*timedBuff).admitHunt,
	tagTimedLinkedFence:         (*timedBuff).admitLinkedFence,
	tagTimedLinkedScream:        (*timedBuff).admitLinkedScream,
	tagTimedLinkedQuota:         (*timedBuff).admitLinkedQuota,
}

/*
================
compileTimedBuff

The row's effect and whether it moves its recipients; false when any part
of the program is not one this producer knows.
================
*/
func compileTimedBuff(fields []string, row *SkillRow) (effect SkillTimedEffect, movement, ok bool) {
	if !timedBuffEnvelope(fields, row) {
		return effect, false, false
	}
	program, err := CompileSkillProgram(fields)
	if err != nil {
		return effect, false, false
	}
	b := &timedBuff{fields: fields, row: row, program: program, attributes: map[uint32]bool{}}
	b.readShape()
	if !b.admitAreas() || !b.columnsAdmitted() || !b.admitInstructions() || !b.linksAgree() || !b.wordsAgree() {
		return effect, false, false
	}
	b.finish()
	return b.result, b.movement, true
}

/*
================
timedBuffEnvelope

Whether the row is a plain timed cast at all.
================
*/
func timedBuffEnvelope(fields []string, row *SkillRow) bool {
	if len(fields) != timedBuffFields || fields[0] != "1" || fields[8] != "2" && !instantIgnoreDefense(fields) || fields[68] != "3" {
		return false
	}
	return row.ChainNext == 0 && row.Consumption.Pinned && row.ActionCastingTimePinned &&
		row.ActionDurationPinned && row.TimingPinned && row.ReplacementPinned &&
		row.Consumption.HP == 0 && row.Consumption.HPPercent == 0
}

/*
================
timedBuff.readShape

The one targeted shape is Required+Animal+Ally+Party with a range; Self
may join it. Party with or without Ally: a party-only row (Pain Quota) is
held to the caster's party by the server's player check
(action.skillTargetPermission).

Illusion authors a range word with no target. Inferred: it is unread, as
a self buff reaches nobody; a disguise row keeps it.
================
*/
func (b *timedBuff) readShape() {
	fields, gate := b.fields, b.row.CastGate
	b.targeted = fields[timedColumnRange] != "0" && fields[timedColumnTargetRequired] == "1" &&
		fields[timedColumnTargetAnimal] == "1" && fields[timedColumnParty] == "1"
	b.disguise = gate.MschPresent && gate.MschMode == timedDisguiseMode && fields[timedColumnTargetRequired] == "0"
	for i := range b.program.Len() {
		tag := b.program.Instruction(i).Tag
		b.damageLink = b.damageLink || tag == tagTimedLinkedDamage
		b.huntLink = b.huntLink || tag == tagTimedHunt
	}
}

/*
================
timedBuff.admitAreas

The efr words, read before the columns: an area or a field changes which
columns the row may author.
================
*/
func (b *timedBuff) admitAreas() bool {
	for i := range b.program.Len() {
		if op := b.program.Instruction(i); op.Tag == tagEfr && !b.admitArea(op) {
			return false
		}
	}
	return true
}

/*
================
timedBuff.admitArea

A buff field's hostile (8) and handler (0x20) select bits belong to trap
fields, which have their own owner. Port-only, not native: SelectMonster
is the Magic POP summon flowers' slow field, and it stands alone.
================
*/
func (b *timedBuff) admitArea(op SkillInstruction) bool {
	kind, shape, radius, most, reduction, sel := op.Arguments[0], op.Arguments[1], op.Arguments[2], op.Arguments[3], op.Arguments[4], op.Arguments[5]
	if b.result.Area.Present || b.result.Field.Present || b.targeted || shape != efrShapeCircle || radius == 0 || reduction != 0 {
		return false
	}
	area := SkillRecipientArea{Present: true, Radius: radius, MaxTargets: most, Select: sel}
	friendly := sel != 0 && sel&^(SelectCaster|SelectCharacter|SelectParty) == 0
	switch {
	case kind == efrKindArea:
		b.result.Area = area
	case kind == efrKindField && (friendly || sel == SelectMonster):
		b.result.Field = area
	default:
		return false
	}
	return true
}

/*
================
timedBuff.columnsAdmitted
================
*/
func (b *timedBuff) columnsAdmitted() bool {
	for _, col := range timedByteColumns {
		if _, ok := textdataByte(b.fields[col]); !ok {
			return false
		}
	}
	for _, col := range timedZeroColumns {
		if b.fields[col] != "0" && !b.columnAdmitted(col) {
			return false
		}
	}
	return true
}

/*
================
timedBuff.columnAdmitted

The columns a shape may author where the others leave zero.

Mana Switch also names Enemy_M and Enemy_P. Inferred: the link binds two
players (acceptTimedTargetEffect refuses anything else with 0x3006), so
those bytes only widen the server's player check; they are tolerated on a
targeted lkdh row alone. Tag Point and Hunting Point (hntp) name Enemy_P
on the same targeted shape: the mark lands on any player the server
admits.

An area buff's range word is not a target reach, and neither is a
field's column 15. Inferred: the Magic POP flowers author 1000 there
while their reach is the efr radius; every v1.150 field leaves it zero.

The operator Harmony (SKILL_OP_HARMONY_A_01, the /GMSKILL cast) authors
Self on a buff field; the player Harmony does not. A field stands where
its caster stands and its select word already names the caster, so Self
adds no reach. Inferred: the original reads it the same way, or /GMSKILL
could never cast.

A monster field authors the target-required flag the v1.150
monster-targeted rows carry. Port-only, not native: no v1.150 buff field
selects monsters.
================
*/
func (b *timedBuff) columnAdmitted(col int) bool {
	if b.targeted && slices.Contains(timedTargetColumns, col) {
		return true
	}
	switch col {
	case timedColumnEnemyMonster, timedColumnEnemyPlayer:
		return b.targeted && (b.damageLink || b.huntLink)
	case timedColumnRange:
		return b.result.Area.Present || b.disguise
	case timedColumnSelf, timedColumnFieldRange:
		return b.result.Field.Present
	case timedColumnTargetRequired:
		return b.monsterField()
	}
	return false
}

/*
================
timedBuff.monsterField

A buff field that selects monsters carries its status blocks into the
field (the Magic POP slow flower's sl). Port-only, not native: every
v1.150 buff field's blocks are the recipients' own and ride a
scream-mask link instead.
================
*/
func (b *timedBuff) monsterField() bool {
	return b.result.Field.Present && b.result.Field.Select == SelectMonster
}

/*
================
timedBuff.admitInstructions
================
*/
func (b *timedBuff) admitInstructions() bool {
	for i := range b.program.Len() {
		op := b.program.Instruction(i)
		if _, status := abnormal.SourceIndex(op.Tag); status {
			b.statusBlocks++
			continue
		}
		if admit := timedAdmissions[op.Tag]; admit == nil || !admit(b, op) {
			return false
		}
	}
	return true
}

/*
================
timedBuff.selfOnly

Whether the row reaches its caster alone, a field aside.
================
*/
func (b *timedBuff) selfOnly() bool { return !b.targeted && !b.result.Area.Present }

/*
================
timedBuff.statWrites

Whether the row writes a stat a link could not carry.
================
*/
func (b *timedBuff) statWrites() bool {
	return b.blessed() || b.result.Block.Present || b.result.IncomingReduction || len(b.attributes) != 0
}

/*
================
timedBuff.blessed
================
*/
func (b *timedBuff) blessed() bool { return b.result.Strength.Present || b.result.Intellect.Present }

/*
================
timedBuff.wordsAgree

The rules between the row's own words, once its links are settled.
================
*/
func (b *timedBuff) wordsAgree() bool {
	r, timed := &b.result, b.row.EffectDurationMs != 0
	if r.StrengthAddend && !r.Strength.Present || r.IntellectAddend && !r.Intellect.Present ||
		(r.Preemptive.Present || r.Field.Present) && (r.Link.Present || r.Persistent || !timed) {
		return false
	}
	if b.movement && !b.selfMovement() && !b.partyMovement() ||
		b.musicParameters && !b.movement && !r.Preemptive.Present && !r.Link.Mana {
		return false
	}
	// A field's heal and pulse words are its own (port-only, not native).
	if (b.fieldHeal || b.pulseMs != 0) && !r.Field.Present || b.monsterField() && !b.row.Abnormal.Present() {
		return false
	}
	return b.attributesAgree()
}

/*
================
timedBuff.selfMovement

A lane on the caster alone (the Devil's Spirit's Devil skills: dura, dru,
hst3, reqi). The installer writes the lane to the cast's one instance as
it does to each party recipient's, and writes dru beside it from the
row's BuffModifiers. dru is the one attribute the shape takes. No v1.150
row has it, so partyMovement still owns every native row.
================
*/
func (b *timedBuff) selfMovement() bool {
	r := &b.result
	if !b.movement || !b.selfOnly() || r.Field.Present || r.Persistent || r.Link.Present || b.row.EffectDurationMs == 0 {
		return false
	}
	return !b.defense && !r.Block.Present && !b.blessed() &&
		(len(b.attributes) == 0 || len(b.attributes) == 1 && b.attributes[tagTimedDamageRate])
}

/*
================
timedBuff.partyMovement
================
*/
func (b *timedBuff) partyMovement() bool {
	r := &b.result
	party := r.Area.Select == SelectParty || r.Area.Select == SelectParty|SelectCaster
	return !b.targeted && !r.Field.Present && r.Area.Present && party && !r.Persistent && !r.Link.Present &&
		b.row.EffectDurationMs != 0
}

/*
================
timedBuff.attributesAgree
================
*/
func (b *timedBuff) attributesAgree() bool {
	r := &b.result
	if len(b.attributes) == 0 {
		return true
	}
	return b.writesAttribute() && !r.Persistent && !r.Link.Present && (!b.movement || b.selfMovement()) && !b.defense &&
		!r.Block.Present && !b.blessed() && b.row.EffectDurationMs != 0
}

/*
================
timedBuff.writesAttribute
================
*/
func (b *timedBuff) writesAttribute() bool {
	a := &b.result.Attributes
	return a.MaxHP || a.Attack || a.DamagePenalty || a.DamageRate || a.MaxHPPenalty || a.DefensePenalty
}

/*
================
timedBuff.finish

The qualified effect: pinned when it lasts and changes something.
================
*/
func (b *timedBuff) finish() {
	r := &b.result
	if r.Field.Present {
		r.Field.PulseMs = b.pulseMs
	}
	r.Defense, r.Targeted = b.defense, b.targeted
	r.Pinned = b.duration && (b.changesStats() || b.changesCombat())
}

/*
================
timedBuff.changesStats
================
*/
func (b *timedBuff) changesStats() bool {
	r := &b.result
	return b.writesAttribute() || b.defense || b.movement || r.Block.Present || b.blessed() || r.HitRate || r.Parry || r.Range ||
		r.Recovery.Present || r.ShieldAttack.Present || r.IgnoreDefense != 0 ||
		r.Reat.Mask != 0 || r.Real.Mask != 0 || r.Bgra.Mask != 0
}

/*
================
timedBuff.changesCombat
================
*/
func (b *timedBuff) changesCombat() bool {
	r := &b.result
	return r.Link.Present && (r.Link.Threat || r.Link.Mana || r.Link.Hunt || r.Link.Fence || r.Link.Quota || r.Link.Scream) ||
		r.IncomingReduction || r.Hawk.Present || r.Preemptive.Present || r.Disguise || r.DamageReturn.Present || r.DamageToMP ||
		b.fieldHeal || b.monsterField()
}
