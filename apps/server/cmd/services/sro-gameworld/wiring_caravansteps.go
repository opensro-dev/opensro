/*
===========================================================================

wiring_caravansteps.go - which part of the AI caravan step is slow

The caravan hook does several unlike things for every agent of the roster, so
its own time does not say where a stall came from. These timers name the part:
in the tick flight dump's peakStep, in the zone ledger, and in slow_hooks when
one agent's part alone runs to the slow threshold.

===========================================================================
*/
package main

import "time"

// caravanSlowPrefix names the hook in front of its slow step.
const caravanSlowPrefix = "caravan-ai/"

// The parts of one agent step, in the order they run. The first runs once for
// the pass, the others once for each agent.
const (
	caravanPrepareStep = "caravanPrepare"
	caravanObserveStep = "caravanObserve"
	caravanThreatStep  = "caravanThreat"
	caravanDecideStep  = "caravanDecide"
	caravanPublishStep = "caravanPublish"
	caravanActStep     = "caravanAct"
)

/*
================
wireCaravanSteps

Gives the caravan timers the same ledger and timeline the action steps report
to, and a slow report under their own hook's name. A plane without a hub (the
wiring tests) has nowhere to send the slow report.
================
*/
func (game *gameplayPlane) wireCaravanSteps() {
	game.caravanSteps.Zone = game.items.Steps.Zone
	game.caravanSteps.Total = game.items.Steps.Total
	if game.hub == nil {
		return
	}
	game.caravanSteps.Slow = func(name string, elapsed time.Duration) {
		game.hub.RecordSlowStep(caravanSlowPrefix+name, elapsed)
	}
}
