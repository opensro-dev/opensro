/*
===========================================================================

wiring_caravanlod_test.go - an agent nobody sees steps once a second

caravanAgentResting: an agent with no player in range, nothing in
sight and nothing engaging it steps once per caravanFarStepIntervalMs;
a player nearing it, another agent in sight or a fight brings it back
to every pass at once.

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
func lodTestSteps(game *gameplayPlane, unit *caravanai.AgentUnit, nearby []caravanai.ObservedPlayer) int {
	steps := 0
	for now := int64(lodTestNowMs); now < lodTestNowMs+caravanFarStepIntervalMs; now += caravanStepIntervalMs {
		if !game.caravanAgentResting(unit, nearby, now) {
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
	far := caravanai.Waypoint{RegionID: lodTestRegion, X: 900, Z: 900}
	cases := []struct {
		name    string
		viewers []caravanai.Waypoint
		state   caravanai.AgentState
		nearby  []caravanai.ObservedPlayer
		want    int
	}{
		{"nobody near", nil, caravanai.StateTraveling, nil, 1},
		{"a player in range", []caravanai.Waypoint{far}, caravanai.StateTraveling, nil, passes},
		{"another agent in sight", nil, caravanai.StateTraveling, []caravanai.ObservedPlayer{{Name: "other"}}, passes},
		{"in a fight", nil, caravanai.StateInCombat, nil, passes},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			game := &gameplayPlane{}
			game.caravanViewers = c.viewers
			unit := &caravanai.AgentUnit{Name: "agent", State: c.state, RegionID: lodTestRegion, X: 1000, Z: 1000}
			if got := lodTestSteps(game, unit, c.nearby); got != c.want {
				t.Fatalf("stepped %d of %d passes, want %d", got, passes, c.want)
			}
		})
	}
}
