/*
===========================================================================

battlearena_busycount_test.go - the Flag rule's busy count outlives
the actions that raised it

The reference server keeps a fighter's busy count on the player: a pole
take whose carrier buff fails never lowers it, so the taker stays busy
until a clear; a relog is a new player object, whose count starts at
zero; and a dropped flag's take stops its taker before the take.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestArenaFlagFailedPoleTakeKeepsItsActorBusy

A pole take whose buff engage fails returns before the busy count's
decrement: the taker stays busy (their moves blocked) after the take
ends, until their death's clear lowers the count.
================
*/
func TestArenaFlagFailedPoleTakeKeepsItsActorBusy(t *testing.T) {
	rt, clock, match, red, blue := arenaFlagRedBlue(t)
	rt.deps.(*enterworld.Deps).Skills = codenameSkills{staticSkillSource{arenaFlagBuffID: arenaFlagBuffRow(0)}}
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	arenaRuleFiring(rt, clock, match)
	if _, running := match.flag.Action(white); running || match.flag.Carrying(red.ID) {
		t.Fatal("the failed take still runs or made a carrier")
	}
	if !rt.battleArenaFlagBusy(testDivision, red) || !rt.PlayerMovementBlocked(testDivision, red.Name) {
		t.Fatal("the failed take freed its actor: the reference server skips the busy decrement")
	}

	rt.battleArenaRecordDeath(testDivision, red, blue)
	if rt.battleArenaFlagBusy(testDivision, red) {
		t.Fatal("the death's clear left the failed taker busy")
	}
}

/*
================
TestArenaFlagSettledTakeFreesItsActor

A take whose buff engages lowers the count: the carrier is free.
================
*/
func TestArenaFlagSettledTakeFreesItsActor(t *testing.T) {
	rt, clock, match, red, _ := arenaFlagRedBlue(t)
	rt.deps.(*enterworld.Deps).Skills = codenameSkills{staticSkillSource{arenaFlagBuffID: arenaFlagBuffRow(921)}}
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	arenaRuleFiring(rt, clock, match)
	if !match.flag.Carrying(red.ID) || rt.battleArenaFlagBusy(testDivision, red) {
		t.Fatal("a settled take did not free its carrier")
	}
}

/*
================
TestArenaGroundFlagTakeStopsTheTaker

The ground take stops its taker before the take, as the reference
server's ground take does once reach passes: a walking, attacking
taker stands still with no command left.
================
*/
func TestArenaGroundFlagTakeStopsTheTaker(t *testing.T) {
	rt, clock, match, _, blue, ground := arenaFlagDroppedAt(t, func(match *battleArenaMatch) simulation.Spawn {
		return arenaPoleSpawn(match, arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral))
	})
	blue.NativeBodyStatus = 0
	arenaStandAt(rt, blue, arenaPoleSpawn(match, arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)))
	arenaFlagTick(rt, clock, 1)
	arenaWalkAndAttack(rt, clock, blue)
	if outcome, _ := rt.battleArenaFlagSelect(testDivision, blue, ground); outcome.Refusal != "" || !match.flag.Carrying(blue.ID) {
		t.Fatalf("the dropped flag was not taken (%q)", outcome.Refusal)
	}
	arenaStopped(t, rt, clock, blue, "the ground take")
}

/*
================
TestBattleArenaE2ERelogFreesABusyFighter

A fighter logs out while a take of theirs runs and back in before it
is due: the relog is a new player object, whose busy count starts at
zero, so the returning fighter is not busy.
================
*/
func TestBattleArenaE2ERelogFreesABusyFighter(t *testing.T) {
	fighters := arenaE2EFighters(8, 90, 1, "Busy")
	e := newArenaE2E(t, fighters...)
	for _, c := range fighters {
		e.applyAccepted(t, c, battlearena.ModeRandom, battlearena.RuleFlag)
	}
	e.closeWindow(arenaE2ESlots[0])
	match := e.matches()[0]
	taker := arenaE2ESides(match, fighters)[0][0]
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	e.tick(battlearena.StartCountdownMs)
	arenaStandAt(e.rt, taker, arenaPoleSpawn(match, white))
	e.tick(1)
	if outcome, _ := e.rt.battleArenaFlagSelect(testDivision, taker, arenaFlagGID(t, e.rt, match, white)); outcome.Refusal != "" {
		t.Fatalf("the take was refused: %q", outcome.Refusal)
	}
	if !e.rt.battleArenaFlagBusy(testDivision, taker) {
		t.Fatal("the taker is not busy")
	}

	e.relog(t, taker)
	if _, running := match.flag.Action(white); !running {
		t.Fatal("the take ended before the relog: the test wants it still running")
	}
	if e.rt.battleArenaFlagBusy(testDivision, taker) {
		t.Fatal("the relogged fighter is still busy: a new player object starts its count at zero")
	}
}
