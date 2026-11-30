/*
===========================================================================

skilltimedeffect.go - complete timed buff programs and their execution routes

Defense, stat blessings and party movement share the native persistent-skill
handler. Admission consumes the whole program before enabling any modifier.
Ordinary casts and item-owned timed jobs share effect descriptors and lifecycle.

===========================================================================
*/

package enterworld

import "opensro.online/server/internal/game/abnormal"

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

/*
================
SkillTimedEffect

An entire category-three program. The server's persistent handler owns
preparation and release; its installer installs recipient modifiers.
Area instances have independent lifetimes.
================
*/
type SkillTimedEffect struct {
	DamageToMP        bool // dgmp installs the damage processor's single recipient instance.
	DamageToMPPercent uint32
	ForcedTarget      bool // hitm: recipient may target only its caster.
	// Periodic has a separate execution contract from friendly timed buffs.
	Periodic SkillPeriodicEffect
	// ItemProgram marks an item-owned timed job (compileTimedItemEffect).
	ItemProgram               bool
	HP, MP, Evasion, Accuracy SkillFlatRate
	Recovery                  SkillRecoveryRates
	GoldDropPercent           uint32
	// Reat and Real are a buff's reat and real, the blocks the resistance
	// passives (Protection) author: the server installs a buff's reat on the
	// keeper as it does a learned passive's, and real files
	// its resistance under the instance's execution context, so
	// both last as long as the instance. Holy Word / Holy Spell and Poison
	// Circle / Vein Circle carry them.
	Reat SkillPassiveReat
	Real SkillPassiveReal
	// Bgra is Fire Shield's block (+0x2F8): the same mask and value shape as
	// reat, written to the element resistances 0x1B+i instead.
	Bgra       SkillPassiveReat
	Pinned     bool
	Persistent bool
	// IncomingReduction marks an admitted odar block (Earth Barrier).
	IncomingReduction bool
	// Hawk is summ (+0x308): the attacking hawk of Black and Light Hawk
	// Summon (SkillSummonedHawk).
	Hawk SkillSummonedHawk
	// Disguise is msch 3 (Illusion): the instance is the whole effect; the
	// client draws the caster as another character while it lives.
	Disguise bool
	// HitRate and Range mark an admitted hr block (White Hawk Summon) and
	// ru block (Demon Soul Arrow): like odar, the server installs both from the
	// row's BuffModifiers, so the program only has to agree with them.
	HitRate, Range bool
	// Parry marks an admitted er block (Concentration, #508).
	Parry bool
	// ShieldAttack is spda (+0x264, Flying Heaven Art): percents of the
	// shield's own defense moved from defense to attack (combat/shieldattack.go).
	ShieldAttack                  SkillShieldAttack
	Physical, Magical, CapPercent uint32
	// Targeted rows (Warrior guards, Cleric blessings) install on a player
	// within column 21's range instead of the caster.
	Targeted bool
	// Area is an efr kind 1 selection. Each selected actor gets an instance;
	// select 4/5 uses the party selector, other masks use around-source.
	Area SkillRecipientArea
	// Field is efr kind 3 (+0x294): the cast plants a skill object that
	// hands each recipient standing in it an instance and retires it when
	// the recipient leaves (skillfield.go). Harmony
	// therapy. Select takes bits 1 (owner), 2 (non-hostile others) and
	// 4 (party).
	Field SkillRecipientArea
	// PhysicalAddend and MagicalAddend are getv HLBP / HLSM: the caster's
	// value joins the recipient's defp (HLBP wins when both appear).
	PhysicalAddend, MagicalAddend bool
	// Strength and Intellect are stri (+0x3F0) and inti (+0x3F4): the server
	// adds {value + context addend} to parameter 1 / 2, capped at cap
	// percent of the recipient's current value when the cap is nonzero.
	Strength, Intellect SkillStatBoost
	// StrengthAddend and IntellectAddend are getv HLFS / HLMI: the caster's
	// value rides context +2C / +30.
	StrengthAddend, IntellectAddend bool
	// Link is lnks (+0x370): the cast installs a source half on the caster
	// and the recipient half on the target (the persistent cast).
	Link SkillEffectLink
	// Defense marks a defp block; Block is br (+0x278) {lane mask, value}:
	// the flat block-rate bonus the installer installs.
	Defense    bool
	Block      SkillBlockBoost
	Attributes SkillAttributeBoost
	// Preemptive is pola (Noise): while the effect lasts, the monsters it
	// names do not acquire its owner first.
	Preemptive SkillPreemptiveGuard
	// DamageReturn is dmgr on a buff (+0x208, the Warlock's Soul Return):
	// the recipient strikes back at whoever damages it.
	DamageReturn SkillDamageReturn
	// PulseArea is the Warlock's Soul Chaos: the instance strikes the
	// enemies around its owner every period (skillpulsearea.go).
	PulseArea SkillPulseArea
	// IgnoreDefense is msid's one word (+0x4C4): the percent chance an
	// attack ignores a monster's defence, which the v1.188 server's buff
	// installer writes flat to parameter 0xBC.
	// No v1.150 row carries msid; the Devil's Spirit's Monster Defence
	// Ignore rows do (port-only, behind SRO_NASRUN).
	IgnoreDefense uint32
}

