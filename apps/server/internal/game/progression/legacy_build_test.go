/*
===========================================================================

legacy_build_test.go - parity at race-specific budgets and full SP restoration

===========================================================================
*/
package progression

import (
	"opensro.online/server/internal/game/enterworld"
	"testing"
)

/*
================
TestLegacyBuildOnlyOverBudget
================
*/
func TestLegacyBuildOnlyOverBudget(t *testing.T) {
	rt, c := skillRecallCase(t)
	c.CreatedAt = "2026-10-10T00:00:00Z"
	check := func() *enterworld.Character {
		next, err := LegacyBuild(c, rt.deps.SkillData(), rt.deps.LevelData())
		if err != nil {
			t.Fatal(err)
		}
		return next
	}
	if check() != nil {
		t.Fatal("legal Chinese build changed")
	}
	c.RaceIndex = int64Ptr(enterworld.RaceEurope)
	c.ModelCodename = "CHAR_EU_MAN_ADVENTURER"
	c.Level = int64Ptr(3)
	if check() != nil {
		t.Fatal("exact European allowance rebuilt")
	}
	c.Level = int64Ptr(2)
	c.StatPoints = nil
	c.Mission = nil
	next := check()
	if next == nil || *next.SkillPoints != 134 || *c.SkillPoints != 100 || len(next.Skills) != 1 || len(c.Skills) != 3 {
		t.Fatal("refund or isolation failed")
	}
	if next.StatPoints != nil || next.Mission != nil {
		t.Fatal("unrelated defaults written")
	}
	c = next
	if check() != nil {
		t.Fatal("second refund")
	}
}
