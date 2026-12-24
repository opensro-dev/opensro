/*
===========================================================================

monstersummonrefs_test.go - a summon that loses its child names the switch
that took it

The later content stages the Rigid Black Snake's summon skills against the
Qin-Shi Emperor Tomb overlay, which SRO_QINSHI_TOMB turns off. The closure
must still refuse the tree, and the refusal must say which switch removed
the kind, so an admin sees the cause instead of a bare missing id (#5001).

===========================================================================
*/
package enterworld

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestMissingSummonReferenceNamesTheTombSwitch

The closure refuses a Rigid Black Snake whose summoned snake is absent: the
tomb-off refusal names SRO_QINSHI_TOMB, the tomb-on refusal stays bare (the
overlay is on and the tree itself is the defect).
================
*/
func TestMissingSummonReferenceNamesTheTombSwitch(t *testing.T) {
	const blackSnake, summonSkill, tombSnake = 51748, 34404, 14809
	template := monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		blackSnake: {RefObjID: blackSnake, Codename: "MOB_TQ_BLACKSNAKE_L2", DefaultSkillIDs: [10]uint32{summonSkill}},
	}, nil)
	skills := fakeSeedSkills{
		"MSKILL_TQ_BLACKSNAKE_ATTACK04": {
			ID: summonSkill, Codename: "MSKILL_TQ_BLACKSNAKE_ATTACK04",
			Summon: monster.SummonSkill{Present: true, Entries: [9]monster.SummonEntry{{RefObjID: tombSnake, Minimum: 1, Maximum: 1}}},
		},
	}
	t.Setenv(monster.EnvQinShiTomb, "off")
	_, err := MonsterSummonClosure(template, skills, []uint32{blackSnake})
	if err == nil || !strings.Contains(err.Error(), monster.EnvQinShiTomb) || !strings.Contains(err.Error(), "14809") {
		t.Fatalf("tomb off refusal: %v", err)
	}
	t.Setenv(monster.EnvQinShiTomb, "on")
	_, err = MonsterSummonClosure(template, skills, []uint32{blackSnake})
	if err == nil || strings.Contains(err.Error(), monster.EnvQinShiTomb) {
		t.Fatalf("tomb on refusal: %v", err)
	}
}
