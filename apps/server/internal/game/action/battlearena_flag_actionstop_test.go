/*
===========================================================================

battlearena_flag_actionstop_test.go - a Battle Arena flag action stops
and holds its actor

The reference server stops a flag take's or placement's actor at the
start, at the end and at every clear, and holds them busy while an
action of theirs runs: their moves are dropped and their selects and
action commands refused. A logged-out carrier's drop is the port's
deliberate deviation and is pinned here too.

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
arenaFlagActionMatch

A begun Flag match with its red fighter standing on the white pole,
the pose sampled: the runtime, clock, pushes, match, red and the
white pole's index.
================
*/
func arenaFlagActionMatch(t *testing.T) (*Runtime, *fakeClock, *arenaPushes, *battleArenaMatch, *enterworld.Character, int) {
	t.Helper()
	fighters := arenaFighters(4, 40)
	rt, clock, pushes := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskFlag}, arenaFlagBucket(fighters))
	match := onlyArenaMatch(t, rt)
	red := fighters[0]
	if match.participants[red.ID].side != 0 {
		red = fighters[1]
	}
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs)
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)
	return rt, clock, pushes, match, red, white
}

/*
================
arenaWalkAndAttack

Sets a fighter walking a short way from where they stand, with a basic
attack command pending.
================
*/
func arenaWalkAndAttack(rt *Runtime, clock *fakeClock, c *enterworld.Character) {
	now := clock.NowMs()
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(w *simulation.WorldState) {
			from := w.Spawn
			w.Spawn.X += 4
			w.MoveSegment = &simulation.MoveSegment{From: from, StartedAtMs: now - 1000, ArrivesAtMs: now + 100_000}
		})
	rt.setCombatIntent(basicAttackIntent{DivisionID: testDivision, CharacterName: c.Name, TargetGid: 7})
}

/*
================
arenaStopped

Fails unless a fighter stands still with no attack command pending.
================
*/
func arenaStopped(t *testing.T, rt *Runtime, clock *fakeClock, c *enterworld.Character, when string) {
	t.Helper()
	world := rt.Worlds.Snapshot(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) })
	if world.MovingAt(clock.NowMs()) {
		t.Fatalf("%s: the actor kept walking", when)
	}
	if _, pending := rt.combatIntentFor(testDivision, c.Name); pending {
		t.Fatalf("%s: the actor's attack command survived", when)
	}
}

/*
================
TestArenaFlagTakeStartStopsItsActor

A walking, attacking fighter who begins a take stands still with no
command left, and hears the stop after the {0xFF, 0x82} begin notice.
================
*/
func TestArenaFlagTakeStartStopsItsActor(t *testing.T) {
	rt, clock, _, match, red, white := arenaFlagActionMatch(t)
	arenaWalkAndAttack(rt, clock, red)

	outcome, handled := rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	if !handled || outcome.Refusal != "" {
		t.Fatalf("the take was refused: %q", outcome.Refusal)
	}
	arenaStopped(t, rt, clock, red, "the take's start")
	begin, stop := -1, -1
	for index, frame := range outcome.Frames {
		switch {
		case frame.Opcode == wire.OpBattleArenaNotice && bytes.Equal(frame.Payload, wire.EncodeBattleArenaFlagEvent(wire.BattleArenaFlagActionBegun)):
			begin = index
		case frame.Opcode == wire.OpObjectSourceCorrection && stop < 0:
			stop = index
		}
	}
	if begin < 0 || stop < begin {
		t.Fatalf("frames %+v: want the begin notice, then the stop", outcome.Frames)
	}
}