/*
================
SkillDamageReturn

dmgr {chance, physical %, magical %, range} (+0x204 on a passive, +0x208
on a buff). The server's damage-effect processing runs on the
defender of every hit its hit-outcome calculation resolves: an
attacker within range (range > distance) takes back, with chance percent,
trunc(physical% of the hit's physical lane) + trunc(magical% of its
magical lane). The defender's own damage is not reduced.
================
*/
type SkillDamageReturn struct {
	Present                          bool
	Chance, Physical, Magical, Range uint32
}

/*
================
parseDamageReturn

One dmgr block: four words, a chance, a range and at least one lane.
================
*/
func parseDamageReturn(op SkillInstruction) (SkillDamageReturn, bool) {
	if op.Count != 4 || op.Arguments[0] == 0 || op.Arguments[3] == 0 || op.Arguments[1] == 0 && op.Arguments[2] == 0 {
		return SkillDamageReturn{}, false
	}
	return SkillDamageReturn{Present: true, Chance: op.Arguments[0], Physical: op.Arguments[1],
		Magical: op.Arguments[2], Range: op.Arguments[3]}, true
}

/*
================
SkillShieldAttack

spda {defense percent, attack percent}, both of the equipped shield's
physical defense (the server's installer).
================
*/
type SkillShieldAttack struct {
	Present                       bool
	DefensePercent, AttackPercent uint32
}

/*
================
SkillPreemptiveGuard

pola {grade mask, level}, the "Preemptive attack prevention (lv word 1)"
row of the client tooltip (CSkillParameters_AppendLocalizedTooltip). Inferred from the protection
branch of the server's monster hostility evaluation, whose target carries a
mask and a level: a regular monster (type word 0x8C6) whose grade bit
(normal 1, champion 2, unique 4, elite 8) is in Mask and whose level does
not exceed Level does not choose the protected player. Every v1.150 row
authors mask 1 (normal grade only) and a level that grows with the tier
(30 .. 100); the client prints that word as a level, not a percentage.
================
*/
type SkillPreemptiveGuard struct {
	Present     bool
	Mask, Level uint32
}

/*
================
SkillAttributeBoost

The buff installer installs these keeper contributions for the descriptor's lifetime.
pmdg mode two is an outgoing-damage multiplier, not an abnormal status.
================
*/
type SkillAttributeBoost struct {
	MaxHP, Attack, DamagePenalty    bool
	HPFlat, HPPercent               uint32
	PhysicalAttack, MagicalAttack   uint32
	PhysicalPenalty, MagicalPenalty uint32
	// DamageRate is dru: the installer installs it from BuffModifiers for every
	// effect, so the program only has to be admitted. MaxHPPenalty is pmhp.
	DamageRate, MaxHPPenalty bool
	HPPenaltyPercent         uint32
	// DefensePenalty is pmdp {duration, physical %, magical %, mode 2}:
	// the installer lowers physical and magical defense
	// (parameters 5 and 6) by those percents on channel 1 (the Rogue's
	// Mad Bow and Dagger Up).
	DefensePenalty                                bool
	PhysicalDefensePenalty, MagicalDefensePenalty uint32
}

/*
================
SkillBlockBoost

One br block with its physical/magical lane mask normalized.
================
*/
type SkillBlockBoost struct {
	Present     bool
	Mask, Value uint32
}

/*
================
SkillRecoveryRates

irgc contains separate HP and MP percentage additions. The recovery tick
supplies the standing or sitting base through the same parameter keeper.
================
*/
type SkillRecoveryRates struct {
	Present bool
	HP, MP  uint32
}

/*
================
SkillStatBoost

One stri or inti block, including the recipient-relative cap.
================
*/
type SkillStatBoost struct {
	Present           bool
	Value, CapPercent uint32
}

