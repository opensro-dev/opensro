/*
===========================================================================

wiring_caravanstops_test.go - every caravan route reaches its optional stops

A trader that stands still for optionalStopPatience on the way to an
optional (Scenic) stop skips it and the run goes on, so an unreachable stop
never fails a delivery: it only takes the detour away without a trace
(#6884). This test walks every shipped route with that rule and names each
stop a trader would skip.

===========================================================================
*/
package main

import (
	"fmt"
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// How many ticks a trader stands before it skips an optional stop
	// (caravanai advanceAlongRouteLocked: 4 s of 100 ms ticks) and how far
	// it must get for the wait to start over (noteProgress).
	optionalStopPatience = 40
	optionalStopProgress = 5
	// A loaded Buffalo's walk and one search's share of a busy tick, as in
	// checkCaravanShippedActors.
	stopWalkStep   = 4.2
	stopRoadNodes  = 4
	stopLegMaxTick = 36000
)

/*
================
shippedRoadPlane

The gameplay plane's movement half on the shipped world, and the caravan
routes built from it.
================
*/
func shippedRoadPlane(t *testing.T) (*gameplayPlane, caravanai.Config) {
	t.Helper()
	paths := gamedatatest.Paths(t)
	deps := &enterworld.Deps{Items: enterworld.NewTextdataItems(paths.TextdataDir)}
	game := &gameplayPlane{divisionID: "caravan-stops", deps: deps, items: action.NewRuntime(deps, nil)}
	game.water = movement.NewAuthorityValidator(paths.WorldAuthorityDir)
	game.movement = movement.NewRuntime(deps, game.items.Worlds)
	game.movement.Nav = game.water
	game.movement.PathGuard = movement.NewPathGuardFromEnv(game.water)
	game.movement.ClientClip = movement.NewClientClipFromEnv(game.water)
	if err := configureThiefCartTownAreas(game.items, game.movement, paths.TextdataDir); err != nil {
		t.Fatal(err)
	}
	game.items.NpcRoster = simulation.LoadNpcWorldRoster(paths.TextdataDir)
	if err := game.items.ConfigurePortals(paths.TextdataDir); err != nil {
		t.Fatal(err)
	}
	cfg := caravanai.Config{Enabled: true}
	if err := game.configureCaravanHighway(&cfg); err != nil {
		t.Fatal(err)
	}
	return game, cfg
}

/*
================
walkStopLeg

Walks one leg as a trader does and returns where it ended and whether it
arrived before it stood still for patience ticks.
================
*/
func walkStopLeg(game *gameplayPlane, name string, at, target caravanai.Waypoint, patience int) (caravanai.Waypoint, bool) {
	mark, stood := at, 0
	for range stopLegMaxTick {
		game.caravanRoadBudgeted = true
		game.caravanRoadBudget, game.caravanRoadShare = stopRoadNodes, stopRoadNodes
		next, arrived := game.caravanMoveStep(name, at, target, stopWalkStep)
		at = next
		if arrived {
			return at, true
		}
		stood++
		if caravanai.WaypointDistance(at, mark) >= optionalStopProgress {
			mark, stood = at, 0
		}
		if stood >= patience {
			return at, false
		}
	}
	return at, false
}

/*
================
TestCaravanRoutesReachOptionalStops
================
*/
func TestCaravanRoutesReachOptionalStops(t *testing.T) {
	game, cfg := shippedRoadPlane(t)
	for pair, routes := range cfg.Routes {
		// The Jangan-Hotan routes are these joined at Donwhang.
		if pair[0] != caravanai.TownDonwhang && pair[1] != caravanai.TownDonwhang {
			continue
		}
		for variant, points := range routes {
			name := fmt.Sprintf("%s-%s-%d", pair[0], pair[1], variant)
			t.Run(name, func(t *testing.T) {
				at := points[0]
				for i := 1; i < len(points); i++ {
					target := points[i]
					if target.FerryTargetID != 0 {
						at = target
						continue
					}
					patience := stopLegMaxTick
					if target.Scenic {
						patience = optionalStopPatience
					}
					next, arrived := walkStopLeg(game, name, at, target, patience)
					if !arrived {
						t.Errorf("%s (region %d) is not reached from waypoint %d: held at region %d x=%.1f z=%.1f", target.Name, target.RegionID, i-1, next.RegionID, next.X, next.Z)
					}
					at = next
				}
			})
		}
	}
}
