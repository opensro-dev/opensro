/*
===========================================================================

summon.go - unique monster summon policy and health-band selection

Implements the reference server's unique-encounter summon dispatch (its
health-band selection and random-set selection) and the nine-tuple ssou
entry layout.

===========================================================================
*/

package monster

import "strings"

/*
================
SummonEntry

One of the nine ssou tuples consumed by the reference server's summon
skill: reference, low-nibble grade, inclusive minimum/maximum count.
================
*/
type SummonEntry struct {
	RefObjID         uint32
	Grade            uint8
	Minimum, Maximum uint32
}

/*
================
SummonSkill
================
*/
type SummonSkill struct {
	Present bool
	// SkillCodename names the skill row this summon was read from. The
	// Pharaoh gods pick a child's landing place by the casting skill;
	// every other summoner ignores it. Empty when no row named it (a
	// test's hand-built wave).
	SkillCodename string
	HPPercent     uint16
	Entries       [9]SummonEntry
}

/*
================
SummonPolicy
================
*/
type SummonPolicy uint8

const (
	NoSummonPolicy SummonPolicy = iota
	SummonByHealthBand
	SummonByRandomSet
)

/*
================
UniqueSummonPolicy

Natural-key bindings of the reference server's tactics dispatch, not
version-dependent numeric monster IDs. L2/L3 rows retain the same authored skill family in
v1.150. Tactics 32900..33300 and 33500 dispatch the Qin-Shi Emperor Tomb
Floor 5 Guardians and Floor 6 BlackSnake/WhiteSnake (BeakYung) to the
unique-summon skill (SummonByHealthBand).
================
*/
func UniqueSummonPolicy(codename string) SummonPolicy {
	switch codename {
	case "MOB_CH_TIGERWOMAN", "MOB_CH_TIGERWOMAN_L2", "MOB_CH_TIGERWOMAN_L3",
		"MOB_OA_URUCHI", "MOB_OA_URUCHI_L2", "MOB_OA_URUCHI_L3",
		"MOB_EU_KERBEROS", "MOB_EU_KERBEROS_L2", "MOB_EU_KERBEROS_L3", "MOB_AM_IVY", "MOB_AM_IVY_L2", "MOB_AM_IVY_L3",
		"MOB_TQ_NORTHGUARDIAN", "MOB_TQ_SOUTHGUARDIAN",
		"MOB_TQ_WESTGUARDIAN", "MOB_TQ_EASTGUARDIAN",
		"MOB_TQ_BLACKSNAKE", "MOB_TQ_BLACKSNAKE_L2", "MOB_TQ_BLACKSNAKE_L3", "MOB_TQ_WHITESNAKE":
		return SummonByHealthBand
	case "MOB_KK_ISYUTARU", "MOB_KK_ISYUTARU_L2", "MOB_KK_ISYUTARU_L3",
		"MOB_TK_BONELORD", "MOB_TK_BONELORD_L2", "MOB_TK_BONELORD_L3",
		"MOB_RM_TAHOMET", "MOB_RM_TAHOMET_L2", "MOB_RM_TAHOMET_L3":
		return SummonByRandomSet
	case "MOB_SD_HAROERIS", "MOB_SD_SETH":
		// The Pharaoh gods: their authored summon skills dispatch by
		// health band like the other uniques. Their children land on
		// named places, not the ring (TempleSummonPlace), and a god's
		// _DROP child is its linked body (LinkedSummonBody).
		return SummonByHealthBand
	}
	return NoSummonPolicy
}

/*
================
summonHealthBand

Native stores the ratio as float before comparing to double literals.
Preserve the boundary behavior (including rounded 20/40/60/80 percent).
================
*/
func summonHealthBand(hp, maximum uint32) int {
	ratio := float64(float32(float64(hp) / float64(maximum)))
	switch {
	case ratio < .2:
		return 0
	case ratio < .4:
		return 1
	case ratio < .6:
		return 2
	case ratio < .8:
		return 3
	default:
		return 4
	}
}

/*
================
SummonDue
================
*/
func SummonDue(instance Instance) bool {
	// Owner decision (port choice): pillars are passive alive; the
	// death owner performs their authored ssou once, outside combat AI.
	if instance.Ref.TemplePillar() {
		return false
	}
	maximum := instance.EffectiveMaxHP()
	return instance.CurrentHP != 0 && maximum != 0 && instance.SummonActionUntilMs == 0 &&
		UniqueSummonPolicy(instance.Ref.BaseCodename()) != NoSummonPolicy &&
		float32(float64(instance.DamageSinceSummon)/float64(maximum)*100) >= 10
}

/*
================
SelectSummon

Returns an index into the ssou-only list in default-skill order. A keeps the
first row in each authored band; B uses the native seven-slot ordering and
its rand()%1000 < 500 alternative. Missing A bands fall back to ordinary
combat, never to an invented wave.
================
*/
func SelectSummon(instance Instance, skills []SummonSkill, sample float64) (int, bool) {
	if !SummonDue(instance) {
		return 0, false
	}
	band := summonHealthBand(instance.CurrentHP, instance.EffectiveMaxHP())
	switch UniqueSummonPolicy(instance.Ref.BaseCodename()) {
	case SummonByHealthBand:
		wanted := min(3, 4-band)
		for i, skill := range skills {
			bucket := min(3, 4-summonHealthBand(uint32(skill.HPPercent), 100))
			if bucket == wanted {
				return i, true
			}
		}
	case SummonByRandomSet:
		index := 3
		if band < 4 {
			index = 3 - max(1, band)
			if SummonRandomWord(sample)%1000 >= 500 {
				index += 4
			}
		}
		if index < len(skills) {
			return index, true
		}
	}
	return 0, false
}

