/*
===========================================================================

fellowskill.go - the readied Fellow skill's companion-specific data

The retail rows put pet2 trigger words beside the usual skill programs.
Read their values without changing how v1.150 parses ordinary skills.

===========================================================================
*/
package enterworld

import "strings"

type FellowSkillProgram struct {
	Trigger                                       uint32
	Threshold                                     uint32
	Duration                                      uint32
	PhysicalAttack, MagicalAttack                 uint32
	PhysicalDefense, MagicalDefense               uint32
	PhysicalAttackPercent, PhysicalDefensePercent uint32
	Critical, Evasion                             uint32
	Strength, Intellect, MaxHP, MaxMP             uint32
	HealHP, HealHPPercent, HealMP, HealMPPercent  uint32
}

// FellowProgram is side data so ordinary resident skills keep their compact size.
func (t *TextdataSkills) FellowProgram(id uint32) (FellowSkillProgram, bool) {
	t.once.Do(t.load)
	if row := t.fellowPrograms[id]; row != nil {
		return *row, true
	}
	return FellowSkillProgram{}, false
}

func parseFellowSkill(fields []string) *FellowSkillProgram {
	var p FellowSkillProgram
	code := fields[skilldataColCodename]
	if !(strings.HasPrefix(code, "P2SKILL_ASS_") || strings.HasPrefix(code, "P2SKILL_PRO_") ||
		strings.HasPrefix(code, "P2SKILL_ENC_") || strings.HasPrefix(code, "P2SKILL_SOCKET_")) {
		return nil
	}
	for i := 69; i+4 < len(fields); i++ {
		a, b := textdataU32(fields[i+1]), textdataU32(fields[i+2])
		switch textdataU32(fields[i]) {
		case 0x70657432: // pet2
			p.Trigger, p.Threshold = a, b
		case 0x64757261: // dura
			p.Duration = a
		case 0x61706175: // apau
			p.PhysicalAttack, p.MagicalAttack = a, b
		case 0x61707275: // apru
			p.PhysicalAttackPercent = a
		case 0x64656670: // defp
			p.PhysicalDefense, p.MagicalDefense = a, b
		case 0x64656672: // defr
			p.PhysicalDefensePercent = a
		case 0x6372: // cr
			p.Critical = b
		case 0x6572: // er
			p.Evasion = b
		case 0x73747269: // stri
			p.Strength = a
		case 0x696e7469: // inti
			p.Intellect = a
		case 0x687069: // hpi
			p.MaxHP = a
		case 0x6d7069: // mpi
			p.MaxMP = a
		case 0x6865616c: // heal
			p.HealHP, p.HealHPPercent = a, b
			p.HealMP, p.HealMPPercent = textdataU32(fields[i+3]), textdataU32(fields[i+4])
		}
	}
	return &p
}
