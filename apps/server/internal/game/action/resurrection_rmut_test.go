/*
===========================================================================

resurrection_rmut_test.go - the skill a special revival starts

The rmut skill passes the indirect cast's full check: it installs on a
player nothing holds back, and a refusal leaves the revival itself intact.

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
)

const (
	weakRevivalSkill   = "SKILL_EU_CLERIC_REBIRTHA_SPECIAL_A_01"
	strongRevivalSkill = "SKILL_EU_CLERIC_REBIRTHA_SPECIAL_A_05"

	heldEffectToken = 90001
)

/*
================
revivalRmut

The shipped rmut skill of a special revival.
================
*/
func revivalRmut(t *testing.T, skills *enterworld.TextdataSkills, codename string) enterworld.SkillRow {
	t.Helper()
	revival, ok := skills.SkillByCodename(codename)
	if !ok || revival.Abnormal.Rmut == 0 {
		t.Fatalf("fixture: %s names no rmut skill", codename)
	}
	rmut, ok := skills.SkillByID(revival.Abnormal.Rmut)
	if !ok || !rmut.ReplacementPinned {
		t.Fatalf("fixture: rmut skill %d has no replacement row", revival.Abnormal.Rmut)
	}
	return rmut
}

/*
================
TestRevivalStartsItsSkillAsAnIndirectCast

The skill is refused while it is cooling down and while a stronger rank of
it is active. Either way the player lives, and only they hear the refusal.
================
*/
func TestRevivalStartsItsSkillAsAnIndirectCast(t *testing.T) {
	skills := shippedSkills(t)
	rmut, stronger := revivalRmut(t, skills, weakRevivalSkill), revivalRmut(t, skills, strongRevivalSkill)
	for _, tc := range []struct {
		name string
		hold func(rt *Runtime, c *enterworld.Character, nowMs int64)
		code uint8
	}{
		{name: "nothing holds it back", hold: func(*Runtime, *enterworld.Character, int64) {}},
		{name: "cooling down", code: 0x05, hold: func(_ *Runtime, c *enterworld.Character, nowMs int64) {
			registerOffensiveCooldown(c, rmut, nowMs)
		}},
		{name: "a stronger rank is active", code: 0x0c, hold: func(rt *Runtime, c *enterworld.Character, _ int64) {
			rt.effects.Apply(statuseffect.Effect{DivisionID: testDivision, CharacterName: c.Name,
				SkillID: stronger.ID, SkillGroup: stronger.Group, InstanceToken: heldEffectToken,
				State: statuseffect.StateActive, Phase: 2})
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, clock, c, _ := newCombatTestRuntime(t, 100000)
			rt.deps.(*enterworld.Deps).Skills = skills
			c.CurrentHP = testInt64(0)
			tc.hold(rt, c, clock.NowMs())

			done := rt.reviveWhereDead(testDivision, c, resurrectionOffer{rmut: rmut.ID, hp: 100, mp: 100}, clock.NowMs())
			if !enterworld.CharacterAlive(c) {
				t.Fatal("the player is still dead")
			}
			if tc.code == 0 {
				if len(done.effects) == 0 || len(done.refused) != 0 || !hasSkillEffect(rt, c.Name, rmut.ID) {
					t.Fatalf("not installed: effects %+v, refused %+v", done.effects, done.refused)
				}
				return
			}
			if len(done.effects) != 0 || hasSkillEffect(rt, c.Name, rmut.ID) {
				t.Fatalf("installed although refused: %+v", done.effects)
			}
			if len(done.refused) != 1 || done.refused[0].Opcode != wire.OpSkillCastResult || done.refused[0].Payload[1] != tc.code {
				t.Fatalf("refusal %+v, want code %#x", done.refused, tc.code)
			}
		})
	}
}
