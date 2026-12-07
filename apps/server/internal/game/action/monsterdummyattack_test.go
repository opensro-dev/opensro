/*
===========================================================================

monsterdummyattack_test.go - tests for monsterdummyattack.go

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"testing"
)

const (
	// dummyAttackSkillID is the staged MSKILL_EV_DUMMY_ATTACK01.
	dummyAttackSkillID = 33538
	// dummyAttackActionMs is its column 13 action duration.
	dummyAttackActionMs = 3000
)

/*
================
dummyAttackRow

The row enterworld pins as a dummy attack: range 200, a 3 s action,
30 s reuse, AI weight 100, no hit.
================
*/
func dummyAttackRow() enterworld.SkillRow {
	return enterworld.SkillRow{
		ID: dummyAttackSkillID, Codename: "MSKILL_EV_DUMMY_ATTACK01", MonsterDummyAttack: true,
		TimingPinned: true, CoolTimeMs: 30000, ActionRangePinned: true, ActionRange: 200, AIWeight: 100,
		ActionCastingTimePinned: true, ActionDurationPinned: true, ActionDurationMs: dummyAttackActionMs,
	}
}

/*
================
dummyAttackFixture

The combat fixture's monster holding only the dummy attack, allowed to
play it or not.
================
*/
func dummyAttackFixture(t *testing.T, allowed bool) (*Runtime, *fakeClock, *enterworld.Character, monster.Instance) {
	t.Helper()
	rt, clock, c, m := newCombatTestRuntimeMonsterTuned(t, 100, 1, 0, func(ref *monster.MonsterRef) {
		if allowed {
			ref.Codename = "MOB_EV_WINTER_SNOWMAN"
		}
		ref.DefaultSkillIDs = [10]uint32{dummyAttackSkillID}
	})
	rt.deps.SkillData().(staticSkillSource)[dummyAttackSkillID] = dummyAttackRow()
	return rt, clock, c, m
}

/*
================
TestSnowSlaveDummyAttackStrikesNobody

A monster allowed the dummy attack plans it with the row's reach and
cooldown, and plays it at an adjacent target: the cast begins, releases
and closes when its action ends, the target keeps every hit point and
stays alive for the next swing.
================
*/
func TestSnowSlaveDummyAttackStrikesNobody(t *testing.T) {
	rt, clock, c, m := dummyAttackFixture(t, true)
	plan, ok := rt.MonsterAttackPlan(m, 0, simulation.AttackPick{Sample: .5})
	if !ok || plan.SkillID != dummyAttackSkillID || plan.SelfEffect || plan.Summon || plan.Reach != 200 ||
		plan.ActionLifecycleMs != dummyAttackActionMs {
		t.Fatalf("dummy plan = %+v ok %v", plan, ok)
	}
	hp := enterworld.CurrentHP(c)
	now := clock.NowMs()
	result := rt.MonsterBasicAttack(testDivision, m, enterworld.ObjectIDForCharacter(c), dummyAttackSkillID, now)
	if !result.Accepted || !result.TargetAlive || len(result.Private) != 0 {
		t.Fatalf("dummy attack result = %+v", result)
	}
	if len(result.Frames) != 2 || result.Frames[0].Opcode != wire.SkillCastSelfFrame(wire.SkillCastSuccess{}).Opcode ||
		result.Frames[1].Opcode != wire.SkillCastReleaseFrame(1, 0).Opcode {
		t.Fatalf("dummy attack frames = %+v", result.Frames)
	}
	if enterworld.CurrentHP(c) != hp {
		t.Fatalf("dummy attack hit: hp %d -> %d", hp, enterworld.CurrentHP(c))
	}
	live, _ := rt.Monsters.Get(testDivision, m.Gid)
	if live.SelfEffects != m.SelfEffects {
		t.Fatalf("dummy attack attached an effect: %+v", live.SelfEffects)
	}
}

/*
================
TestDummyAttackNeedsTheMonstersLeave

The same row on a monster not allowed it is no attack at all: no plan,
and a requested cast is refused without a frame.
================
*/
func TestDummyAttackNeedsTheMonstersLeave(t *testing.T) {
	rt, clock, c, m := dummyAttackFixture(t, false)
	if plan, ok := rt.MonsterAttackPlan(m, 0, simulation.AttackPick{Sample: .5}); ok {
		t.Fatalf("unallowed monster planned the dummy attack: %+v", plan)
	}
	result := rt.MonsterBasicAttack(testDivision, m, enterworld.ObjectIDForCharacter(c), dummyAttackSkillID, clock.NowMs())
	if result.Accepted || len(result.Frames) != 0 {
		t.Fatalf("unallowed dummy attack played: %+v", result)
	}
}
