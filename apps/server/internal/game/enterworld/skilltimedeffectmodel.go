/*
===========================================================================

skilltimedeffectmodel.go - what a compiled timed buff program holds

SkillTimedEffect and its block types are the compiled form the server's
persistent handler and installer read (skilltimedeffect.go compiles a row
into them). The two block decoders that build one field from one
instruction (dmgr, the lkdr mask fix-up) live beside their types.

===========================================================================
*/

package enterworld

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
	// FieldTaunt is the tant flat amount of a monster field (the Magic POP
	// taunt flower, summonflowertaunt.go): each puls adds it to every
	// monster inside as aggression toward the flower. Port-only,
	// later-native (v1.696).
	FieldTaunt uint32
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