/*
================
TestArenaFlagActionHoldsItsActorBusy

While a take runs its actor's moves are dropped, a select is answered
{2, 6} and an action command result 3 error 4; once it finishes they
are free again.
================
*/
func TestArenaFlagActionHoldsItsActorBusy(t *testing.T) {
	rt, clock, _, match, red, white := arenaFlagActionMatch(t)
	redPole := arenaPoleIndex(t, match, battlearena.PoleOwnerRed)
	if rt.PlayerMovementBlocked(testDivision, red.Name) {
		t.Fatal("an idle fighter's move was blocked")
	}
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))

	if !rt.PlayerMovementBlocked(testDivision, red.Name) {
		t.Fatal("the taker's move was admitted")
	}
	selected := rt.HandleObjectSelect(testDivision, red, selectBody(arenaFlagGID(t, rt, match, redPole)))
	if len(selected.Frames) != 1 || selected.Frames[0].Opcode != wire.OpObjectSelectResult ||
		!bytes.Equal(selected.Frames[0].Payload, []byte{2, selectFlagActionBusy}) || selected.Selected != 0 {
		t.Fatalf("the taker's select answered %+v, want the busy refusal {2, 6}", selected.Frames)
	}
	want := wire.NoticeActionState(0, flagActionBusyActionError).Encode()
	attack := rt.HandleTargetInteract(testDivision, red, (wire.SkillAction{ActionId: 1, HasTarget: true, TargetGid: 7}).Encode())
	if len(attack.Frames) != 1 || attack.Frames[0].Opcode != wire.OpActionState || !bytes.Equal(attack.Frames[0].Payload, want) {
		t.Fatalf("the taker's action command answered %+v, want result 3 error 4", attack.Frames)
	}

	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	arenaRuleFiring(rt, clock, match)
	if !match.flag.Carrying(red.ID) {
		t.Fatal("the take did not finish")
	}
	if rt.PlayerMovementBlocked(testDivision, red.Name) || rt.battleArenaFlagBusy(testDivision, red) {
		t.Fatal("the carrier stayed busy after the take")
	}
}

/*
================
TestArenaFlagActionEndStopsItsActor

A take's end stops its actor again before it finishes: a command and
a walk set while it ran are gone once the take completes, and the
actor hears the stop.
================
*/
func TestArenaFlagActionEndStopsItsActor(t *testing.T) {
	rt, clock, pushes, match, red, white := arenaFlagActionMatch(t)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs-1)
	if match.flag.Carrying(red.ID) {
		t.Fatal("the take finished before its five seconds")
	}
	arenaWalkAndAttack(rt, clock, red)
	before := len(pushes.byName[red.Name])

	arenaFlagTick(rt, clock, 1)
	arenaRuleFiring(rt, clock, match)
	if !match.flag.Carrying(red.ID) {
		t.Fatal("the take did not finish")
	}
	arenaStopped(t, rt, clock, red, "the take's end")
	if _, ok := findCorrection(pushes.byName[red.Name][before:]); !ok {
		t.Fatal("the taker did not hear the end's stop")
	}
}

/*
================
TestArenaFlagCarryTimeoutStopsTheCarrier

The carry's timeout drop clears the carrier's actions as every clear
does: a walking, attacking carrier stands still with no command left.
================
*/
func TestArenaFlagCarryTimeoutStopsTheCarrier(t *testing.T) {
	rt, clock, pushes, match, red, white := arenaFlagActionMatch(t)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	arenaFlagTick(rt, clock, battlearena.FlagCarryMs)
	arenaWalkAndAttack(rt, clock, red)

	arenaRuleFiring(rt, clock, match)
	if match.flag.Carrying(red.ID) || !pushes.has(red.Name, 0xFF, wire.BattleArenaFlagDropped) {
		t.Fatal("the carry past sixty seconds did not drop")
	}
	arenaStopped(t, rt, clock, red, "the carry's timeout drop")
}

/*
================
TestArenaFlagLoggedOutCarrierDropsTheFlag

DELIBERATE PORT DEVIATION, not native (owner decision 2026-11-28): a
carrier who logs out drops the flag at the logout itself, where they
logged out, and everyone still in the match hears the drop. Natively
the logout drops nothing and the carry sweep erases the carry without a
drop, losing the flag.
================
*/
func TestArenaFlagLoggedOutCarrierDropsTheFlag(t *testing.T) {
	rt, clock, pushes, match, red, white := arenaFlagActionMatch(t)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	arenaRuleFiring(rt, clock, match)
	if !match.flag.Carrying(red.ID) {
		t.Fatal("no carrier to log out")
	}

	rt.ForgetCharacterSession(testDivision, red.Name, uint64(red.ID))
	if match.flag.Carrying(red.ID) {
		t.Fatal("the logged-out carrier kept the flag after the logout")
	}
	if len(match.flag.Grounds) != 1 || !match.flag.Grounds[0].Live {
		t.Fatal("the logged-out carrier's flag was lost instead of dropped")
	}
	for name := range pushes.byName {
		if name != red.Name && pushes.has(name, 0xFF, wire.BattleArenaFlagDropped) {
			return
		}
	}
	t.Fatal("nobody heard the logged-out carrier's drop {0xFF, 0x83}")
}
