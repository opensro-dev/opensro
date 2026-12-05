/*
===========================================================================

combatlead_test.go - a pursuit leg leads a moving target

The chase that stood between legs: a target running away at the
pursuer's speed was aimed at where it stood, so each 100 ms leg ended
short. Led, the leg reaches past one tick of running.

===========================================================================
*/
package simulation

import (
	"math"
	"testing"
)

const (
	// One region of the spacing tests; every pose here stays inside it.
	leadTestRegion = 0x62a8
	// The pursuer's run (RunSpeed) and a sword's stand-off (combatspacing_test.go).
	leadTestSpeed    = 50.0
	leadTestStandOff = 14.0
	// The re-steer tick between two samples.
	leadTestTickMs = 100
)

/*
================
TestLeadTargetAimsAheadOfARunningTarget
================
*/
func TestLeadTargetAimsAheadOfARunningTarget(t *testing.T) {
	actor := Spawn{RegionID: leadTestRegion, X: 900, Z: 458}
	// The target ran 4 units in the last tick: 40 units a second, away from the actor.
	previous := LeadSample{At: Spawn{RegionID: leadTestRegion, X: 936, Z: 458}, AtMs: 1000, Exists: true}
	target := Spawn{RegionID: leadTestRegion, X: 940, Z: 458}
	aim := LeadTarget(actor, target, previous, 1000+leadTestTickMs, leadTestSpeed, leadTestStandOff)
	// |40 + 40t - 50t| = 14 + ... meets at 40 + 40t - 50t = 14: t = 2.6 s, past the cap of 1 s.
	if want := 940.0 + 40*leadMaxSeconds; math.Abs(aim.X-want) > 0.01 || math.Abs(aim.Z-458) > 0.01 {
		t.Fatalf("aim = (%.2f, %.2f), want (%.2f, 458): the target's pose a second on", aim.X, aim.Z, want)
	}
	goal, disposition := CombatSpacing{ActorBodyRadius: 4, TargetBodyRadius: 6, ActionReach: 6}.ApproachGoal(actor, aim)
	if disposition != CombatApproachMove {
		t.Fatalf("disposition = %v, want move", disposition)
	}
	// Aimed at the target itself the leg ran 26 units, half a second; led it outlasts the tick.
	if legMs := WorldDistance2D(actor, goal) / leadTestSpeed * 1000; legMs <= leadTestTickMs*5 {
		t.Fatalf("leg runs %.0f ms, want longer than the unled 520 ms", legMs)
	}
}

/*
================
TestLeadTargetMeetsAnApproachingTarget
================
*/
func TestLeadTargetMeetsAnApproachingTarget(t *testing.T) {
	actor := Spawn{RegionID: leadTestRegion, X: 900, Z: 458}
	// 100 units off, coming at 30 a second: closing at 80, within 14 after 86 units, 1.075 s.
	previous := LeadSample{At: Spawn{RegionID: leadTestRegion, X: 1003, Z: 458}, AtMs: 1000, Exists: true}
	target := Spawn{RegionID: leadTestRegion, X: 1000, Z: 458}
	aim := LeadTarget(actor, target, previous, 1000+leadTestTickMs, leadTestSpeed, leadTestStandOff)
	if want := 1000 - 30*leadMaxSeconds; math.Abs(aim.X-want) > 0.01 {
		t.Fatalf("aim x = %.2f, want %.2f (capped at one second of approach)", aim.X, want)
	}
	near := LeadSample{At: Spawn{RegionID: leadTestRegion, X: 943, Z: 458}, AtMs: 1000, Exists: true}
	closer := Spawn{RegionID: leadTestRegion, X: 940, Z: 458}
	// 40 off, closing at 80: within 14 after 26 units, 0.325 s, where the target is at 930.25.
	aim = LeadTarget(actor, closer, near, 1000+leadTestTickMs, leadTestSpeed, leadTestStandOff)
	if math.Abs(aim.X-930.25) > 0.01 {
		t.Fatalf("aim x = %.2f, want the meeting pose 930.25", aim.X)
	}
}

/*
================
TestLeadTargetKeepsTheTargetWithoutAVelocity
================
*/
func TestLeadTargetKeepsTheTargetWithoutAVelocity(t *testing.T) {
	actor := Spawn{RegionID: leadTestRegion, X: 900, Z: 458}
	target := Spawn{RegionID: leadTestRegion, X: 940, Z: 458}
	cases := map[string]LeadSample{
		"first leg":  {},
		"stale":      {At: Spawn{RegionID: leadTestRegion, X: 930, Z: 458}, AtMs: 0, Exists: true},
		"teleported": {At: Spawn{RegionID: leadTestRegion, X: 600, Z: 458}, AtMs: 1000, Exists: true},
		"standing":   {At: target, AtMs: 1000, Exists: true},
	}
	for name, previous := range cases {
		aim := LeadTarget(actor, target, previous, 1000+leadTestTickMs, leadTestSpeed, leadTestStandOff)
		if WorldDistance2D(aim, target) > 0.01 {
			t.Fatalf("%s: aim moved %.2f units off the target, want the target itself", name, WorldDistance2D(aim, target))
		}
	}
}
