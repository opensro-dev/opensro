/*
===========================================================================

skilltimedbuffwords.go - a timed buff's own words

One admission per instruction (timedAdmissions, skilltimedbuff.go): it
checks the words and writes them to the effect, or refuses the row. A
word may be authored once.

===========================================================================
*/

package enterworld

const (
	// timedPenaltyMode is the only mode of pmdg, pmhp and pmdp the server
	// installs.
	timedPenaltyMode = 2
	// timedStatusMasks are the six statuses reat and bgra can name.
	timedStatusMasks = 0x3f
)

/*
================
admitStatBoost
================
*/
func admitStatBoost(boost *SkillStatBoost, op SkillInstruction) bool {
	if boost.Present || op.Count != 2 {
		return false
	}
	*boost = SkillStatBoost{Present: true, Value: op.Arguments[0], CapPercent: op.Arguments[1]}
	return true
}

/*
================
admitStatusMask
================
*/
func admitStatusMask(mask *SkillPassiveReat, op SkillInstruction) bool {
	if mask.Mask != 0 || op.Count != 2 || op.Arguments[0] == 0 || op.Arguments[0]&^timedStatusMasks != 0 {
		return false
	}
	*mask = SkillPassiveReat{Mask: op.Arguments[0], Value: op.Arguments[1]}
	return true
}

/*
================
timedBuff.claimAttribute

An attribute word: once per row, on the caster alone.
================
*/
func (b *timedBuff) claimAttribute(op SkillInstruction) bool {
	if b.attributes[op.Tag] || !b.selfOnly() {
		return false
	}
	b.attributes[op.Tag] = true
	return true
}

/*
================
timedBuff.admitDuration
================
*/
func (b *timedBuff) admitDuration(op SkillInstruction) bool {
	if b.duration || op.Count != 1 {
		return false
	}
	b.duration = true
	return true
}

/*
================
timedBuff.admitDefense
================
*/
func (b *timedBuff) admitDefense(op SkillInstruction) bool {
	if b.defense || op.Count != 3 {
		return false
	}
	b.defense = true
	b.result.Physical, b.result.Magical, b.result.CapPercent = op.Arguments[0], op.Arguments[1], op.Arguments[2]
	return true
}

/*
================
timedBuff.admitMovement
================
*/
func (b *timedBuff) admitMovement(op SkillInstruction) bool {
	if b.movement || op.Count != 1 || op.Arguments[0] == 0 || !b.row.MovementModifier.Present ||
		op.Arguments[0] != b.row.MovementModifier.Percent {
		return false
	}
	b.movement = true
	return true
}

/*
================
timedBuff.admitBlock
================
*/
func (b *timedBuff) admitBlock(op SkillInstruction) bool {
	if b.result.Block.Present || op.Count != 2 || op.Arguments[1] > maxBlockRatePercent {
		return false
	}
	b.result.Block = SkillBlockBoost{Present: true, Mask: normalizeLaneMask(op.Arguments[0]), Value: op.Arguments[1]}
	return true
}

/*
================
timedBuff.admitStrength
================
*/
func (b *timedBuff) admitStrength(op SkillInstruction) bool {
	return admitStatBoost(&b.result.Strength, op)
}

/*
================
timedBuff.admitIntellect
================
*/
func (b *timedBuff) admitIntellect(op SkillInstruction) bool {
	return admitStatBoost(&b.result.Intellect, op)
}

/*
================
timedBuff.admitMaxHP
================
*/
func (b *timedBuff) admitMaxHP(op SkillInstruction) bool {
	if !b.claimAttribute(op) {
		return false
	}
	a := &b.result.Attributes
	a.MaxHP, a.HPFlat, a.HPPercent = true, op.Arguments[0], op.Arguments[1]
	return true
}

/*
================
timedBuff.admitAttack
================
*/
func (b *timedBuff) admitAttack(op SkillInstruction) bool {
	if !b.claimAttribute(op) {
		return false
	}
	a := &b.result.Attributes
	a.Attack, a.PhysicalAttack, a.MagicalAttack = true, op.Arguments[0], op.Arguments[1]
	return true
}

