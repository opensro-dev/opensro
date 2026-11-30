/*
===========================================================================

battlearena_flag_phase_test.go - Battle Arena Flag touches across the
match's phases: the countdown, the play, the verdict and the close

The reference server hands every Flag object touch to the rule with no
match-state test; only the rule's tick, which runs from the begin to
the verdict, finishes a take or placement, and the verdict ends only
the first one still running.

===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
arenaFlagPhaseMatch

A fresh Flag match still in its countdown: the runtime, the clock, the
match, a red and a blue fighter, and every fighter.
================
*/
func arenaFlagPhaseMatch(t *testing.T) (*Runtime, *fakeClock, *battleArenaMatch, *enterworld.Character, *enterworld.Character, []*enterworld.Character) {
	t.Helper()
	fighters := arenaFighters(4, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskFlag}, arenaFlagBucket(fighters))
	match := onlyArenaMatch(t, rt)
	var red, blue *enterworld.Character
	for _, c := range fighters {
		if match.participants[c.ID].side == 0 && red == nil {
			red = c
		}
		if match.participants[c.ID].side == 1 && blue == nil {
			blue = c
		}
	}
	return rt, clock, match, red, blue, fighters
}

/*
================
arenaFlagHeard

Whether a touch's answer carries the Flag notice {0xFF, sub}.
================
*/
func arenaFlagHeard(outcome SelectOutcome, sub uint8) bool {
	want := wire.EncodeBattleArenaFlagEvent(sub)
	for _, frame := range outcome.Frames {
		if frame.Opcode == wire.OpBattleArenaNotice && bytes.Equal(frame.Payload, want) {
			return true
		}
	}
	return false
}

/*
================
arenaFlagTickTo

Runs the match tick at an absolute instant.
================
*/
func arenaFlagTickTo(rt *Runtime, clock *fakeClock, atMs int64) {
	arenaFlagTick(rt, clock, atMs-clock.NowMs())
}

/*
================
TestArenaFlagTouchBeginsInTheCountdown

A pole touch in the fifteen-second countdown begins its take ({0xFF,
0x82}) as in play; the take finishes only on the rule pacer's first
firing, more than a second after the begin, as the rule's tick does
not run before it.
================
*/
func TestArenaFlagTouchBeginsInTheCountdown(t *testing.T) {
	rt, clock, match, red, _, _ := arenaFlagPhaseMatch(t)
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	red.NativeBodyStatus = 0 // past the arrival's grace
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)
	if match.begun {
		t.Fatal("the match began at once")
	}
	outcome, handled := rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	if !handled || !arenaFlagHeard(outcome, wire.BattleArenaFlagActionBegun) {
		t.Fatal("a countdown touch of the flying centre pole began no take")
	}
	arenaFlagTickTo(rt, clock, match.beginMs-1)
	if match.flag.Carrying(red.ID) {
		t.Fatal("the take finished before the begin")
	}
	arenaFlagTickTo(rt, clock, match.beginMs+battlearena.RulePaceMs)
	if match.flag.Carrying(red.ID) {
		t.Fatal("the take finished before the pacer's first firing")
	}
	arenaFlagTickTo(rt, clock, match.beginMs+battlearena.RulePaceMs+1)
	if !match.flag.Carrying(red.ID) {
		t.Fatal("the countdown's take did not finish on the pacer's first firing")
	}
}

/*
================
TestArenaFlagVerdictEndsTakesAndHoldsNew

The verdict ends a take still running and frees its pole. A pole touch
after it still begins a take that never finishes and holds the pole
against another actor ({0xFF, 0x85}) until the close; the verdict's
outcome stands.
================
*/
func TestArenaFlagVerdictEndsTakesAndHoldsNew(t *testing.T) {
	rt, clock, match, red, _, fighters := arenaFlagPhaseMatch(t)
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	gid := arenaFlagGID(t, rt, match, white)
	var red2 *enterworld.Character
	for _, c := range fighters {
		if match.participants[c.ID].side == 0 && c != red && red2 == nil {
			red2 = c
		}
	}
	arenaFlagTickTo(rt, clock, match.endsMs-battlearena.FlagActionMs/2)
	red.NativeBodyStatus = 0
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)
	if outcome, _ := rt.battleArenaFlagSelect(testDivision, red, gid); !arenaFlagHeard(outcome, wire.BattleArenaFlagActionBegun) {
		t.Fatal("the take before the verdict did not begin")
	}
	arenaFlagTickTo(rt, clock, match.endsMs)
	if match.closeMs == 0 {
		t.Fatal("no verdict")
	}
	if _, running := match.flag.Action(white); running || match.flag.Poles[white].Busy != 0 {
		t.Fatal("the verdict left the running take and its pole held")
	}
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	if match.flag.Carrying(red.ID) || !match.flag.Poles[white].Flying {
		t.Fatal("the ended take finished after the verdict")
	}
	outcome := match.outcome
	score := match.score

	if outcome, _ := rt.battleArenaFlagSelect(testDivision, red, gid); !arenaFlagHeard(outcome, wire.BattleArenaFlagActionBegun) {
		t.Fatal("a pole touch after the verdict began no take")
	}
	red2.NativeBodyStatus = 0
	arenaStandAt(rt, red2, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	if second, _ := rt.battleArenaFlagSelect(testDivision, red2, gid); !arenaFlagHeard(second, battlearena.RefuseTakeBusy) {
		t.Fatal("the take after the verdict did not hold its pole against another actor")
	}
	if match.flag.Carrying(red.ID) || match.outcome != outcome || match.score != score {
		t.Fatal("a take after the verdict finished or changed the verdict")
	}
}

