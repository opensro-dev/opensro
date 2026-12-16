/*
===========================================================================

downedtarget_test.go - a knocked-down target takes only down attacks

The reference server's target permission check refuses a skill without a
da block against a target in motion 8 (downedTargetRefused). A new cast
waits for the target to stand; a down attack strikes it while it lies.

===========================================================================
*/

package action

import (
	"slices"
	"testing"
	"time"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestDownedTargetTakesOnlyDownAttacks

The admission's target test on shipped rows: Knockdown (no da) is
refused against a downed target, the blade's Stab (da, reqc) only
against a standing one, and the Europe Strike (da, no reqc) both ways.
================
*/
func TestDownedTargetTakesOnlyDownAttacks(t *testing.T) {
	rt, clock, c, _ := newCombatTestRuntime(t, 100000)
	now := clock.NowMs()
	down := &admitTarget{motion: motionKnockedDown}
	standing := &admitTarget{}
	for _, tc := range []struct {
		code             string
		downed, standing uint16
	}{
		{"SKILL_CH_SWORD_KNOCKDOWN_B_01", 0x3006, 0},
		{"SKILL_CH_SWORD_DOWNATTACK_A_01", 0, 0x3006},
		{"SKILL_EU_WARRIOR_ONEHANDA_STRIKE_A_01", 0, 0},
	} {
		skill := shippedOffense(t, tc.code)
		if got := rt.skillAdmission(testDivision, c, skill, now, down, nil, admitTargets); got != tc.downed {
			t.Errorf("%s at a downed target = %#x, want %#x", tc.code, got, tc.downed)
		}
		if got := rt.skillAdmission(testDivision, c, skill, now, standing, nil, admitTargets); got != tc.standing {
			t.Errorf("%s at a standing target = %#x, want %#x", tc.code, got, tc.standing)
		}
	}
}

/*
================
TestDownedMonsterHoldsANewCastUntilItStands

An ordinary skill pressed at a knocked-down monster is not cast and does
no damage while the knockdown holds; the press waits and lands on the
first tick after the monster stands.
================
*/
func TestDownedMonsterHoldsANewCastUntilItStands(t *testing.T) {
	const downMs = 1000
	rt, clock, c, target, learn := knockdownTestRuntime(t)
	skill := learn("SKILL_CH_SWORD_KNOCKDOWN_B_01")
	start := clock.NowMs()
	mover, _ := rt.Monsters.Mover(testDivision, target.Gid)
	rt.Monsters.ApplyDamageSequence(testDivision, target.Gid, target.CurrentHP, []simulation.MonsterDamagePlan{{GID: target.Gid,
		Knockdown: &simulation.MonsterKnockdownPlan{Pose: mover.Pose, UntilMs: start + downMs}}})
	press := rt.HandleTargetInteract(testDivision, c, wire.SkillAction{ActionId: skill, HasTarget: true, TargetGid: target.Gid}.Encode())
	if pressStarted(press.Frames) {
		t.Fatalf("cast started at a downed target: %+v", press)
	}
	for tick := 1; tick <= 20; tick++ {
		now := clock.At(time.Duration(tick) * 100 * time.Millisecond).UnixMilli()
		if !tickStarted(rt.TickHook()(now)) {
			continue
		}
		if now < start+downMs {
			t.Fatalf("cast started %d ms into the knockdown", now-start)
		}
		return
	}
	t.Fatal("the waiting press never cast after the monster stood")
}

/*
================
pressStarted

Whether a press's own frames hold a successful cast result.
================
*/
func pressStarted(frames []wire.Frame) bool {
	for _, f := range frames {
		if castResultOK(f.Opcode, f.Payload) {
			return true
		}
	}
	return false
}

/*
================
tickStarted

Whether a tick's routes hold a successful cast result.
================
*/
func tickStarted(routes []simulation.DivisionFrames) bool {
	for _, route := range routes {
		if slices.ContainsFunc(route.Frames, func(f simulation.Frame) bool { return castResultOK(f.Opcode, f.Payload) }) {
			return true
		}
	}
	return false
}

/*
================
castResultOK

A successful cast result frame (B070 result 1).
================
*/
func castResultOK(opcode uint16, payload []byte) bool {
	return opcode == wire.OpSkillCastResult && len(payload) > 0 && payload[0] == 1
}
