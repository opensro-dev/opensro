/*
===========================================================================

skilltimedeffect.go - compiling a timed buff program and its execution routes

Defense, stat blessings and party movement share the native persistent-skill
handler. Admission consumes the whole program before enabling any modifier.
Ordinary casts and item-owned timed jobs share effect descriptors and lifecycle.

===========================================================================
*/

package enterworld

const (
	tagTimedHaste       = 0x68737465
	tagTimedOverride    = 0x68737432
	tagTimedIndependent = 0x68737433
	tagTimedDefense     = 0x64656670
	tagTimedBlock       = 0x6272

	// maxBlockRatePercent is the admission ceiling for a br value, timed or
	// passive: a percent of the whole block chance. Every shipped br is
	// within it (passives 2..10).
	maxBlockRatePercent   = 100
	tagTimedStrength      = 0x73747269
	tagTimedIntellect     = 0x696e7469
	tagTimedLink          = 0x6c6e6b73
	tagTimedLinkedThreat  = 0x6c6b6167
	tagTimedLinkPerTarget = 0x6c6b7332
	tagTimedLinkedDamage  = 0x6c6b6468
	// tagTimedHunt is hntp (+0x48C, no words): the link's recipient is
	// tracked for its source (the server's skill engagement).
	tagTimedHunt         = 0x686e7470
	tagTimedLinkedFence  = 0x6c6b6472 // lkdr
	tagTimedLinkedQuota  = 0x6c6b6464 // lkdd
	tagTimedLinkedScream = 0x61626e62 // abnb
	// tagTimedDisguise is msch (+0x4A4). Word 0 mode 3 is the reference
	// disguise (Illusion): the server's effect application's mode
	// switch has no server work for it, and the client redresses
	// the caster per viewer (appearance-lookup.ts).
	tagTimedDisguise           = 0x6d736368
	timedDisguiseMode          = 3
	tagTimedRequireNot         = 0x7265716e
	tagTimedMaxHP              = 0x687069
	tagTimedAttack             = 0x61706175
	tagTimedDamagePenalty      = 0x706d6467
	tagTimedThreat             = 0x746e7432
	tagTimedDamageRate         = 0x647275
	tagTimedMaxHPPenalty       = 0x706d6870
	tagTimedDefensePenalty     = 0x706d6470
	tagTimedDamageToMP         = 0x64676d70
	maxDamageToMPPercent       = 100
	tagTimedIncomingReduction  = 0x6f646172
	tagDamageReturn            = 0x646d6772
	tagTimedOverlap            = 0x6f766c32
	tagTimedPreemptive         = 0x706f6c61
	tagTimedStatusReduction    = 0x72656174 // reat
	tagTimedStatusResistance   = 0x7265616c // real
	tagTimedElementResistance  = 0x62677261 // bgra
	tagTimedRecovery           = 0x69726763 // irgc
	tagTimedShieldAttack       = 0x73706461 // spda
	tagTimedIgnoreDefense      = 0x6d736964 // msid
	tagTimedHeal               = 0x6865616c // heal
	tagTimedPulse              = 0x70756c73 // puls
	maxIgnoreDefensePercent    = 100
	efrKindArea                = 1
	efrKindField               = 3
	efrShapeCircle             = 1
	parameterWizardMP          = 0x57494d44
	parameterBardMP            = 0x42444d44
	parameterMusicArea         = 0x4d554552
	parameterBlessingPhysical  = 0x484c4250
	parameterBlessingMagical   = 0x484c534d
	parameterBlessingStrength  = 0x484c4653
	parameterBlessingIntellect = 0x484c4d49
)

// The hr, ru and summ instruction tags (big-endian ASCII, as the program
// stores them).
const (
	skillTagHitRate = 0x6872
	skillTagParry   = 0x6572 // er
	skillTagRange   = 0x7275
	skillTagSummon  = 0x73756d6d
)

/*
================
parseSkillTimedEffect

Offer the row to each specific producer, then to the general timed buff
(skilltimedbuff.go). A movement descriptor is enabled only after its
complete producer succeeds, never from hste alone.
================
*/
func parseSkillTimedEffect(fields []string, row *SkillRow) {
	if forced := compileForcedTarget(fields, *row); forced.Pinned {
		row.TimedEffect = forced
		return
	}
	if item, ok := compileTimedItemEffect(fields, *row); ok {
		row.TimedEffect = item
		if row.MovementModifier.Present {
			row.MovementModifier.Supported = true
		}
		return
	}
	if periodic := compileSkillPeriodicEffect(fields, *row); periodic.Pinned {
		row.TimedEffect = SkillTimedEffect{Periodic: periodic}
		return
	}
	if pulse, ok := compileSkillPulseArea(fields, *row); ok {
		row.TimedEffect = SkillTimedEffect{PulseArea: pulse, Pinned: true}
		return
	}
	if taunt, ok := compileSummonFlowerTaunt(fields, *row); ok {
		row.TimedEffect = taunt
		return
	}
	result, movement, ok := compileTimedBuff(fields, row)
	if !ok {
		return
	}
	row.TimedEffect = result
	if result.Pinned && movement {
		row.MovementModifier.Supported = true
	}
}

/*
================
instantSelfBuff

Whether an instant row (activity 1, column 8) is a Monster Defence Ignore
program (dura, msid and reqi) or the block socket stone's (dura and br,
#3911) and nothing else. The buff compiler takes
activity 2 alone; these instant shapes join it, because their effect is a
self buff like any other and the instant activity only skips the cast
animation. Every other instant row keeps its own producer (imbues,
coatings, item programs).
================
*/
func instantSelfBuff(fields []string) bool {
	if fields[8] != "1" {
		return false
	}
	program, err := CompileSkillProgram(fields)
	if err != nil {
		return false
	}
	buff := false
	for i := 0; i < program.Len(); i++ {
		switch program.Instruction(i).Tag {
		case tagTimedIgnoreDefense, tagTimedBlock:
			buff = true
		case tagDura, tagReqi:
		default:
			return false
		}
	}
	return buff
}

/*
================
TimedJobExecutable

Require a complete producer, not cbuf presence alone. Ordinary party buffs do
not survive logout through the timed-item-job protocol.
================
*/
func (row SkillRow) TimedJobExecutable() bool {
	return row.MovementModifier.Supported && row.MovementModifier.Persistent ||
		row.TimedEffect.Pinned && row.TimedEffect.Persistent ||
		row.Concealment.Pinned && row.Concealment.Persistent
}
