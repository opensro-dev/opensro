/*
===========================================================================

resurrection_rmut_test.go - a resurrection's rmut indirect admission

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestResurrectionRmutReceivesIndirectAdmission

The rmut skill a resurrection starts is an indirect cast; it passes
admission and installs its effect.
================
*/
func TestResurrectionRmutReceivesIndirectAdmission(t *testing.T) {
	rt, clock, c, _ := newCombatTestRuntime(t, 100000)
	skills := shippedSkills(t)
	rt.deps.(*enterworld.Deps).Skills = skills
	recovery, ok := skills.SkillByCodename("SKILL_EU_CLERIC_REBIRTHA_SPECIAL_A_01")
	if !ok || recovery.Abnormal.Rmut == 0 {
		t.Fatal("fixture: special resurrection has no rmut skill")
	}
	c.CurrentHP = testInt64(0)
	done := rt.reviveWhereDead(testDivision, c, resurrectionOffer{rmut: recovery.Abnormal.Rmut, hp: 100, mp: 100}, clock.NowMs())
	if len(done.effects) == 0 || !hasSkillEffect(rt, c.Name, recovery.Abnormal.Rmut) {
		t.Fatalf("rmut effect not installed: %+v", done.effects)
	}
}
