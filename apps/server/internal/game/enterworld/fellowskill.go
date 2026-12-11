/*
===========================================================================

fellowskill.go - the readied Fellow skill's companion-specific data

Port-only, later-native (v1.696): the Fellow skill rows (P2SKILL_ASS_,
_PRO_, _ENC_, _SOCKET_ and the gear's _SPECIAL_) put a pet2 trigger beside
the usual skill programs. Their tails are walked tag by tag with each tag's arity, the
way the client's cursor reads them, so a value that happens to equal a
tag word is never read as one. Ordinary v1.150 skills are parsed
elsewhere and never reach this file.

===========================================================================
*/
package enterworld

import "strings"

const (
	// fellowTagPet2 is pet2: the trigger word, its threshold, the share a
	// SPECIAL row works at, and a value the port does not read (every
	// v1.696 P2SKILL row carries exactly four: "pet2 all 100 0 100",
	// "pet2 mhp 2 1 100", the SP save amulet's "pet2 spsv 100 80 1").
	fellowTagPet2   = 0x70657432
	fellowPet2Arity = 4
	// fellowTagAttackPercent (apru) and fellowTagDefensePercent (defr)
	// are the percent forms of apau and defp.
	fellowTagAttackPercent  = 0x61707275
	fellowTagDefensePercent = 0x64656672
	// fellowMaxArity is the widest tag a Fellow row reads values from
	// (heal: HP, HP %, MP, MP %).
	fellowMaxArity = 4
)

// fellowSkillPrefixes name the rows that carry a Fellow program; the
// innate rows do not.
var fellowSkillPrefixes = [...]string{"P2SKILL_ASS_", "P2SKILL_PRO_", "P2SKILL_ENC_", "P2SKILL_SOCKET_", "P2SKILL_SPECIAL_"}

/*
================
FellowSkillProgram

One Fellow skill's trigger and effect values, read from its row's tail.
================
*/
type FellowSkillProgram struct {
	Trigger   uint32
	Threshold uint32
	// Share is pet2's third value: the percent a SPECIAL row works at
	// (P2SKILL_SPECIAL_SP_SAVE_A, v1.696 _RefSkill 33737: spsv 80, the
	// stored share of a hunt's skill EXP).
	Share                                         uint32
	Duration                                      uint32
	PhysicalAttack, MagicalAttack                 uint32
	PhysicalDefense, MagicalDefense               uint32
	PhysicalAttackPercent, PhysicalDefensePercent uint32
	Critical, Evasion                             uint32
	Strength, Intellect, MaxHP, MaxMP             uint32
	HealHP, HealHPPercent, HealMP, HealMPPercent  uint32
}

/*
================
FellowProgram

Side data, so ordinary resident skills keep their compact size.
================
*/
func (t *TextdataSkills) FellowProgram(id uint32) (FellowSkillProgram, bool) {
	t.once.Do(t.load)
	if row := t.fellowPrograms[id]; row != nil {
		return *row, true
	}
	return FellowSkillProgram{}, false
}

/*
================
isFellowSkillCode
================
*/
func isFellowSkillCode(code string) bool {
	for _, prefix := range fellowSkillPrefixes {
		if strings.HasPrefix(code, prefix) {
			return true
		}
	}
	return false
}

/*
================
fellowTagArity

pet2 is the one tag the v1.150 arity table does not know.
================
*/
func fellowTagArity(tag uint32) int {
	if tag == fellowTagPet2 {
		return fellowPet2Arity
	}
	return spawnParamArity(tag)
}

/*
================
parseFellowSkill

nil for a row that is not a Fellow skill. Missing trailing values read
as zero.
================
*/
func parseFellowSkill(fields []string) *FellowSkillProgram {
	if len(fields) <= skilldataColCodename || !isFellowSkillCode(fields[skilldataColCodename]) {
		return nil
	}
	var p FellowSkillProgram
	for index := skilldataColEncodedTail; index < len(fields); {
		tag := textdataU32(fields[index])
		arity := fellowTagArity(tag)
		var values [fellowMaxArity]uint32
		for n := 0; n < min(arity, fellowMaxArity) && index+1+n < len(fields); n++ {
			values[n] = textdataU32(fields[index+1+n])
		}
		applyFellowTag(&p, tag, values)
		index += 1 + arity
	}
	return &p
}

/*
================
applyFellowTag
================
*/
func applyFellowTag(p *FellowSkillProgram, tag uint32, v [fellowMaxArity]uint32) {
	switch tag {
	case fellowTagPet2:
		p.Trigger, p.Threshold, p.Share = v[0], v[1], v[2]
	case itemEffectDuration:
		p.Duration = v[0]
	case tagTimedAttack:
		p.PhysicalAttack, p.MagicalAttack = v[0], v[1]
	case fellowTagAttackPercent:
		p.PhysicalAttackPercent = v[0]
	case tagTimedDefense:
		p.PhysicalDefense, p.MagicalDefense = v[0], v[1]
	case fellowTagDefensePercent:
		p.PhysicalDefensePercent = v[0]
	case skillCriticalTag:
		p.Critical = v[1]
	case skillTagParry:
		p.Evasion = v[1]
	case itemEffectSTR:
		p.Strength = v[0]
	case itemEffectINT:
		p.Intellect = v[0]
	case itemEffectHP:
		p.MaxHP = v[0]
	case itemEffectMP:
		p.MaxMP = v[0]
	case tagTimedHeal:
		p.HealHP, p.HealHPPercent, p.HealMP, p.HealMPPercent = v[0], v[1], v[2], v[3]
	}
}