/*
================
SkillEffectLink

lnks {group, max distance, max outgoing, board}. A zero board word hides the
source half from the caster's board; both halves still exist on the server.
Threat is lkag {percent, 0}: the share of the recipient's aggression that
the linked-threat split (combat.SplitLinkedThreat) hands to the link source.

Mana is lkdh {HP percent, MP percent, cap} (the Bard's Mana Switch): the
MP share of each hit the recipient deals, at most cap per hit, goes to
the source. Inferred from the three words (0, 50, 305..1596 on every
tier) and the description ("When the target damages an enemy, some part
of the damage will be converted to mana and your MP will be recovered"):
word 1 is the MP percent, word 2 the per-hit ceiling, which grows with
the tier, and word 0, by symmetry with dmgt, an HP share no row authors.
PerTarget is lks2, which makes lnks' outgoing count per recipient
(skillperiodic.go).
================
*/
type SkillEffectLink struct {
	Present                             bool
	Group, MaxDistance, MaxOutgoing     uint32
	Board                               uint32
	Threat                              bool
	ThreatPercent                       uint32
	PerTarget                           bool
	Mana                                bool
	ManaHPPercent, ManaPercent, ManaCap uint32
	// Hunt is hntp: while the link lives, the server's skill engagement attaches the recipient's
	// action records to a task of the source, so the source keeps receiving the recipient's position
	// (Tag Point, Hunting Point).
	Hunt bool
	// Fence is lkdr {mask, percent, max hits} (+0x478, the Warrior's
	// Physical / Magical Fence): the fence moves percent of the recipient's
	// physical and/or magical damage lanes to the link source. FenceMask
	// holds the loader's fix-up (linkFenceMask). A zero max hits never
	// retires the link; every shipped row authors 0.
	Fence                   bool
	FenceMask, FencePercent uint32
	FenceMaxHits            uint32
	// Quota is lkdd {percent} (+0x480, Pain Quota): the quota keeps
	// 100 - percent of the recipient's hit and divides the rest among
	// its party members within linkQuotaRange.
	Quota        bool
	QuotaPercent uint32
	// Scream is abnb {range} (+0x41C, Scream Mask): the scream rolls the row's
	// status blocks on an attacker that hits the recipient from strictly
	// inside ScreamRange.
	Scream      bool
	ScreamRange uint32
}

/*
================
linkFenceMask

The server's parameter index completes lkdr word 0 as it
indexes it: a lane value (4 physical, 8 magical, 12 both) gains both share
bits (|1|2), and a share value (1, 2, 3) gains both lanes (|4|8). The fence
moves a lane only when its lane bit and a share bit are both set.
================
*/
func linkFenceMask(word uint32) uint32 {
	switch word {
	case 4, 8, 12:
		return word | 1 | 2
	case 1, 2, 3:
		return word | 4 | 8
	}
	return word
}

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
SkillSummonedHawk

summ {duration, word1, interval, physical, magical} (+0x308, 5 words). While
its buff runs, the server's skill engagement keeps a periodic-damage
record on the caster; every attack the caster makes aims it at that target,
and its periodic-damage processing strikes once per interval while the
caster attacked within the last interval. The physical and magical words
are the strike's flat bases. Word 1 (10 on every row) has
no reader in the periodic strike.
================
*/
type SkillSummonedHawk struct {
	Present           bool
	IntervalMs        uint32
	Physical, Magical uint32
}