/*
================
timedBuff.admitDamagePenalty
================
*/
func (b *timedBuff) admitDamagePenalty(op SkillInstruction) bool {
	if !b.claimAttribute(op) || op.Arguments[3] != timedPenaltyMode || op.Arguments[0] != b.row.EffectDurationMs ||
		op.Arguments[1] > 100 || op.Arguments[2] > 100 {
		return false
	}
	a := &b.result.Attributes
	a.DamagePenalty, a.PhysicalPenalty, a.MagicalPenalty = true, op.Arguments[1], op.Arguments[2]
	return true
}

/*
================
timedBuff.admitDamageRate
================
*/
func (b *timedBuff) admitDamageRate(op SkillInstruction) bool {
	if !b.claimAttribute(op) || op.Count != 2 || !b.row.BuffModifiers.Dru ||
		b.row.BuffModifiers.DruWords != [2]uint32{op.Arguments[0], op.Arguments[1]} {
		return false
	}
	b.result.Attributes.DamageRate = true
	return true
}

/*
================
timedBuff.admitMaxHPPenalty

pmhp has pmdg's four-word shape: duration, two words, mode 2.
The client (8DCF61) reads the third word as the percentage; 100 marks a
deferred cancellation this owner does not port. The second word is zero
in every v1.150 row and stays refused otherwise, since its lane is
unproven.
================
*/
func (b *timedBuff) admitMaxHPPenalty(op SkillInstruction) bool {
	if !b.claimAttribute(op) || op.Count != 4 || op.Arguments[0] != b.row.EffectDurationMs || op.Arguments[1] != 0 ||
		op.Arguments[2] == 0 || op.Arguments[2] >= 100 || op.Arguments[3] != timedPenaltyMode {
		return false
	}
	b.result.Attributes.MaxHPPenalty, b.result.Attributes.HPPenaltyPercent = true, op.Arguments[2]
	return true
}

/*
================
timedBuff.admitDefensePenalty

The server installs only mode 2, as pmdg and pmhp.
================
*/
func (b *timedBuff) admitDefensePenalty(op SkillInstruction) bool {
	if !b.claimAttribute(op) || op.Count != 4 || op.Arguments[0] != b.row.EffectDurationMs || op.Arguments[3] != timedPenaltyMode ||
		op.Arguments[1] > 100 || op.Arguments[2] > 100 || op.Arguments[1] == 0 && op.Arguments[2] == 0 {
		return false
	}
	a := &b.result.Attributes
	a.DefensePenalty, a.PhysicalDefensePenalty, a.MagicalDefensePenalty = true, op.Arguments[1], op.Arguments[2]
	return true
}

/*
================
timedBuff.admitThreat

The server consumes tnt2 only when producing a target hit. A self buff
has no hostile target result; its installer does not install tnt2 as
tant's independent keeper contribution.
================
*/
func (b *timedBuff) admitThreat(op SkillInstruction) bool {
	return b.claimAttribute(op) && op.Arguments[0] == 0
}

/*
================
timedBuff.admitDamageToMP
================
*/
func (b *timedBuff) admitDamageToMP(op SkillInstruction) bool {
	if b.result.DamageToMP || op.Count != 1 || op.Arguments[0] > maxDamageToMPPercent {
		return false
	}
	b.result.DamageToMP, b.result.DamageToMPPercent = true, op.Arguments[0]
	return true
}

/*
================
timedBuff.admitIncomingReduction

odar is installed from BuffModifiers for every recipient; the program
only has to agree with that projection.
================
*/
func (b *timedBuff) admitIncomingReduction(op SkillInstruction) bool {
	if b.result.IncomingReduction || op.Count != 2 || !b.row.BuffModifiers.Odar || op.Arguments[1] != b.row.BuffModifiers.OdarWord {
		return false
	}
	b.result.IncomingReduction = true
	return true
}

/*
================
timedBuff.admitHitRate

hr {flat, rate}: the installer writes the hit-rate keeper (0xB).
================
*/
func (b *timedBuff) admitHitRate(op SkillInstruction) bool {
	if b.result.HitRate || op.Count != 2 || !b.selfOnly() || !b.row.BuffModifiers.Hr ||
		op.Arguments[0] != b.row.BuffModifiers.HrFlat || op.Arguments[1] != b.row.BuffModifiers.HrRate {
		return false
	}
	b.result.HitRate = true
	return true
}

