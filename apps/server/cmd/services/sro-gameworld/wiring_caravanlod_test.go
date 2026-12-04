/*
===========================================================================

wiring_caravanlod_test.go - an agent nobody sees steps once a second

caravanAgentResting: an agent with no player in range and nothing
engaging it steps once per caravanFarStepIntervalMs, escorting or not;
a player nearing it, a fight or a player's hire brings it back to
every pass at once.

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
		if !game.caravanAgentResting(unit, now) {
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
		escorts string
		hirer   string
		want    int
	}{
		{"nobody near", nil, caravanai.StateTraveling, "", "", 1},
		{"escorting a Trader nobody sees", nil, caravanai.StateTraveling, "trader", "", 1},
		{"a player in range", []caravanai.Waypoint{far}, caravanai.StateTraveling, "", "", passes},
		{"in a fight", nil, caravanai.StateInCombat, "", "", passes},
		{"hired by a player", nil, caravanai.StateTraveling, "", "player", passes},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			game := &gameplayPlane{}
			game.caravanViewers = c.viewers
			unit := &caravanai.AgentUnit{Name: "agent", State: c.state, EscortingTrader: c.escorts, HiredBy: c.hirer,
				RegionID: lodTestRegion, X: 1000, Z: 1000}
			if got := lodTestSteps(game, unit); got != c.want {
				t.Fatalf("stepped %d of %d passes, want %d", got, passes, c.want)
			}
		})
	}
}
