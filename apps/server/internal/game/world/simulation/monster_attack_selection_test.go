package simulation

import (
	"opensro.online/server/internal/game/world/monster"
	"testing"
)

func TestChaseTicksRetainAttackWithoutChoiceDraws(t *testing.T) {
	ops, actor := monsterLegFixture(t, aggressiveTactics())
	choices, resolutions := 0, 0
	ops.AttackPlan = func(_ monster.Instance, requested uint32, pick AttackPick) (MonsterAttackPlan, bool) {
		if requested == 0 {
			choices++
		} else {
			resolutions++
			if requested != 7 || pick.Sample != 0 {
				t.Fatal("chase resolution re-entered randomized selection")
			}
		}
		return MonsterAttackPlan{SkillID: 7, Reach: 6, CooldownMs: 1000, ActionLifecycleMs: 500}, true
	}
	if !ops.Monsters.ArmRetaliation(monsterTestDivision, actor.Gid, PlayerObjectID(1)) {
		t.Fatal("retaliation refused")
	}
	target := playerPose{Gid: PlayerObjectID(1), Pose: Spawn{RegionID: monsterTestRegion, X: 1200, Y: 20, Z: 1000}, BodyRadius: 4}
	for tick := int64(100000); tick <= 100500; tick += 100 {
		ops.advanceInstance(monsterTestDivision, actor, []playerPose{target}, tick)
		mover, _ := ops.Monsters.Mover(monsterTestDivision, actor.Gid)
		if mover.Mode() != monster.MoverChasing || mover.AttackSkillID != 7 {
			t.Fatalf("retained chase not reached: %v/%d", mover.Mode(), mover.AttackSkillID)
		}
	}
	if choices != 1 || resolutions < 5 {
		t.Fatalf("choice/resolution counts=%d/%d", choices, resolutions)
	}
}

/*
================
TestSummonClassesSelectSummonBeforeConditionalAtGate

#5697 slice 4: the band (26600, Ivy) and ordered (113, Isyutaru)
classes run their summon pick before the conditional lane once the
damage gate trips (10% of max HP since the last summon); a declined
summon falls through to the conditional in the same selection, and
below the gate the conditional keeps its first place. The basic
class (26000) and the target class (38690, no shipped population)
never preempt, and a retained skill resolves before either lane.
================
*/
func TestSummonClassesSelectSummonBeforeConditionalAtGate(t *testing.T) {
	ivy := summonOrderFixture(t, "order-band", "MOB_AM_IVY", 26600)
	isya := summonOrderFixture(t, "order-ordered", "MOB_KK_ISYUTARU", 113)
	basic := summonOrderFixture(t, "order-basic", "MOB_AM_IVY", 26000)
	target := summonOrderFixture(t, "order-target", "MOB_SD_SETH", 38690)

	// Gate tripped, summon candidate present: the summon plan wins
	// and the conditional entry stays unspent.
	plan, ok := ivy.ops.selectMonsterAttack("order-band", &ivy.m, 0, monster.Pose{}, playerPose{}, 0)
	if !ok || !plan.Summon || plan.SkillID != 10524 || ivy.summons != 1 {
		t.Fatalf("band gate plan = %+v ok=%v summons=%d", plan, ok, ivy.summons)
	}
	if live, _ := ivy.state.Get("order-band", ivy.m.Gid); live.ConditionalUsed != 0 {
		t.Fatalf("summon spent the conditional: used=%d", live.ConditionalUsed)
	}
	// A retained skill resolves ahead of both lanes.
	plan, ok = ivy.ops.selectMonsterAttack("order-band", &ivy.m, 777, monster.Pose{}, playerPose{}, 0)
	if !ok || plan.SkillID != 777 || ivy.summons != 1 {
		t.Fatalf("retained plan = %+v ok=%v summons=%d", plan, ok, ivy.summons)
	}
	// Gate tripped, no summon candidate: the conditional fires in
	// the same selection, the native fallback.
	ivy.decline = true
	plan, ok = ivy.ops.selectMonsterAttack("order-band", &ivy.m, 0, monster.Pose{}, playerPose{}, 0)
	if !ok || plan.Summon || plan.SkillID != 10522 || ivy.summons != 2 {
		t.Fatalf("band fallback plan = %+v ok=%v summons=%d", plan, ok, ivy.summons)
	}
	if live, _ := ivy.state.Get("order-band", ivy.m.Gid); live.ConditionalUsed != 1 {
		t.Fatalf("fallback left the conditional unspent: used=%d", live.ConditionalUsed)
	}
	// Below the gate the probe never runs: the second conditional
	// entry fires with the summon lane willing again.
	ivy.decline = false
	ivy.m.DamageSinceSummon = 5
	plan, ok = ivy.ops.selectMonsterAttack("order-band", &ivy.m, 0, monster.Pose{}, playerPose{}, 0)
	if !ok || plan.Summon || plan.SkillID != 10523 || ivy.summons != 2 {
		t.Fatalf("below-gate plan = %+v ok=%v summons=%d", plan, ok, ivy.summons)
	}
	// The ordered class preempts the same way.
	plan, ok = isya.ops.selectMonsterAttack("order-ordered", &isya.m, 0, monster.Pose{}, playerPose{}, 0)
	if !ok || !plan.Summon || isya.summons != 1 {
		t.Fatalf("ordered gate plan = %+v ok=%v summons=%d", plan, ok, isya.summons)
	}
	// The basic and target classes keep the conditional first even
	// with the gate tripped and a summon willing.
	for name, f := range map[string]*summonOrderRig{"basic": basic, "target": target} {
		plan, ok = f.ops.selectMonsterAttack("order-"+name, &f.m, 0, monster.Pose{}, playerPose{}, 0)
		if !ok || plan.Summon || plan.SkillID != 10522 || f.summons != 0 {
			t.Fatalf("%s class plan = %+v ok=%v summons=%d, want the conditional first", name, plan, ok, f.summons)
		}
	}
}

