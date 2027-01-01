/*
===========================================================================

wiring_caravansteps_test.go - the caravan hook's time is named by its parts

===========================================================================
*/
package main

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestCaravanPassNamesASpreadStall

Forty-eight agents at 3 ms each are no slow agent, yet together they are the
stall. The pass reports the part once with the whole sum, as slow, and no time
of the pass is left without a name.
================
*/
func TestCaravanPassNamesASpreadStall(t *testing.T) {
	const agents, each, rest = 48, 3 * time.Millisecond, 5 * time.Millisecond
	clock := time.Unix(0, 0)
	pass := newCaravanPass(func() time.Time { return clock })
	pass.lap(caravanPrepare)
	for range agents {
		pass.lap(caravanDecide)
		clock = clock.Add(each)
		pass.lap(caravanPublish)
	}
	clock = clock.Add(rest)
	totals, slow := map[string]time.Duration{}, map[string]time.Duration{}
	pass.report(&simulation.StepTimer{
		Total: func(name string, elapsed time.Duration) { totals[name] += elapsed },
		Slow:  func(name string, elapsed time.Duration) { slow[name] += elapsed },
	})
	if len(totals) != caravanPartCount || totals["caravanPublish"] != agents*each || totals["caravanFinish"] != rest {
		t.Fatalf("parts reported %v", totals)
	}
	if len(slow) != 1 || slow["caravanPublish"] != agents*each {
		t.Fatalf("slow parts %v", slow)
	}
}

/*
================
TestCaravanAgentsTickReportsItsParts

The real pass over the shipped roster reports every part once.
================
*/
func TestCaravanAgentsTickReportsItsParts(t *testing.T) {
	const passes = 25
	game, ticker := newCaravanBenchPlane(t)
	counts := map[string]int{}
	game.items.Steps.Total = func(name string, _ time.Duration) { counts[name]++ }
	game.wireCaravanSteps()
	nowMs := int64(10_000)
	for range passes {
		nowMs += 100
		game.caravanAgentsTick(ticker, nowMs)
	}
	for _, name := range caravanPartNames {
		if counts[name] == 0 || counts[name] != counts[caravanPartNames[caravanPrepare]] {
			t.Errorf("%s reported %d times in %d passes", name, counts[name], passes)
		}
	}
}
