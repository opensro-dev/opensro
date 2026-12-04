/*
===========================================================================

wiring_caravanlod_test.go - an agent nobody sees steps once a second

caravanAgentResting: an agent no outdoor player stands near steps once
per caravanFarStepIntervalMs, whatever it is doing - travelling, a
fight or a hire; a player nearing it brings it back to every pass at
once. caravanQuiet: with no player outdoors at all the whole hook runs
once per that interval.

===========================================================================
*/

package main

import (
	"testing"

	"opensro.online/server/internal/game/caravanai"
)

const (
	// lodTestRegion is any outdoor region; the agent and viewers share it.
	lodTestRegion = 0x6060
	lodTestNowMs  = 50_000
)

/*
================
lodTestSteps

Which of the passes from lodTestNowMs, every caravanStepIntervalMs for
one far interval, the agent steps in.
================
*/
func lodTestSteps(game *gameplayPlane, unit *caravanai.AgentUnit) int {
	steps := 0
	for now := int64(lodTestNowMs); now < lodTestNowMs+caravanFarStepIntervalMs; now += caravanStepIntervalMs {
		if !game.caravanAgentResting(unit.Name, game.caravanAgentObserved(unit), now) {
			steps++
		}
	}
	return steps
}

/*
================
TestCaravanAgentRestsOnlyWhenNobodySeesIt
================
*/
func TestCaravanAgentRestsOnlyWhenNobodySeesIt(t *testing.T) {
	passes := int(caravanFarStepIntervalMs / caravanStepIntervalMs)
	near := caravanai.Waypoint{RegionID: lodTestRegion, X: 900, Z: 900}
	cases := []struct {
		name    string
		viewers []caravanai.Waypoint
		state   caravanai.AgentState
		hirer   string
		want    int
	}{
		{"nobody near", nil, caravanai.StateTraveling, "", 1},
		{"in a fight nobody sees", nil, caravanai.StateInCombat, "", 1},
		{"hired by a player who is away", nil, caravanai.StateTraveling, "player", 1},
		{"a player in range", []caravanai.Waypoint{near}, caravanai.StateTraveling, "", passes},
		{"in a fight a player sees", []caravanai.Waypoint{near}, caravanai.StateInCombat, "", passes},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			game := &gameplayPlane{}
			game.caravanViewers = c.viewers
			unit := &caravanai.AgentUnit{Name: "agent", State: c.state, HiredBy: c.hirer,
				RegionID: lodTestRegion, X: 1000, Z: 1000}
			if got := lodTestSteps(game, unit); got != c.want {
				t.Fatalf("stepped %d of %d passes, want %d", got, passes, c.want)
			}
		})
	}
}

/*
================
TestCaravanHookQuietWithNobodyOutdoors

With no outdoor viewer the hook runs once per far interval; a viewer
outdoors brings it back to every pass.
================
*/
func TestCaravanHookQuietWithNobodyOutdoors(t *testing.T) {
	game := &gameplayPlane{}
	runs := 0
	for now := int64(lodTestNowMs); now < lodTestNowMs+caravanFarStepIntervalMs; now += caravanStepIntervalMs {
		if !game.caravanQuiet(now) {
			runs++
		}
	}
	if runs != 1 {
		t.Fatalf("hook ran %d passes with nobody outdoors, want 1", runs)
	}
	game.caravanViewers = []caravanai.Waypoint{{RegionID: lodTestRegion}}
	if game.caravanQuiet(lodTestNowMs + caravanStepIntervalMs) {
		t.Fatal("hook stayed quiet with a player outdoors")
	}
}
