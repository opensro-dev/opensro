/*
===========================================================================

deadtarget_press_test.go - a fresh skill press on a target that is
already dead is answered, a continued one is not

The reference server answers a fresh skill command whose named target
is already dead (or gone) with its invalid-target error; a command
that was already running or queued when the target died ends in
silence (#5679, #5687). These tests pin the answered half: the fresh
press, and only that, gets the error, and nothing is spent or
installed for it.

===========================================================================
*/

package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// invalidTargetAnswer is the fresh press's only frame payload: the
// skill-cast result {2, code} carrying the invalid-target code.
var invalidTargetAnswer = []byte{2, 0x06}

/*
================
smashPressFixture

A character that knows Smash, facing the fixture monster.
================
*/
func smashPressFixture(t *testing.T) (*Runtime, *enterworld.Character, uint32, uint32) {
	t.Helper()
	rt, _, c, target := newCombatTestRuntime(t, 100000)
	skill := shippedOffense(t, "SKILL_CH_SWORD_SMASH_A_01")
	rt.deps.SkillData().(staticSkillSource)[skill.ID] = skill
	c.Skills = append(c.Skills, skill.ID)
	c.CurrentMP = testInt64(10000)
	return rt, c, skill.ID, target.Gid
}

/*
================
pressSmash

One fresh Smash press at the named target.
================
*/
func pressSmash(rt *Runtime, c *enterworld.Character, skillID, targetGid uint32) OpResult {
	press := wire.SkillAction{ActionId: skillID, HasTarget: true, TargetGid: targetGid}.Encode()
	return rt.HandleTargetInteract(testDivision, c, press)
}

/*
================
assertInvalidTargetAnswer

The result is the invalid-target answer alone: one cast-result frame,
no installed intent, no open cast, no mana spent.
================
*/
func assertInvalidTargetAnswer(t *testing.T, rt *Runtime, c *enterworld.Character, result OpResult) {
	t.Helper()
	if len(result.Frames) != 1 || result.Frames[0].Opcode != wire.OpSkillCastResult ||
		!bytes.Equal(result.Frames[0].Payload, invalidTargetAnswer) {
		t.Fatalf("press = %+v, want the single invalid-target answer", result.Frames)
	}
	if _, attacking := rt.combatIntentFor(testDivision, c.Name); attacking {
		t.Fatal("the refused press installed a combat intent")
	}
	if rt.hasOpenSkillCast(testDivision, c.Name) {
		t.Fatal("the refused press opened a cast")
	}
	if got := enterworld.CurrentMP(c); got != 10000 {
		t.Fatalf("mana after the refused press = %d, want 10000 (nothing spent)", got)
	}
}

/*
================
TestFreshSkillPressOnDeadMonsterAnswersInvalidTarget

Kill the monster, then press: the press is answered with the
invalid-target error and ends there.
================
*/
func TestFreshSkillPressOnDeadMonsterAnswersInvalidTarget(t *testing.T) {
	rt, c, skillID, targetGid := smashPressFixture(t)
	live, found := rt.Monsters.Get(testDivision, targetGid)
	if !found {
		t.Fatalf("fixture: monster %d not in the division", targetGid)
	}
	rt.Monsters.ApplyDamage(testDivision, targetGid, live.CurrentHP)

	assertInvalidTargetAnswer(t, rt, c, pressSmash(rt, c, skillID, targetGid))
}

/*
================
TestFreshSkillPressOnMissingMonsterAnswersInvalidTarget

A press naming a monster that is not in the world at all gets the
same answer as one naming a corpse.
================
*/
func TestFreshSkillPressOnMissingMonsterAnswersInvalidTarget(t *testing.T) {
	rt, c, skillID, _ := smashPressFixture(t)

	assertInvalidTargetAnswer(t, rt, c, pressSmash(rt, c, skillID, 424242))
}

/*
================
TestFreshSkillPressOnLivingMonsterIsNotRefused

The control: the same press on the living monster is not answered
with the invalid-target error; the command starts as it always has.
================
*/
func TestFreshSkillPressOnLivingMonsterIsNotRefused(t *testing.T) {
	rt, c, skillID, targetGid := smashPressFixture(t)

	result := pressSmash(rt, c, skillID, targetGid)
	for _, frame := range result.Frames {
		if frame.Opcode == wire.OpSkillCastResult && bytes.Equal(frame.Payload, invalidTargetAnswer) {
			t.Fatalf("living-target press was refused as invalid: %+v", result.Frames)
		}
	}
	if _, attacking := rt.combatIntentFor(testDivision, c.Name); !attacking && !rt.hasOpenSkillCast(testDivision, c.Name) {
		t.Fatalf("living-target press started nothing: %+v", result)
	}
}