/*
================
TestArenaFlagVerdictEndsOnlyTheFirstAction

The verdict's clear frees the first pole with an action running and
stops its actor, then stops: a placement still running on a later pole
keeps it held and never finishes. Its actor's busy count is not
lowered by the close either: they stay busy until the evacuation moves
them off the match's layer.
================
*/
func TestArenaFlagVerdictEndsOnlyTheFirstAction(t *testing.T) {
	rt, clock, match, red, blue, _ := arenaFlagPhaseMatch(t)
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	bluePole := arenaPoleIndex(t, match, battlearena.PoleOwnerBlue)
	if bluePole < white {
		t.Fatal("the test wants the white pole ahead of the blue one")
	}
	arenaFlagTickTo(rt, clock, match.endsMs-battlearena.FlagActionMs/2)
	red.NativeBodyStatus = 0
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)
	if outcome, _ := rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white)); !arenaFlagHeard(outcome, wire.BattleArenaFlagActionBegun) {
		t.Fatal("the take before the verdict did not begin")
	}
	// A blue placement running on the blue pole at the same time (one
	// actor's placement and another's take run on two poles at once):
	// blue carries a dropped flag and begins the placement.
	match.mu.Lock()
	match.flag.Grounds = append(match.flag.Grounds, battlearena.GroundFlag{Live: true})
	match.flag.TouchGround(blue.ID, len(match.flag.Grounds)-1, false, true, clock.NowMs())
	if _, begun := match.flag.TouchPole(blue.ID, 1, bluePole, true, clock.NowMs()); begun != battlearena.TouchBegun {
		match.mu.Unlock()
		t.Fatal("blue's placement did not begin")
	}
	match.mu.Unlock()
	arenaWalkAndAttack(rt, clock, red)

	arenaFlagTickTo(rt, clock, match.endsMs)
	if match.closeMs == 0 {
		t.Fatal("no verdict")
	}
	if _, running := match.flag.Action(white); running {
		t.Fatal("the verdict left the first running take")
	}
	arenaStopped(t, rt, clock, red, "the verdict's clear")
	if rt.battleArenaFlagBusy(testDivision, red) {
		t.Fatal("the cleared taker stayed busy")
	}
	if action, running := match.flag.Action(bluePole); !running || action.Actor != blue.ID {
		t.Fatal("the verdict ended the placement on a later pole too")
	}
	if !rt.battleArenaFlagBusy(testDivision, blue) {
		t.Fatal("the placer of the later pole was freed by the verdict")
	}

	arenaFlagTick(rt, clock, battlearena.FlagActionMs+battlearena.RulePaceMs+1)
	if match.flag.Poles[bluePole].Flying {
		t.Fatal("the placement held past the verdict finished")
	}
	if !rt.battleArenaFlagBusy(testDivision, blue) {
		t.Fatal("the placer stopped being busy before the close")
	}
	clock.now = clock.now.Add(time.Duration(match.closeMs-clock.NowMs()) * time.Millisecond)
	if !rt.battleArenaFlagBusy(testDivision, blue) {
		t.Fatal("the close freed the placer: the reference server's close lowers no busy count")
	}
	// The close tick sends the end; the next one evacuates.
	arenaFlagTick(rt, clock, 1)
	arenaFlagTick(rt, clock, 0)
	if rt.battleArenaFlagBusy(testDivision, blue) {
		t.Fatal("the placer stayed busy after the evacuation")
	}
}

/*
================
TestArenaGroundFlagTakenAfterTheVerdict

A dropped flag is still taken on touch between the verdict and the
close; the carry changes no score and the verdict stands.
================
*/
func TestArenaGroundFlagTakenAfterTheVerdict(t *testing.T) {
	rt, clock, match, _, blue, ground := arenaFlagDroppedAt(t, func(match *battleArenaMatch) simulation.Spawn {
		return arenaPoleSpawn(match, arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral))
	})
	fall := arenaPoleSpawn(match, arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral))
	arenaFlagTickTo(rt, clock, match.endsMs)
	if match.closeMs == 0 {
		t.Fatal("no verdict")
	}
	outcome, score := match.outcome, match.score
	blue.NativeBodyStatus = 0
	arenaStandAt(rt, blue, fall)
	arenaFlagTick(rt, clock, 1)
	if answer, _ := rt.battleArenaFlagSelect(testDivision, blue, ground); answer.Refusal != "" || !match.flag.Carrying(blue.ID) {
		t.Fatalf("the dropped flag was not taken after the verdict (%q)", answer.Refusal)
	}
	if match.outcome != outcome || match.score != score {
		t.Fatal("the take after the verdict changed the verdict")
	}
}

/*
================
TestArenaFlagTouchAfterTheCloseDoesNothing

From the close the arena is gone: a touch begins nothing.
================
*/
func TestArenaFlagTouchAfterTheCloseDoesNothing(t *testing.T) {
	rt, clock, match, red, _, _ := arenaFlagPhaseMatch(t)
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	gid := arenaFlagGID(t, rt, match, white)
	arenaFlagTickTo(rt, clock, match.endsMs)
	red.NativeBodyStatus = 0
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	clock.now = clock.now.Add(time.Duration(battlearena.EvacuateAfterMs) * time.Millisecond)
	if outcome, _ := rt.battleArenaFlagSelect(testDivision, red, gid); arenaFlagHeard(outcome, wire.BattleArenaFlagActionBegun) {
		t.Fatal("a touch after the close began a take")
	}
	if _, running := match.flag.Action(white); running {
		t.Fatal("a touch after the close began a take")
	}
}
