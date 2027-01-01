/*
===========================================================================

wiring_caravansteps_test.go - the caravan hook's time is named by its parts

===========================================================================
*/
package main

import (
	"testing"
	"time"
)

/*
================
TestCaravanStepsNameTheWholePass

Every part reports in a pass over the shipped roster, each zone it opens is
closed again, and together the parts hold most of the hook's time, so a
stall cannot hide between them.
================
*/
func TestCaravanStepsNameTheWholePass(t *testing.T) {
	const passes, namedShare = 50, 0.5
	game, ticker := newCaravanBenchPlane(t)
	totals := map[string]time.Duration{}
	named, open := time.Duration(0), 0
	game.items.Steps.Total = func(name string, elapsed time.Duration) {
		totals[name] += elapsed
		named += elapsed
	}
	game.items.Steps.Zone = func(string) func() {
		open++
		return func() { open-- }
	}
	game.wireCaravanSteps()
	nowMs := int64(10_000)
	started := time.Now()
	for range passes {
		nowMs += 100
		game.caravanAgentsTick(ticker, nowMs)
	}
	whole := time.Since(started)
	for _, name := range []string{caravanPrepareStep, caravanObserveStep, caravanThreatStep, caravanDecideStep, caravanPublishStep, caravanActStep} {
		if _, seen := totals[name]; !seen {
			t.Errorf("%s never reported", name)
		}
	}
	if open != 0 {
		t.Errorf("%d zones left open", open)
	}
	t.Logf("%s of %s named: %v", named, whole, totals)
	if float64(named) < namedShare*float64(whole) {
		t.Errorf("the parts name %s of the hook's %s", named, whole)
	}
}
