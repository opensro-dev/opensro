/*
===========================================================================

skillobjects_steps_test.go - the skill-object hook names its steps

The skill-objects hook used to report only its own total: at 23 ms a
tick on the live shard it named nothing, and only a CPU profile found
the field scan inside it. Each object's pass and the viewer scope are
now step rows in the always-on zone ledger.

===========================================================================
*/
package action

import (
	"testing"
	"time"
)

/*
================
TestSkillObjectHookNamesItsSteps

A live field's pass is timed under skillObjectField and the viewer
scope under skillObjectScope, each once per pass.
================
*/
func TestSkillObjectHookNamesItsSteps(t *testing.T) {
	rt, clock, c, row := harmonyFixture(t)
	releaseHarmony(t, rt, clock, c, row)
	seen := map[string]int{}
	rt.Steps.Total = func(name string, _ time.Duration) { seen[name]++ }
	fieldPass(rt, clock)
	for _, step := range []string{skillObjectGateStep, skillObjectSnapshotStep, skillObjectRefreshStep, skillObjectSealStep} {
		if seen[step] != 1 {
			t.Fatalf("step %s expected once: %v", step, seen)
		}
	}
	if seen[skillObjectFieldStep] != 1 {
		t.Fatalf("field pass recorded %d time(s) under %q, want 1 (steps %v)", seen[skillObjectFieldStep], skillObjectFieldStep, seen)
	}
	if seen[skillObjectScopeStep] != 1 {
		t.Fatalf("viewer scope recorded %d time(s) under %q, want 1 (steps %v)", seen[skillObjectScopeStep], skillObjectScopeStep, seen)
	}
}

// A contended pass still reconciles visibility, but never seals or pulses.
func TestSkillObjectStepCoverageOnCut(t *testing.T) {
	rt, clock, c, row := harmonyFixture(t)
	releaseHarmony(t, rt, clock, c, row)
	seen := map[string]int{}
	rt.Steps.Total = func(name string, _ time.Duration) { seen[name]++ }
	release := rt.LockPublication(testDivision, "test")
	defer release()
	fieldPass(rt, clock)
	if rt.skillGateCuts != 1 || seen[skillObjectGateStep] != 1 || seen[skillObjectSnapshotStep] != 1 || seen[skillObjectRefreshStep] != 1 || seen[skillObjectScopeStep] != 1 || len(seen) != 4 {
		t.Fatalf("cut pass steps %v, cuts %d", seen, rt.skillGateCuts)
	}
}

/*
================
TestEmptySkillObjectPassDoesNotWaitForAdmission
================
*/
func TestEmptySkillObjectPassDoesNotWaitForAdmission(t *testing.T) {
	rt, clock, _, _ := harmonyFixture(t)
	release := rt.LockPublication(testDivision, "enterWorld")
	defer release()
	seen := map[string]int{}
	rt.Steps.Total = func(name string, _ time.Duration) { seen[name]++ }
	fieldPass(rt, clock)
	if rt.skillGateCuts != 0 || seen[skillObjectGateStep] != 0 || seen[skillObjectScopeStep] != 1 {
		t.Fatalf("idle pass steps %v, cuts %d", seen, rt.skillGateCuts)
	}
}

/*
================
TestSkillObjectCutReportsContendingPublisher
================
*/
func TestSkillObjectCutReportsContendingPublisher(t *testing.T) {
	rt, clock, c, row := harmonyFixture(t)
	releaseHarmony(t, rt, clock, c, row)
	rt.PublicationHold = func(string, time.Duration) {}
	observed := false
	rt.Steps.Slow = func(name string, elapsed time.Duration) {
		if name == "publicationWait.enterWorld" && elapsed > 0 {
			observed = true
		}
	}
	release := rt.LockPublication(testDivision, "enterWorld")
	defer release()
	fieldPass(rt, clock)
	if !observed {
		t.Fatal("no publication owner on contended field pass")
	}
}

/*
================
TestPublicationDeferralsCountTicksPerHook

Exercise the actual three hooks against one admission hold. A blocked
hook must leave its work pending without forcing another hook to wait.
================
*/
func TestPublicationDeferralsCountTicksPerHook(t *testing.T) {
	rt, clock, c, row := harmonyFixture(t)
	releaseHarmony(t, rt, clock, c, row)
	monsters, actions := rt.MonsterActionTickHook(), rt.TickHook()
	release := rt.LockPublication(testDivision, "enterWorld")
	done := make(chan struct{})
	go func() {
		defer close(done)
		for range maxTickGateCuts {
			monsters(clock.NowMs())
			actions(clock.NowMs())
			fieldPass(rt, clock)
		}
	}()
	select {
	case <-done:
		release()
	case <-time.After(2 * time.Second):
		release()
		<-done
		t.Fatal("multiple hooks spent the starvation allowance in one tick")
	}
	if rt.monsterGateCuts != maxTickGateCuts || rt.tickGateCuts != maxTickGateCuts || rt.skillGateCuts != maxTickGateCuts {
		t.Fatalf("cuts monster=%d action=%d skill=%d", rt.monsterGateCuts, rt.tickGateCuts, rt.skillGateCuts)
	}
}