/*
================
parseSkillTimedEffect

Qualify the envelope and every instruction together. A movement descriptor is
enabled only after this complete producer succeeds, never from hste alone.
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
	if len(fields) != 118 || fields[0] != "1" || fields[8] != "2" && !instantIgnoreDefense(fields) || fields[68] != "3" ||
		row.ChainNext != 0 || !row.Consumption.Pinned || !row.ActionCastingTimePinned ||
		!row.ActionDurationPinned || !row.TimingPinned || !row.ReplacementPinned ||
		row.Consumption.HP != 0 || row.Consumption.HPPercent != 0 {
		return
	}
	// Other selection, projectile, repeat and periodic producers have their
	// own contracts. None may be erased to manufacture a self-only program.
	// The one targeted shape is Required+Animal+Ally+Party with a range.
	// Self (column 26) may join it.
	// Party (28) with or without Ally (27): a party-only row (Pain Quota) is
	// held to the caster's party by the server's player check (action.skillTargetPermission).
	targeted := fields[21] != "0" && fields[22] == "1" && fields[23] == "1" && fields[28] == "1"
	// Illusion authors a range word (column 21) with no target. Inferred:
	// it is unread, as a self buff reaches nobody; a disguise row keeps it.
	disguise := row.CastGate.MschPresent && row.CastGate.MschMode == timedDisguiseMode && fields[22] == "0"
	var result SkillTimedEffect
	program, err := CompileSkillProgram(fields)
	if err != nil {
		return
	}
	// Mana Switch also names Enemy_M and Enemy_P (columns 29, 30). Inferred:
	// the link binds two players (acceptTimedTargetEffect refuses anything
	// else with 0x3006), so those bytes only widen the server's player check;
	// they are tolerated on a targeted lkdh row alone.
	// Tag Point and Hunting Point (hntp) name Enemy_P (column 30) on the
	// same targeted shape: the mark lands on any player the server admits.
	damageLink, huntLink := false, false
	for i := 0; i < program.Len(); i++ {
		damageLink = damageLink || program.Instruction(i).Tag == tagTimedLinkedDamage
		huntLink = huntLink || program.Instruction(i).Tag == tagTimedHunt
	}
	for i := 0; i < program.Len(); i++ {
		if op := program.Instruction(i); op.Tag == tagEfr {
			kind, shape, radius, most, reduction, sel := op.Arguments[0], op.Arguments[1], op.Arguments[2], op.Arguments[3], op.Arguments[4], op.Arguments[5]
			if result.Area.Present || result.Field.Present || targeted || shape != efrShapeCircle || radius == 0 || reduction != 0 {
				return
			}
			area := SkillRecipientArea{Present: true, Radius: radius, MaxTargets: most, Select: sel}
			switch {
			case kind == efrKindArea:
				result.Area = area
			case kind == efrKindField && sel != 0 &&
				(sel&^(SelectCaster|SelectCharacter|SelectParty) == 0 || sel == SelectMonster):
				// A buff field: the hostile (8) and handler (0x20) bits
				// belong to trap fields, which have their own owner.
				// Port-only, not native: SelectMonster is the Magic POP
				// summon flowers' slow field, and it stands alone.
				result.Field = area
			default:
				return
			}
		}
	}
	// Column 19 (continueBasicAttackColumn) is not among them: it only says
	// whether the basic attack resumes after the cast. The bow buffs (White
	// Hawk Summon, Demon Soul Arrow) author 2, which the server does not resume.
	if _, ok := textdataByte(fields[continueBasicAttackColumn]); !ok {
		return
	}
	for _, col := range []int{15, 16, 17, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 56} {
		if targeted && (col == 21 || col == 22 || col == 23 || col == 26 || col == 27 || col == 28) {
			continue
		}
		if targeted && (damageLink || huntLink) && (col == 29 || col == 30) {
			continue
		}
		if (result.Area.Present || disguise) && col == 21 {
			continue // an area buff's range word is not a target reach
		}
		// The operator Harmony (SKILL_OP_HARMONY_A_01, the /GMSKILL cast)
		// authors Self (column 26) on a buff field; the player Harmony does
		// not. A field stands where its caster stands and its select word
		// already names the caster, so Self adds no reach. Inferred: the
		// original reads it the same way, or /GMSKILL could never cast.
		if result.Field.Present && col == 26 {
			continue
		}
		// A field's column 15 is its own range word, not a target reach.
		// Inferred: the Magic POP flowers author 1000 there while their
		// reach is the efr radius; every v1.150 field leaves it zero.
		if result.Field.Present && col == 15 {
			continue
		}
		// A monster field authors the target-required flag (column 22) the
		// v1.150 monster-targeted rows carry. Port-only, not native: no
		// v1.150 buff field selects monsters.
		if result.Field.Present && result.Field.Select == SelectMonster && col == 22 {
			continue
		}
		if fields[col] != "0" {
			return
		}
	}
	for _, col := range []int{50, 51} {
		if _, ok := textdataByte(fields[col]); !ok {
			return
		}
	}
	duration, defense, movement, musicParameters := false, false, false, false
	// fieldHeal and pulseMs are the Magic POP summon flowers' field words
	// (port-only, not native): a field that heals each recipient once per
	// puls. No v1.150 field carries heal or puls.
	fieldHeal, pulseMs := false, uint32(0)
	attributeTags := make(map[uint32]bool)
	boost := func(b *SkillStatBoost, op SkillInstruction) bool {
		if b.Present || op.Count != 2 {
			return false
		}
		*b = SkillStatBoost{Present: true, Value: op.Arguments[0], CapPercent: op.Arguments[1]}
		return true
	}
	// lkag and lkdh may be authored anywhere in the program; the native index
	// keeps them wherever they sit, and they ride the row's lnks, which is
	// checked once every block is read.
	var linkThreat, linkDamage, linkFence, linkQuota, linkScream bool
	var linkThreatPercent, linkQuotaPercent, linkScreamRange uint32
	// Status blocks are the roll of an abnb link (Scream Mask) alone.
	statusBlocks := 0
	var linkDamageWords, linkFenceWords [3]uint32
	for i := 0; i < program.Len(); i++ {
		op := program.Instruction(i)
		if _, found := abnormal.SourceIndex(op.Tag); found {
			statusBlocks++
			continue
		}
		switch op.Tag {
		case tagTimedMaxHP, tagTimedAttack, tagTimedDamagePenalty, tagTimedThreat, tagTimedDamageRate, tagTimedMaxHPPenalty,
			tagTimedDefensePenalty:
			if attributeTags[op.Tag] || targeted || result.Area.Present {
				return
			}
			attributeTags[op.Tag] = true
			a := &result.Attributes
			switch op.Tag {
			case tagTimedMaxHP:
				a.MaxHP, a.HPFlat, a.HPPercent = true, op.Arguments[0], op.Arguments[1]
			case tagTimedAttack:
				a.Attack, a.PhysicalAttack, a.MagicalAttack = true, op.Arguments[0], op.Arguments[1]
			case tagTimedDamagePenalty:
				if op.Arguments[3] != 2 || op.Arguments[0] != row.EffectDurationMs ||
					op.Arguments[1] > 100 || op.Arguments[2] > 100 {
					return
				}
				a.DamagePenalty, a.PhysicalPenalty, a.MagicalPenalty = true, op.Arguments[1], op.Arguments[2]
			case tagTimedDamageRate:
				if op.Count != 2 || !row.BuffModifiers.Dru || row.BuffModifiers.DruWords != [2]uint32{op.Arguments[0], op.Arguments[1]} {
					return
				}
				a.DamageRate = true
			case tagTimedMaxHPPenalty:
				// pmhp has pmdg's four-word shape: duration, two words, mode 2.
				// The client (8DCF61) reads the third word as the percentage;
				// 100 marks a deferred cancellation this owner does not port.
				// The second word is zero in every v1.150 row and stays refused
				// otherwise, since its lane is unproven.
				if op.Count != 4 || op.Arguments[0] != row.EffectDurationMs || op.Arguments[1] != 0 ||
					op.Arguments[2] == 0 || op.Arguments[2] >= 100 || op.Arguments[3] != 2 {
					return
				}
				a.MaxHPPenalty, a.HPPenaltyPercent = true, op.Arguments[2]
			case tagTimedDefensePenalty:
				// The server installs only mode 2, as pmdg and pmhp.
				if op.Count != 4 || op.Arguments[0] != row.EffectDurationMs || op.Arguments[3] != 2 ||
					op.Arguments[1] > 100 || op.Arguments[2] > 100 || op.Arguments[1] == 0 && op.Arguments[2] == 0 {
					return
				}
				a.DefensePenalty, a.PhysicalDefensePenalty, a.MagicalDefensePenalty = true, op.Arguments[1], op.Arguments[2]
			case tagTimedThreat:
				// The server consumes tnt2 only when producing a target hit.
				// A self buff has no hostile target result; its installer does not
				// install tnt2 as tant's independent keeper contribution.
				if op.Arguments[0] != 0 {
					return
				}
			}
		case tagDura:
			if duration || op.Count != 1 {
				return
			}
			duration = true
		case tagTimedDefense:
			if defense || op.Count != 3 {
				return
			}
			defense = true
			result.Physical, result.Magical, result.CapPercent = op.Arguments[0], op.Arguments[1], op.Arguments[2]
		case tagTimedHaste, tagTimedOverride, tagTimedIndependent:
			if movement || op.Count != 1 || op.Arguments[0] == 0 || !row.MovementModifier.Present ||
				op.Arguments[0] != row.MovementModifier.Percent {
				return
			}
			movement = true
		case tagTimedBlock:
			if result.Block.Present || op.Count != 2 || op.Arguments[1] > maxBlockRatePercent {
				return
			}
			result.Block = SkillBlockBoost{Present: true, Mask: normalizeLaneMask(op.Arguments[0]), Value: op.Arguments[1]}
		case tagTimedStrength:
			if !boost(&result.Strength, op) {
				return
			}
		case tagTimedIntellect:
			if !boost(&result.Intellect, op) {
				return
			}
		case tagTimedLink:
			// Group 0 is legal: the link start applies its same-group rule only to a
			// nonzero group (Pain Quota authors 0).
			if result.Link.Present || op.Count != 4 || !targeted {
				return
			}
			result.Link = SkillEffectLink{Present: true, Group: op.Arguments[0], MaxDistance: op.Arguments[1], MaxOutgoing: op.Arguments[2], Board: op.Arguments[3]}
		case tagTimedLinkedThreat:
			// lkag rides the link context (the link application): the threat split reads
			// word 0 only (+0x47C), word 1 has no reader, and the share is
			// formed as authored. The row's lnks is checked after the walk.
			if linkThreat || op.Count != 2 {
				return
			}
			linkThreat, linkThreatPercent = true, op.Arguments[0]
		case tagTimedLinkPerTarget:
			// lks2 rides an lnks that sets an outgoing count; Mana Switch
			// authors none (word 2 is 0), so the per-recipient count has
			// nothing to change. A counted link would need it ported first.
			if !result.Link.Present || result.Link.PerTarget || result.Link.MaxOutgoing != 0 {
				return
			}
			result.Link.PerTarget = true
		case tagTimedLinkedDamage:
			// lkdh {HP percent, MP percent, cap} (+0x3E0): the mana share pays the
			// link source both shares as authored, each held at the cap.
			if linkDamage || op.Count != 3 {
				return
			}
			linkDamage = true
			linkDamageWords = [3]uint32{op.Arguments[0], op.Arguments[1], op.Arguments[2]}
		case tagTimedHunt:
			if op.Count != 0 || !targeted {
				return
			}
		case tagTimedLinkedFence:
			// lkdr {mask, percent, max hits} (+0x478: three words).
			if linkFence || op.Count != 3 || op.Arguments[1] == 0 || op.Arguments[1] > 100 {
				return
			}
			linkFence = true
			linkFenceWords = [3]uint32{linkFenceMask(op.Arguments[0]), op.Arguments[1], op.Arguments[2]}
		case tagTimedLinkedScream:
			// abnb {range} (+0x41C, one word): the status blocks after it
			// are the row's own, rolled by the server.
			if linkScream || op.Count != 1 || op.Arguments[0] == 0 {
				return
			}
			linkScream, linkScreamRange = true, op.Arguments[0]
		case tagTimedLinkedQuota:
			// lkdd {percent} (+0x480: one word).
			if linkQuota || op.Count != 1 || op.Arguments[0] == 0 || op.Arguments[0] > 100 {
				return
			}
			linkQuota, linkQuotaPercent = true, op.Arguments[0]
		case tagTimedDamageToMP:
			if result.DamageToMP || op.Count != 1 || op.Arguments[0] > maxDamageToMPPercent {
				return
			}
			result.DamageToMP, result.DamageToMPPercent = true, op.Arguments[0]
		case tagTimedIncomingReduction:
			// odar is installed from BuffModifiers for every recipient;
			// the program only has to agree with that projection.
			if result.IncomingReduction || op.Count != 2 || !row.BuffModifiers.Odar || op.Arguments[1] != row.BuffModifiers.OdarWord {
				return
			}
			result.IncomingReduction = true
		case skillTagHitRate:
			// hr {flat, rate}: the installer writes the hit-rate keeper (0xB).
			if result.HitRate || op.Count != 2 || targeted || result.Area.Present || !row.BuffModifiers.Hr ||
				op.Arguments[0] != row.BuffModifiers.HrFlat || op.Arguments[1] != row.BuffModifiers.HrRate {
				return
			}
			result.HitRate = true
		case skillTagParry:
			// er {flat, rate}: the installer writes the parry keeper (9).
			if result.Parry || op.Count != 2 || targeted || result.Area.Present || !row.BuffModifiers.Er ||
				op.Arguments[0] != row.BuffModifiers.ErFlat || op.Arguments[1] != row.BuffModifiers.ErRate {
				return
			}
			result.Parry = true
		case skillTagRange:
			// ru {distance}: the installer adds to the attack-range keeper
			// (0x21), the reach of a skill without its own range.
			if result.Range || op.Count != 1 || targeted || result.Area.Present || !row.BuffModifiers.Ru ||
				op.Arguments[0] != row.BuffModifiers.RuRate {
				return
			}
			result.Range = true
		case tagDamageReturn:
			// A party Soul Return (efr) installs the rule on every member it
			// selects, as the installer does any recipient block; a targeted row
			// authors none.
			rule, ok := parseDamageReturn(op)
			if result.DamageReturn.Present || !ok || targeted || result.Link.Present {
				return
			}
			result.DamageReturn = rule
		case tagTimedPreemptive:
			// A self-only guard: the protection is the owner's, so it
			// never rides a target, an area or a link.
			if result.Preemptive.Present || op.Count != 2 || op.Arguments[0] == 0 || targeted || result.Area.Present {
				return
			}
			result.Preemptive = SkillPreemptiveGuard{Present: true, Mask: op.Arguments[0], Level: op.Arguments[1]}
		case tagTimedStatusReduction:
			if result.Reat.Mask != 0 || op.Count != 2 || op.Arguments[0] == 0 || op.Arguments[0]&^0x3f != 0 {
				return
			}
			result.Reat = SkillPassiveReat{Mask: op.Arguments[0], Value: op.Arguments[1]}
		case tagTimedShieldAttack:
			// A self buff: the shield read is the recipient's own.
			if result.ShieldAttack.Present || op.Count != 2 || targeted || result.Area.Present || result.Field.Present ||
				op.Arguments[0] == 0 && op.Arguments[1] == 0 {
				return
			}
			result.ShieldAttack = SkillShieldAttack{Present: true, DefensePercent: op.Arguments[0], AttackPercent: op.Arguments[1]}
		case tagTimedRecovery:
			// irgc {HP %, MP %}: the server adds both to the recovery
			// parameters 25 and 26 on the percent channel.
			if result.Recovery.Present || op.Count != 2 {
				return
			}
			result.Recovery = SkillRecoveryRates{Present: true, HP: op.Arguments[0], MP: op.Arguments[1]}
		case tagTimedHeal:
			// heal {HP, HP%, MP, MP%} on a field: the field's own pulse
			// heals each recipient in it. Port-only, not native: no v1.150
			// field authors heal, and a non-field heal keeps its own
			// Recovery producer.
			if fieldHeal || op.Count != 4 || !row.Heal.Present ||
				op.Arguments[0] != row.Heal.HP || op.Arguments[1] != row.Heal.HPPercent ||
				op.Arguments[2] != row.Heal.MP || op.Arguments[3] != row.Heal.MPPercent {
				return
			}
			fieldHeal = true
		case tagTimedPulse:
			// puls {ms} on a field: its pulse period. Port-only, not native
			// for a buff field (the Magic POP life flower authors it).
			if pulseMs != 0 || op.Count != 1 || op.Arguments[0] == 0 {
				return
			}
			pulseMs = op.Arguments[0]
		case tagTimedElementResistance:
			if result.Bgra.Mask != 0 || op.Count != 2 || op.Arguments[0] == 0 || op.Arguments[0]&^0x3f != 0 {
				return
			}
			result.Bgra = SkillPassiveReat{Mask: op.Arguments[0], Value: op.Arguments[1]}
		case tagTimedStatusResistance:
			if result.Real.Mask != 0 || op.Count != 3 || op.Arguments[0] == 0 {
				return
			}
			result.Real = SkillPassiveReal{Mask: op.Arguments[0], Flat: op.Arguments[1], Grade: op.Arguments[2]}
		case tagTimedOverlap: // ovl2: the replacement descriptor's casting-state word
		case tagTimedDisguise:
			// The transform gate admits the cast (action.mschRefusal); nothing installs.
			if !disguise || op.Arguments[0] != timedDisguiseMode {
				return
			}
			result.Disguise = true
		case tagSkc:
			// The event mask is the replacement's (skillreplacement.go);
			// Illusion's 2 ends it on the caster's next cast.
			if !disguise {
				return
			}
		case tagStatusThreat:
			// tant (+3C8) is read only into a hit record's aggression;
			// a self buff's one record is the caster's own, which
			// holds no hostility ledger. Inferred inert on a disguise.
			if !disguise {
				return
			}
		case tagNbuf, tagBbuf: // cancellation policy and secondary board, already projected
		case tagReqi, tagTimedRequireNot: // the equipment gate admits, its re-check runs on equipment change
		case tagTimedIgnoreDefense:
			// msid {percent} on the caster alone: the installer's one flat
			// write needs no recipient rule.
			if result.IgnoreDefense != 0 || op.Count != 1 || op.Arguments[0] == 0 ||
				op.Arguments[0] > maxIgnoreDefensePercent || targeted || result.Area.Present {
				return
			}
			result.IgnoreDefense = op.Arguments[0]
		case tagEfr: // read above
		case tagGetv:
			switch op.Arguments[0] {
			case parameterBardMP, parameterMusicArea:
				// The server applies BDMD to the prepared cost. MUER is indexed,
				// but its persistent handler reads it only when creating an efr-kind-2 aura;
				// the kind-1 March selection keeps its authored radius.
				musicParameters = true
			case parameterWizardMP:
				// The prepared cost already applies WIMD (noteParameterIndex).
			case parameterBlessingPhysical:
				result.PhysicalAddend = true
			case parameterBlessingMagical:
				result.MagicalAddend = true
			case parameterBlessingStrength:
				result.StrengthAddend = true
			case parameterBlessingIntellect:
				result.IntellectAddend = true
			default:
				return
			}
		case uint32(skillMultiImpactTag), tagProgramIgnoredOneWord:
			// Port-only, not native: the Magic POP flowers author mc (the
			// multi-impact tag) and tmc, whose meanings this port does not
			// know. On a field both are accepted and ignored; elsewhere the
			// row keeps its own refusal.
			if !result.Field.Present {
				return
			}
		case tagCbuf: // cbuf + dura enters the owner timed-job path
			result.Persistent = true
		case skillTagSummon:
			// The hawk follows its caster alone (summ on a self buff).
			if result.Hawk.Present || op.Count != 5 || targeted || result.Area.Present || op.Arguments[2] == 0 ||
				op.Arguments[3] == 0 && op.Arguments[4] == 0 {
				return
			}
			result.Hawk = SkillSummonedHawk{Present: true, IntervalMs: op.Arguments[2],
				Physical: op.Arguments[3], Magical: op.Arguments[4]}
		default:
			return
		}
	}
	if huntLink {
		// A mark carries no writes, threat or MP share beside it.
		if !result.Link.Present || linkThreat || linkDamage || linkFence || linkQuota || linkScream || result.Strength.Present || result.Intellect.Present ||
			result.Block.Present || result.IncomingReduction || len(attributeTags) != 0 {
			return
		}
		result.Link.Hunt = true
	}
	// The server installs one link slot per effect (+0x478, +0x3E0, +0x480,
	// +0x47C, in that order); every shipped row authors one kind.
	kinds := 0
	// A buff field that selects monsters carries its status blocks into
	// the field (the Magic POP slow flower's sl). Port-only, not native:
	// every v1.150 buff field's blocks are the recipients' own and ride a
	// scream-mask link instead.
	monsterField := result.Field.Present && result.Field.Select == SelectMonster
	if statusBlocks != 0 && !linkScream && !monsterField {
		return
	}
	for _, kind := range []bool{linkThreat, linkDamage, linkFence, linkQuota, linkScream} {
		if kind {
			kinds++
		}
	}
	if kinds > 1 {
		return
	}
	if linkScream {
		if !result.Link.Present || statusBlocks == 0 || !row.Abnormal.Present() {
			return
		}
		result.Link.Scream, result.Link.ScreamRange = true, linkScreamRange
	}
	if linkFence || linkQuota {
		if !result.Link.Present {
			return
		}
		result.Link.Fence, result.Link.FenceMask, result.Link.FencePercent, result.Link.FenceMaxHits =
			linkFence, linkFenceWords[0], linkFenceWords[1], linkFenceWords[2]
		result.Link.Quota, result.Link.QuotaPercent = linkQuota, linkQuotaPercent
	}
	if linkThreat || linkDamage {
		if !result.Link.Present {
			return
		}
		result.Link.Threat, result.Link.ThreatPercent = linkThreat, linkThreatPercent
		result.Link.Mana = linkDamage
		result.Link.ManaHPPercent, result.Link.ManaPercent, result.Link.ManaCap =
			linkDamageWords[0], linkDamageWords[1], linkDamageWords[2]
	}
	// A link carries only the stat blessings and lkag so far; a linked defp
	// would need its source-half rule checked first. The linked
	// runtime installs only stri/inti writes, so a threat link with blk or
	// odar would silently drop them and stays refused.
	// A damage link carries lkdh alone: the linked runtime has no rule for
	// it beside a threat share or stat writes.
	// A fence or quota link carries its share alone, as Mana Switch does.
	if (result.Link.Fence || result.Link.Quota || result.Link.Scream) && (result.Strength.Present || result.Intellect.Present ||
		result.Block.Present || result.IncomingReduction || len(attributeTags) != 0) {
		return
	}
	if result.Link.Mana && (result.Link.Threat || result.Strength.Present || result.Intellect.Present ||
		result.Block.Present || result.IncomingReduction || len(attributeTags) != 0) {
		return
	}
	if result.Link.Threat && (result.Block.Present || result.IncomingReduction) ||
		result.Link.Present && (defense || result.Area.Present || result.Persistent) ||
		result.StrengthAddend && !result.Strength.Present || result.IntellectAddend && !result.Intellect.Present ||
		result.Preemptive.Present && (result.Link.Present || result.Persistent || row.EffectDurationMs == 0) ||
		result.Field.Present && (result.Link.Present || result.Persistent || row.EffectDurationMs == 0) {
		return
	}
	partySelection := result.Area.Select == SelectParty || result.Area.Select == SelectParty|SelectCaster
	// selfMovement is a lane on the caster alone (the Devil's Spirit's
	// Devil skills: dura, dru, hst3, reqi). The installer writes the lane
	// to the cast's one instance as it does to each party recipient's, and
	// writes dru beside it from the row's BuffModifiers. dru is the one
	// attribute the shape takes. No v1.150 row has it, so the party rule
	// below still owns every native row.
	selfMovement := movement && !targeted && !result.Area.Present && !result.Field.Present && !result.Persistent &&
		!result.Link.Present && row.EffectDurationMs != 0 && !defense && !result.Block.Present &&
		!result.Strength.Present && !result.Intellect.Present &&
		(len(attributeTags) == 0 || len(attributeTags) == 1 && attributeTags[tagTimedDamageRate])
	if movement && !selfMovement && (targeted || result.Field.Present || !result.Area.Present || !partySelection || result.Persistent || result.Link.Present || row.EffectDurationMs == 0) ||
		musicParameters && !movement && !result.Preemptive.Present && !result.Link.Mana {
		return
	}
	// A field's heal and pulse words are its own (port-only, not native).
	if (fieldHeal || pulseMs != 0) && !result.Field.Present {
		return
	}
	if result.Field.Present {
		result.Field.PulseMs = pulseMs
	}
	if monsterField && !row.Abnormal.Present() {
		return
	}
	result.Defense = defense
	attributes := result.Attributes.MaxHP || result.Attributes.Attack || result.Attributes.DamagePenalty ||
		result.Attributes.DamageRate || result.Attributes.MaxHPPenalty || result.Attributes.DefensePenalty
	if len(attributeTags) != 0 && (!attributes || result.Persistent || result.Link.Present || movement && !selfMovement || defense ||
		result.Block.Present || result.Strength.Present || result.Intellect.Present || row.EffectDurationMs == 0) {
		return
	}
	result.Pinned = duration && (attributes || defense || movement || result.Block.Present || result.Strength.Present ||
		result.Intellect.Present || result.IncomingReduction || result.HitRate || result.Parry || result.Range || result.Hawk.Present ||
		result.Link.Present && (result.Link.Threat || result.Link.Mana || result.Link.Hunt || result.Link.Fence || result.Link.Quota || result.Link.Scream) ||
		result.Preemptive.Present || result.Disguise ||
		result.DamageReturn.Present ||
		result.DamageToMP || result.Reat.Mask != 0 || result.Real.Mask != 0 || result.Bgra.Mask != 0 || result.Recovery.Present ||
		result.ShieldAttack.Present || result.IgnoreDefense != 0 || fieldHeal || monsterField)
	result.Targeted = targeted
	row.TimedEffect = result
	if result.Pinned && movement {
		row.MovementModifier.Supported = true
	}
}

/*
================
instantIgnoreDefense

Whether an instant row (activity 1, column 8) is a Monster Defence Ignore
program: dura, msid and reqi and nothing else. The buff compiler takes
activity 2 alone; this one instant shape joins it, because its effect is a
self buff like any other and the instant activity only skips the cast
animation. Every other instant row keeps its own producer (imbues,
coatings, item programs).
================
*/
func instantIgnoreDefense(fields []string) bool {
	if fields[8] != "1" {
		return false
	}
	program, err := CompileSkillProgram(fields)
	if err != nil {
		return false
	}
	ignore := false
	for i := 0; i < program.Len(); i++ {
		switch program.Instruction(i).Tag {
		case tagTimedIgnoreDefense:
			ignore = true
		case tagDura, tagReqi:
		default:
			return false
		}
	}
	return ignore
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
