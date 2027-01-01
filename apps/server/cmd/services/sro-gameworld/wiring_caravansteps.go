/*
===========================================================================

wiring_caravansteps.go - which part of the AI caravan step is slow

The caravan hook does several unlike things for every agent of the roster, so
its own time does not say where a stall came from. A pass adds up each part
over all agents and reports it once: in the tick flight dump's peakStep, in
the zone ledger, and in slow_hooks at the slow threshold. The sum names the
part whether one agent was slow or all of them were.

===========================================================================
*/
package main

import (
	"time"

	"opensro.online/server/internal/game/world/simulation"
)

// caravanSlowPrefix names the hook in front of its slow part.
const caravanSlowPrefix = "caravan-ai/"

// The parts of a pass, in the order they run. Prepare and finish run once,
// the others once for each agent.
const (
	caravanPrepare = iota
	caravanObserve
	caravanThreat
	caravanDecide
	caravanPublish
	caravanAct
	caravanFinish
	caravanPartCount
)

var caravanPartNames = [caravanPartCount]string{
	"caravanPrepare", "caravanObserve", "caravanThreat", "caravanDecide",
	"caravanPublish", "caravanAct", "caravanFinish",
}

/*
================
caravanPass

One pass over the roster: when its last part ended, and what each has taken.
================
*/
type caravanPass struct {
	now   func() time.Time
	last  time.Time
	spent [caravanPartCount]time.Duration
}

/*
================
newCaravanPass
================
*/
func newCaravanPass(now func() time.Time) caravanPass {
	return caravanPass{now: now, last: now()}
}

/*
================
caravanPass.lap

Gives the time since the last lap to part, so no time of the pass is without
a name.
================
*/
func (p *caravanPass) lap(part int) {
	at := p.now()
	p.spent[part] += at.Sub(p.last)
	p.last = at
}

/*
================
caravanPass.report

Ends the pass: what is left goes to finish, then every part is told once.
================
*/
func (p *caravanPass) report(steps *simulation.StepTimer) {
	p.lap(caravanFinish)
	for part, spent := range p.spent {
		if steps.Total != nil {
			steps.Total(caravanPartNames[part], spent)
		}
		if steps.Slow != nil && spent >= simulation.SlowHookThreshold {
			steps.Slow(caravanPartNames[part], spent)
		}
	}
}

/*
================
wireCaravanSteps

Sends the parts to the ledger the action steps report to, and a slow report
under their own hook's name. A plane without a hub (the wiring tests) has
nowhere to send the slow report.
================
*/
func (game *gameplayPlane) wireCaravanSteps() {
	game.caravanSteps.Total = game.items.Steps.Total
	if game.hub == nil {
		return
	}
	game.caravanSteps.Slow = func(name string, elapsed time.Duration) {
		game.hub.RecordSlowStep(caravanSlowPrefix+name, elapsed)
	}
}
