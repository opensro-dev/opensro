/*
===========================================================================

starterpremium_test.go - the week of Premium PLUS a new character starts with

Port-only (SRO_STARTER_PREMIUM). The gift only writes the record, so every
test enters the world through RestoreTimedSkillJobs, as a login does.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
)

const (
	starterWeek = StarterPremiumDays * 24 * time.Hour
	// starterPlusCourse is the shipped PLUS package's own four weeks.
	starterPlusCourse = 28 * 24 * time.Hour
)

/*
================
starterCharacter

A runtime whose one character was just created with the gift.
================
*/
func starterCharacter(t *testing.T) (*Runtime, *enterworld.Character, *fakeClock) {
	t.Helper()
	rt, c, clock := familyRuntime(t)
	rt.PremiumUpgrade = true
	rt.GrantStarterPremium(c)
	return rt, c, clock
}

/*
================
assertStarterEnds

Every part of the running premium ends at one moment.
================
*/
func assertStarterEnds(t *testing.T, c *enterworld.Character, want time.Time) {
	t.Helper()
	if c.PremiumClock == nil || len(c.ParamJobs) == 0 || len(c.CompositeJobs) == 0 {
		t.Fatalf("premium parts missing: clock %+v, jobs %+v, works %+v", c.PremiumClock, c.ParamJobs, c.CompositeJobs)
	}
	endMs := want.UnixMilli()
	if c.PremiumClock.EndUnixMs != endMs {
		t.Fatalf("daily clock ends at %d, want %d", c.PremiumClock.EndUnixMs, endMs)
	}
	for _, job := range c.ParamJobs {
		if job.EndUnixMs != endMs {
			t.Fatalf("%+v ends at %d, want %d", job, job.EndUnixMs, endMs)
		}
	}
	for _, work := range c.CompositeJobs {
		if work.EndUnixMs != endMs {
			t.Fatalf("%+v ends at %d, want %d", work, work.EndUnixMs, endMs)
		}
	}
}

func TestANewCharacterStartsWithAWeekOfPremiumPlus(t *testing.T) {
	rt, c, clock := familyRuntime(t)
	rt.PremiumUpgrade = true
	bag := len(c.MissionInventory)
	rt.GrantStarterPremium(c)
	assertStarterEnds(t, c, clock.Now().Add(starterWeek))
	if len(c.TimedSkillJobs) != 1 || c.TimedSkillJobs[0].SkillID != familyPlusSkill ||
		time.Duration(c.TimedSkillJobs[0].RemainingMs)*time.Millisecond != starterWeek {
		t.Fatalf("saved buff = %+v, want PLUS for %v", c.TimedSkillJobs, starterWeek)
	}
	if len(c.MissionInventory) != bag {
		t.Fatal("the gift put something in the bag")
	}
	clock.Advance(time.Hour)
	rt.RestoreTimedSkillJobs(testDivision, c.Name)
	assertPremiumBuffs(t, rt, c, familyPlusSkill, "the first world entry")
	// The hour before the first entry counts: the buff ends with the ticket.
	if left := time.Duration(c.TimedSkillJobs[0].RemainingMs) * time.Millisecond; left != starterWeek-time.Hour {
		t.Fatalf("buff left = %v, want %v", left, starterWeek-time.Hour)
	}
}

func TestTheStarterWeekEndsWhileTheOwnerIsAway(t *testing.T) {
	rt, c, clock := starterCharacter(t)
	clock.Advance(starterWeek + time.Minute)
	rt.RestoreTimedSkillJobs(testDivision, c.Name)
	if got := premiumBuffs(rt, c); len(got) != 0 {
		t.Fatalf("Premium buffs after the week = %v, want none", got)
	}
	if premiumRunning(c, clock.Now().UnixMilli()) {
		t.Fatal("the EXP bonus outlived the week")
	}
}

func TestPremiumPlusUsedInTheStarterWeekKeepsTheDaysLeft(t *testing.T) {
	rt, c, clock := starterCharacter(t)
	rt.RestoreTimedSkillJobs(testDivision, c.Name)
	weekEnd := clock.Now().Add(starterWeek)
	clock.Advance(48 * time.Hour)
	mustUsePackage(t, rt, c, familyFirstSlot, familyPackage(t, rt, familyPlusPackage))
	assertPremiumBuffs(t, rt, c, familyPlusSkill, "PLUS over the starter week")
	if want := weekEnd.Add(starterPlusCourse).UnixMilli(); c.PremiumClock.EndUnixMs != want {
		t.Fatalf("PLUS ends at %d, want %d: four weeks and the days left", c.PremiumClock.EndUnixMs, want)
	}
}

func TestAWeakerPremiumIsKeptDuringTheStarterWeek(t *testing.T) {
	rt, c, clock := starterCharacter(t)
	rt.RestoreTimedSkillJobs(testDivision, c.Name)
	clock.Advance(time.Hour)
	out := usePackage(rt, c, familyFirstSlot, familyPackage(t, rt, familySilverPackage))
	if code := itemUseFailureCode(out); code != errCodePremiumActive {
		t.Fatalf("Silver Time in the starter week = code %#x / %q, want the premium-active refusal", code, out.DiagnosticRefusal)
	}
	if last := c.MissionInventory[len(c.MissionInventory)-1]; last.Codename != familySilverPackage {
		t.Fatal("the refused Silver Time was used up")
	}
}

func TestStarterPremiumWithoutItsPackageGrantsNothing(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	rt.GrantStarterPremium(c)
	if c.PremiumClock != nil || len(c.ParamJobs) != 0 || len(c.CompositeJobs) != 0 || len(c.TimedSkillJobs) != 0 {
		t.Fatalf("a missing package left a half premium: %+v", c.ParamJobs)
	}
}