/*
================
timedBuff.admitParry

er {flat, rate}: the installer writes the parry keeper (9).
================
*/
func (b *timedBuff) admitParry(op SkillInstruction) bool {
	if b.result.Parry || op.Count != 2 || !b.selfOnly() || !b.row.BuffModifiers.Er ||
		op.Arguments[0] != b.row.BuffModifiers.ErFlat || op.Arguments[1] != b.row.BuffModifiers.ErRate {
		return false
	}
	b.result.Parry = true
	return true
}

/*
================
timedBuff.admitRange

ru {distance}: the installer adds to the attack-range keeper (0x21), the
reach of a skill without its own range.
================
*/
func (b *timedBuff) admitRange(op SkillInstruction) bool {
	if b.result.Range || op.Count != 1 || !b.selfOnly() || !b.row.BuffModifiers.Ru || op.Arguments[0] != b.row.BuffModifiers.RuRate {
		return false
	}
	b.result.Range = true
	return true
}

/*
================
timedBuff.admitDamageReturn

A party Soul Return (efr) installs the rule on every member it selects,
as the installer does any recipient block; a targeted row authors none.
================
*/
func (b *timedBuff) admitDamageReturn(op SkillInstruction) bool {
	rule, ok := parseDamageReturn(op)
	if b.result.DamageReturn.Present || !ok || b.targeted || b.result.Link.Present {
		return false
	}
	b.result.DamageReturn = rule
	return true
}

/*
================
timedBuff.admitPreemptive

A self-only guard: the protection is the owner's, so it never rides a
target, an area or a link.
================
*/
func (b *timedBuff) admitPreemptive(op SkillInstruction) bool {
	if b.result.Preemptive.Present || op.Count != 2 || op.Arguments[0] == 0 || !b.selfOnly() {
		return false
	}
	b.result.Preemptive = SkillPreemptiveGuard{Present: true, Mask: op.Arguments[0], Level: op.Arguments[1]}
	return true
}

/*
================
timedBuff.admitStatusReduction
================
*/
func (b *timedBuff) admitStatusReduction(op SkillInstruction) bool {
	return admitStatusMask(&b.result.Reat, op)
}

/*
================
timedBuff.admitElementResistance
================
*/
func (b *timedBuff) admitElementResistance(op SkillInstruction) bool {
	return admitStatusMask(&b.result.Bgra, op)
}

/*
================
timedBuff.admitStatusResistance
================
*/
func (b *timedBuff) admitStatusResistance(op SkillInstruction) bool {
	if b.result.Real.Mask != 0 || op.Count != 3 || op.Arguments[0] == 0 {
		return false
	}
	b.result.Real = SkillPassiveReal{Mask: op.Arguments[0], Flat: op.Arguments[1], Grade: op.Arguments[2]}
	return true
}

/*
================
timedBuff.admitShieldAttack

A self buff: the shield read is the recipient's own.
================
*/
func (b *timedBuff) admitShieldAttack(op SkillInstruction) bool {
	if b.result.ShieldAttack.Present || op.Count != 2 || !b.selfOnly() || b.result.Field.Present ||
		op.Arguments[0] == 0 && op.Arguments[1] == 0 {
		return false
	}
	b.result.ShieldAttack = SkillShieldAttack{Present: true, DefensePercent: op.Arguments[0], AttackPercent: op.Arguments[1]}
	return true
}

/*
================
timedBuff.admitRecovery

irgc {HP %, MP %}: the server adds both to the recovery parameters 25 and
26 on the percent channel.
================
*/
func (b *timedBuff) admitRecovery(op SkillInstruction) bool {
	if b.result.Recovery.Present || op.Count != 2 {
		return false
	}
	b.result.Recovery = SkillRecoveryRates{Present: true, HP: op.Arguments[0], MP: op.Arguments[1]}
	return true
}

/*
================
timedBuff.admitFieldHeal

heal {HP, HP%, MP, MP%} on a field: the field's own pulse heals each
recipient in it. Port-only, not native: no v1.150 field authors heal, and
a non-field heal keeps its own Recovery producer.
================
*/
func (b *timedBuff) admitFieldHeal(op SkillInstruction) bool {
	heal := b.row.Heal
	if b.fieldHeal || op.Count != 4 || !heal.Present || op.Arguments[0] != heal.HP || op.Arguments[1] != heal.HPPercent ||
		op.Arguments[2] != heal.MP || op.Arguments[3] != heal.MPPercent {
		return false
	}
	b.fieldHeal = true
	return true
}

