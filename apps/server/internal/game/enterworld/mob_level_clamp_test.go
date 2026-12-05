/*
===========================================================================

mob_level_clamp_test.go - tests for mob_level_clamp.go

===========================================================================
*/

package enterworld

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestMonsterSkillAttackPowerAveragesTheAttackSkills

Two attack skills (100..200 and 300..500) average their midpoints to
275; a buff with no attack block, an unknown id and an empty slot are
not counted. A monster with no attack skill, or no skill table, has
none.
================
*/
func TestMonsterSkillAttackPowerAveragesTheAttackSkills(t *testing.T) {
	skills := fakeSeedSkills{
		"SKILL_MOB_A":    {ID: 10, Codename: "SKILL_MOB_A", Attack: SkillAttack{Present: true, Min: 100, Max: 200}},
		"SKILL_MOB_B":    {ID: 11, Codename: "SKILL_MOB_B", Attack: SkillAttack{Present: true, Min: 300, Max: 500}},
		"SKILL_MOB_BUFF": {ID: 12, Codename: "SKILL_MOB_BUFF"},
	}
	ref := monster.MonsterRef{DefaultSkillIDs: [10]uint32{10, 11, 12, 99}}
	if got := MonsterSkillAttackPower(skills)(ref); got != 275 {
		t.Fatalf("attack power %v, want 275", got)
	}
	buffOnly := monster.MonsterRef{DefaultSkillIDs: [10]uint32{12}}
	if got := MonsterSkillAttackPower(skills)(buffOnly); got != 0 {
		t.Fatalf("buff only: %v, want 0", got)
	}
	if got := MonsterSkillAttackPower(nil)(ref); got != 0 {
		t.Fatalf("no skill table: %v, want 0", got)
	}
}

/*
================
TestWithMobLevelClampFollowsTheSwitch

Off returns the template as it was, whatever the cap; a malformed value,
or the switch on with no cap handed in, refuses the boot.
================
*/
func TestWithMobLevelClampFollowsTheSwitch(t *testing.T) {
	base := monster.Template{Refs: map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, TypeID4: 1, Level: 120, MaxHP: 100, CombatPinned: true, RewardActionPinned: true},
	}}
	t.Setenv(monster.EnvMobLevelClamp, "off")
	got, err := WithMobLevelClamp(base, nil, 100)
	if err != nil || got.Refs[1].Level != 120 {
		t.Fatalf("off: level %d err %v, want 120 and no error", got.Refs[1].Level, err)
	}
	t.Setenv(monster.EnvMobLevelClamp, "99")
	if _, err := WithMobLevelClamp(base, nil, 100); err == nil {
		t.Fatal("a malformed value was accepted")
	}
	t.Setenv(monster.EnvMobLevelClamp, "on")
	if _, err := WithMobLevelClamp(base, nil, 0); err == nil {
		t.Fatal("the clamp ran with no level cap")
	}
}