// summonOrderRig is one selection-order fixture: a stored monster at
// 40% HP (its 50% conditional entries eligible) with 20% of its max
// HP in damage since the last summon (the gate tripped), plus the
// ops that select for it.
type summonOrderRig struct {
	state   *MonsterState
	ops     MonsterMoverOps
	m       monster.Instance
	summons int
	decline bool
}

/*
================
summonOrderFixture

One rig for the class named by codename and tactics: the codename
carries the summon policy the damage gate reads, the tactics ID the
factory class. Two conditional entries (10522, 10523 at 50%) ride
the nest beside a plain attack (777); the summon probe answers
10524 unless the rig declines.
================
*/
func summonOrderFixture(t *testing.T, division, codename string, tacticsID uint32) *summonOrderRig {
	t.Helper()
	rig := &summonOrderRig{state: damageTestState()}
	rig.m = firstDamageTestMonster(t, rig.state, division)
	rig.state.mu.Lock()
	pop := rig.state.populationForObject(division, rig.m.Gid)
	rig.m.Ref.Codename = codename
	rig.m.Ref.MaxHP = 100
	rig.m.CurrentHP = 40
	rig.m.DamageSinceSummon = 20
	rig.m.Ref.DefaultSkillIDs = [10]uint32{10522, 10523, 777}
	rig.m.Nest.RetailEvidence = true
	rig.m.Nest.HasControls = true
	rig.m.Nest.Controls = monster.TacticsControls{ID: tacticsID}
	rig.m.Nest.ConditionalSkills[0] = monster.ConditionalSkill{TacticsID: tacticsID, SkillID: 10522, Data: 50}
	rig.m.Nest.ConditionalSkills[1] = monster.ConditionalSkill{TacticsID: tacticsID, SkillID: 10523, Data: 50}
	pop.instances.set(rig.m.Gid, rig.m)
	rig.state.mu.Unlock()
	rig.ops = MonsterMoverOps{Monsters: rig.state, Rand: func() float64 { return .4 }}
	rig.ops.SummonPlan = func(monster.Instance, float64) (MonsterAttackPlan, bool) {
		rig.summons++
		if rig.decline {
			return MonsterAttackPlan{}, false
		}
		return MonsterAttackPlan{SkillID: 10524, Summon: true, CooldownMs: 1000, ActionLifecycleMs: 500}, true
	}
	rig.ops.AttackPlan = func(_ monster.Instance, requested uint32, _ AttackPick) (MonsterAttackPlan, bool) {
		if requested == 0 {
			return MonsterAttackPlan{SkillID: 777, Reach: 6, CooldownMs: 1000, ActionLifecycleMs: 500}, true
		}
		return MonsterAttackPlan{SkillID: requested, Reach: 6, CooldownMs: 1000, ActionLifecycleMs: 500}, true
	}
	return rig
}

func TestRetainedAttackResolutionConsumesNoSelectionOrJitterDraw(t *testing.T) {
	draws := 0
	ops := &MonsterMoverOps{Rand: func() float64 { draws++; return .5 }, AttackPlan: func(_ monster.Instance, requested uint32, pick AttackPick) (MonsterAttackPlan, bool) {
		if requested != 0 && (requested != 7 || pick.Sample != 0) {
			t.Fatal("retained skill entered randomized selection")
		}
		return MonsterAttackPlan{SkillID: 7, Reach: 20, CooldownMs: 1000, ActionLifecycleMs: 500}, true
	}}
	var mover monster.MoverState
	plan, ok := ops.selectMonsterAttack("", &monster.Instance{}, 0, monster.Pose{}, playerPose{}, 0)
	if !ok {
		t.Fatal("initial selection refused")
	}
	ops.adoptMonsterAttack(&mover, plan)
	if draws != 2 {
		t.Fatalf("choice plus adoption draws=%d", draws)
	}
	interval := mover.AttackIntervalMs
	for i := 0; i < 5; i++ {
		plan, ok = ops.selectMonsterAttack("", &monster.Instance{}, mover.AttackSkillID, monster.Pose{}, playerPose{}, 0)
		if !ok {
			t.Fatal("retained resolution refused")
		}
		ops.adoptMonsterAttack(&mover, plan)
		if draws != 2 || mover.AttackIntervalMs != interval {
			t.Fatal("retained skill consumed entropy or replaced its interval")
		}
	}
	// Existing action-completion ownership retires the selection; choosing
	// the same skill again is a new selection and must get a new interval.
	mover.AttackSkillID = 0
	plan, _ = ops.selectMonsterAttack("", &monster.Instance{}, 0, monster.Pose{}, playerPose{}, 0)
	ops.adoptMonsterAttack(&mover, plan)
	if draws != 4 {
		t.Fatalf("new selection draws=%d", draws)
	}
}
