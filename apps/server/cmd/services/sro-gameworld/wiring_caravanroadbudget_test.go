/*
===========================================================================

wiring_caravanroadbudget_test.go - every pending road search advances

The review of #6256 found the third of three concurrent searches granted
nothing for 100 ticks once the budget was halved. These tests drive the
budget the way the agent tick does (plan, then each caravan in roster
order) and hold every search to steady progress and the tick to its total.

===========================================================================
*/
package main

import (
	"fmt"
	"testing"
)

/*
================
roadBudgetTicks

Runs ticks agent ticks over count pending searches in fixed roster order
and returns each search's nodes and the longest run of ticks any search
was granted nothing.
================
*/
func roadBudgetTicks(t *testing.T, count, ticks int) ([]int, int) {
	t.Helper()
	game := gameplayPlane{caravanRoads: map[string]*caravanRoad{}}
	names := make([]string, count)
	for i := range names {
		names[i] = fmt.Sprintf("caravan-%02d", i)
		game.caravanRoads[names[i]] = &caravanRoad{}
	}
	granted := make([]int, count)
	idle := make([]int, count)
	longest := 0
	for range ticks {
		game.planCaravanRoadTick()
		spent := 0
		for i, name := range names {
			nodes := game.grantCaravanRoadNodes(game.caravanRoads[name])
			spent += nodes
			granted[i] += nodes
			idle[i]++
			if nodes > 0 {
				idle[i] = 0
			}
			longest = max(longest, idle[i])
		}
		if spent > caravanRoadTickBudget {
			t.Fatalf("one tick spent %d nodes over the %d budget", spent, caravanRoadTickBudget)
		}
	}
	return granted, longest
}

/*
================
TestCaravanRoadBudgetAdvancesEverySearch

Three searches (the review's case) each advance every tick; forty, more
than the budget has nodes, each wait at most one tick between grants.
================
*/
func TestCaravanRoadBudgetAdvancesEverySearch(t *testing.T) {
	granted, longest := roadBudgetTicks(t, 3, 100)
	if longest != 0 {
		t.Fatalf("a search went %d ticks with no nodes: %v", longest, granted)
	}
	if granted[0] != granted[2] {
		t.Fatalf("the roster's first and last search were granted %d and %d", granted[0], granted[2])
	}
	_, longest = roadBudgetTicks(t, 40, 100)
	if longest > 1 {
		t.Fatalf("with 40 searches one waited %d ticks in a row", longest)
	}
}

/*
================
TestCaravanRoadBudgetLoneSearchKeepsItsAllowance

One search alone keeps the full per-agent allowance it had before.
================
*/
func TestCaravanRoadBudgetLoneSearchKeepsItsAllowance(t *testing.T) {
	granted, _ := roadBudgetTicks(t, 1, 10)
	if granted[0] != 10*caravanRoadAgentTickNodes {
		t.Fatalf("a lone search got %d nodes in 10 ticks, want %d", granted[0], 10*caravanRoadAgentTickNodes)
	}
}