/*
================
SummonRandomWord

Projects the injected entropy source into the VC CRT rand domain. Preserve
modulo bias: uniform count buckets are not the native rule.
================
*/
func SummonRandomWord(sample float64) uint32 {
	if !(sample > 0) {
		return 0
	}
	if sample >= 1 {
		return 32767
	}
	return uint32(sample * 32768)
}

/*
================
IsTemplePillar

Only the seven base pillars own a summon skill (claim 2.1-2.3).
================
*/
func IsTemplePillar(code string) bool {
	return ForgottenWorldEntryEnabled() && (strings.HasPrefix(code, "MOB_GOD_PILLAR_TOGUI_") ||
		strings.HasPrefix(code, "MOB_GOD_PILLAR_FLAME_") || strings.HasPrefix(code, "MOB_GOD_PILLAR_WRECK_"))
}

// The Pharaoh gods, their loot bodies and the two skills whose landing
// place the reference server picks by name rather than by entry. The
// rest of each god's summons follow the entry's own place below.
const (
	haroerisCodename        = "MOB_SD_HAROERIS"             // the Haroeris sanctum's keeper
	sethCodename            = "MOB_SD_SETH"                 // the Seth sanctum's keeper
	haroerisBodyCodename    = "MOB_SD_HAROERIS_DROP"        // Haroeris's linked loot body
	sethBodyCodename        = "MOB_SD_SETH_DROP"            // Seth's linked loot body
	haroerisSummon2Skill    = "MSKILL_SD_HAROERIS_ATTACK08" // Haroeris's SUMMON2 skill
	sethSummon1Skill        = "MSKILL_SD_SETH_ATTACK16"     // Seth's SUMMON1 skill
	linkedBodyStatus        = 2                             // the body mode a linked body stands in (untouchable)
	templeSummonEntrySecond = 1                             // Seth's second ssou entry lands on SUMMON2
)

/*
================
SummonPlace

One named landing offset of a Pharaoh god's summon: the caster's
position plus the _RefGameWorldNPC row of world INS_DEFAULT named for
the point (rows 334..340: HAROERIS_SUMMON1 (-180, 5, 20), SUMMON2
(-300, 5, -300), DROP (-313, 5, 0) in region -32754; SETH_SUMMON1
(0, 25, -350), SUMMON2 (-200, 25, -400), SUMMON3 (200, 25, -400),
DROP (0, 25, -460) in region -32753).
================
*/
type SummonPlace struct {
	X, Y, Z float64
}

// The named places themselves, as offsets from the caster.
var (
	haroerisSummon1Place = SummonPlace{-180, 5, 20}
	haroerisSummon2Place = SummonPlace{-300, 5, -300}
	haroerisDropPlace    = SummonPlace{-313, 5, 0}
	sethSummon1Place     = SummonPlace{0, 25, -350}
	sethSummon2Place     = SummonPlace{-200, 25, -400}
	sethSummon3Place     = SummonPlace{200, 25, -400}
	sethDropPlace        = SummonPlace{0, 25, -460}
)

/*
================
TempleSummonPlace

The landing place of one of a Pharaoh god's summoned children, and
whether the god names places at all (any other summoner lands on the
ring). A god's _DROP entry always takes the DROP place. Haroeris's
ATTACK08 takes SUMMON2 and his other skills SUMMON1; Seth's ATTACK16
takes SUMMON1, and his other skills go by entry: the first entry to
SUMMON1, the second to SUMMON2, the rest to SUMMON3.
================
*/
func TempleSummonPlace(parent, skill string, entryIndex int, child string) (SummonPlace, bool) {
	switch parent {
	case haroerisCodename:
		if child == haroerisBodyCodename {
			return haroerisDropPlace, true
		}
		if skill == haroerisSummon2Skill {
			return haroerisSummon2Place, true
		}
		return haroerisSummon1Place, true
	case sethCodename:
		if child == sethBodyCodename {
			return sethDropPlace, true
		}
		if skill == sethSummon1Skill || entryIndex < templeSummonEntrySecond {
			return sethSummon1Place, true
		}
		if entryIndex == templeSummonEntrySecond {
			return sethSummon2Place, true
		}
		return sethSummon3Place, true
	}
	return SummonPlace{}, false
}

/*
================
LinkedSummonBody

Whether a summoned child is its summoner's linked loot body: a god
and its _DROP body name each other, the god as mode 0 and the body as
mode 1. The body's own death only unlinks; the god's death strikes
the body dead in the killer's name (simulation owns the strike).
================
*/
func LinkedSummonBody(parent, child string) bool {
	return parent == haroerisCodename && child == haroerisBodyCodename ||
		parent == sethCodename && child == sethBodyCodename
}

/*
================
LinkedBodyStatus

The body mode a linked body stands in: the reference server sets
state 2 on the body before linking it, the untouchable mode the
attack check refuses.
================
*/
func LinkedBodyStatus() uint8 {
	return linkedBodyStatus
}