/*
================
timedBuff.admitFieldPulse

puls {ms} on a field: its pulse period. Port-only, not native for a buff
field (the Magic POP life flower authors it).
================
*/
func (b *timedBuff) admitFieldPulse(op SkillInstruction) bool {
	if b.pulseMs != 0 || op.Count != 1 || op.Arguments[0] == 0 {
		return false
	}
	b.pulseMs = op.Arguments[0]
	return true
}

/*
================
timedBuff.admitDisguise

The transform gate admits the cast (action.mschRefusal); nothing installs.
================
*/
func (b *timedBuff) admitDisguise(op SkillInstruction) bool {
	if !b.disguise || op.Arguments[0] != timedDisguiseMode {
		return false
	}
	b.result.Disguise = true
	return true
}

/*
================
timedBuff.admitDisguiseWord

Words only a disguise carries. skc's event mask is the replacement's
(skillreplacement.go); Illusion's 2 ends it on the caster's next cast.
tant (+3C8) is read only into a hit record's aggression; a self buff's
one record is the caster's own, which holds no hostility ledger. Inferred
inert on a disguise.
================
*/
func (b *timedBuff) admitDisguiseWord(op SkillInstruction) bool {
	return b.disguise
}

/*
================
timedBuff.admitElsewhere

Words with another owner: ovl2 is the replacement descriptor's
casting-state word; nbuf and bbuf, the cancellation policy and secondary
board, are already projected; the equipment gate admits reqi and its
re-check runs on equipment change; admitAreas has read efr.
================
*/
func (b *timedBuff) admitElsewhere(op SkillInstruction) bool {
	return true
}

/*
================
timedBuff.admitIgnoreDefense

msid {percent} on the caster alone: the installer's one flat write needs
no recipient rule.
================
*/
func (b *timedBuff) admitIgnoreDefense(op SkillInstruction) bool {
	if b.result.IgnoreDefense != 0 || op.Count != 1 || op.Arguments[0] == 0 ||
		op.Arguments[0] > maxIgnoreDefensePercent || !b.selfOnly() {
		return false
	}
	b.result.IgnoreDefense = op.Arguments[0]
	return true
}

/*
================
timedBuff.admitParameter

The server applies BDMD to the prepared cost. MUER is indexed, but its
persistent handler reads it only when creating an efr-kind-2 aura; the
kind-1 March selection keeps its authored radius. The prepared cost
already applies WIMD (noteParameterIndex).
================
*/
func (b *timedBuff) admitParameter(op SkillInstruction) bool {
	switch op.Arguments[0] {
	case parameterBardMP, parameterMusicArea:
		b.musicParameters = true
	case parameterWizardMP:
	case parameterBlessingPhysical:
		b.result.PhysicalAddend = true
	case parameterBlessingMagical:
		b.result.MagicalAddend = true
	case parameterBlessingStrength:
		b.result.StrengthAddend = true
	case parameterBlessingIntellect:
		b.result.IntellectAddend = true
	default:
		return false
	}
	return true
}

/*
================
timedBuff.admitFieldIgnored

Port-only, not native: the Magic POP flowers author mc (the multi-impact
tag) and tmc, whose meanings this port does not know. On a field both are
accepted and ignored; elsewhere the row keeps its own refusal.
================
*/
func (b *timedBuff) admitFieldIgnored(op SkillInstruction) bool {
	return b.result.Field.Present
}

/*
================
timedBuff.admitPersistent

cbuf + dura enters the owner timed-job path.
================
*/
func (b *timedBuff) admitPersistent(op SkillInstruction) bool {
	b.result.Persistent = true
	return true
}

/*
================
timedBuff.admitHawk

The hawk follows its caster alone (summ on a self buff).
================
*/
func (b *timedBuff) admitHawk(op SkillInstruction) bool {
	if b.result.Hawk.Present || op.Count != 5 || !b.selfOnly() || op.Arguments[2] == 0 ||
		op.Arguments[3] == 0 && op.Arguments[4] == 0 {
		return false
	}
	b.result.Hawk = SkillSummonedHawk{Present: true, IntervalMs: op.Arguments[2], Physical: op.Arguments[3], Magical: op.Arguments[4]}
	return true
}
