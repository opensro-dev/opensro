/*
===========================================================================

combo_resume_test.go - interrupted combos never start an unsolicited attack

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"testing"
	"time"
)

/*
================
TestComboResumeAfterKnockdown
================
*/
func TestComboResumeAfterKnockdown(t *testing.T) {
	for _, k := range []string{"existing", "other", "stopped", "no-basic", "vanilla", "queued"} {
		t.Run(k, func(t *testing.T) { exerciseComboResume(t, k) })
	}
}

/*
================
exerciseComboResume

Use the shipped chain and the real intent scheduler, including a queued press.
================
*/
func exerciseComboResume(t *testing.T, kind string) {
	t.Helper()
	const downMs = 3500
	rt, clock, c, target, learn := knockdownTestRuntime(t)
	rt.ComboResume = kind != "vanilla"
	skill := learn("SKILL_CH_SWORD_CHAIN_F_1S_01")
	gid := target.Gid
	if kind == "other" {
		gid++
	}
	if kind != "no-basic" {
		basic, _, _ := rt.resolveBasicAttack(c)
		rt.setCombatIntent(basicAttackIntent{DivisionID: testDivision, CharacterName: c.Name, TargetGid: gid, SkillID: basic.ID})
	}
	payload := wire.SkillAction{ActionId: skill, HasTarget: true, TargetGid: target.Gid}.Encode()
	if kind == "queued" {
		rt.HandleTargetInteract(testDivision, c, wire.BasicAttackEngage{TargetGid: gid}.Encode())
	}
	rt.HandleTargetInteract(testDivision, c, payload)
	for i := 0; i < 200; i++ {
		intent, _ := rt.combatIntentFor(testDivision, c.Name)
		if intent.ComboRootID != 0 {
			break
		}
		clock.now = clock.now.Add(10 * time.Millisecond)
		rt.TickHook()(clock.NowMs())
	}
	intent, _ := rt.combatIntentFor(testDivision, c.Name)
	if intent.ComboRootID == 0 {
		t.Fatal("chain never began")
	}
	start := clock.NowMs()
	target = rt.Monsters.InstancesInRegions(testDivision, []uint16{target.Spawn.RegionID})[0]
	if target.Gid != intent.TargetGid {
		t.Fatal("wrong test target")
	}
	mover, _ := rt.Monsters.Mover(testDivision, target.Gid)
	rt.Monsters.ApplyDamageSequence(testDivision, target.Gid, target.CurrentHP, []simulation.MonsterDamagePlan{{GID: target.Gid, Knockdown: &simulation.MonsterKnockdownPlan{Pose: mover.Pose, UntilMs: start + downMs}}})
	for i := 0; i < 60; i++ {
		clock.now = clock.now.Add(100 * time.Millisecond)
		tick := rt.TickHook()(clock.NowMs())
		current, ok := rt.combatIntentFor(testDivision, c.Name)
		if kind == "stopped" && current.ResumeBasic {
			rt.ClearCombatIntent(testDivision, c.Name)
		}
		if !tickStarted(tick) {
			continue
		}
		if clock.NowMs() < start+downMs || !ok || current.SingleCast || current.TargetGid != gid || (kind != "existing" && kind != "queued") {
			t.Fatalf("unexpected cast after %d ms: %+v", clock.NowMs()-start, current)
		}
		return
	}
	if kind == "existing" || kind == "queued" {
		t.Fatal("basic never resumed")
	}
}
