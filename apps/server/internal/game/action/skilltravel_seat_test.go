/*
===========================================================================

skilltravel_seat_test.go - a teleport lands on the cell nearest its height

#6107: on Lord Yarkan's arena deck (region 0x697E) a Wizard's teleport walk
clipped at the deck's edge, and the quantized point lay just off the deck:
the fresh FindNavCell query no longer saw the deck there and answered with
the terrain 245 units below, inside a closed pocket under the arena. The
fake world here holds that layering: the walk's own resting cell (the deck)
resolves only with its owner as the hint; the fresh query finds terrain.

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

// The fake arena's heights: the deck the walk rests on and the terrain under it.
const (
	arenaDeckY    = 583.59
	arenaTerrainY = 338.53
	templeDeckY   = -30.0
	templeGroundY = -111.0
)

/*
================
layeredResolve

The fake world's cell query: an object hint keeps deckY, no hint or a
terrain hint answers freshY with freshOwner.
================
*/
func layeredResolve(deckY, freshY float64, freshOwner simulation.NavOwner) func(simulation.Spawn, simulation.NavOwner) (simulation.NavOwner, float64, bool) {
	return func(_ simulation.Spawn, hint simulation.NavOwner) (simulation.NavOwner, float64, bool) {
		if hint.Kind == simulation.NavOwnerObject {
			return hint, deckY, true
		}
		if hint.Kind == simulation.NavOwnerTerrain {
			return hint, templeGroundY, true
		}
		return freshOwner, freshY, true
	}
}

/*
================
TestTeleportSeatKeepsTheCellNearestItsHeight
================
*/
func TestTeleportSeatKeepsTheCellNearestItsHeight(t *testing.T) {
	deck := simulation.NavOwner{Kind: simulation.NavOwnerObject}
	terrain := simulation.TerrainOwner()
	from := simulation.Spawn{RegionID: 0x697E, X: 1254.2, Y: 586.1, Z: 898.1}
	for _, c := range []struct {
		name       string
		rest       simulation.NavOwner
		resolve    func(simulation.Spawn, simulation.NavOwner) (simulation.NavOwner, float64, bool)
		requestedY float64
		wantKind   simulation.NavOwnerKind
		wantY      float64
	}{
		// #6107: aimed at the deck, the deck the walk rests on wins over the terrain far below.
		{"arena deck aim", deck, layeredResolve(arenaDeckY, arenaTerrainY, terrain), 506, simulation.NavOwnerObject, arenaDeckY},
		// Aimed at the ground under the deck, the ground is nearer: the native rule stands.
		{"arena ground aim", deck, layeredResolve(arenaDeckY, arenaTerrainY, terrain), 340, simulation.NavOwnerTerrain, arenaTerrainY},
		// #3927: a walk resting on the ground under a deck, aimed at the deck, lands on the deck.
		{"temple deck aim", terrain, layeredResolve(0, templeDeckY, deck), templeDeckY, simulation.NavOwnerObject, templeDeckY},
	} {
		rt, _, _, _ := newCombatTestRuntime(t, 100)
		rt.ConstrainMovement = nil
		rt.ResolveNavOwner = c.resolve
		rest := c.rest
		rt.ConstrainWalk = func(_ string, from simulation.Spawn, _ simulation.NavOwner, _ simulation.Spawn) (simulation.Spawn, simulation.NavWalk, *simulation.MoveError) {
			return from, simulation.NavWalk{Rest: rest}, nil
		}
		to := from
		to.Y = c.requestedY
		plan, ok := rt.planSkillSeat("c", from, rest, to, landClicked)
		if !ok || plan.owner.Kind != c.wantKind || plan.to.Y != c.wantY {
			t.Fatalf("%s: seat ok=%v owner %v y %v, want owner %v y %v", c.name, ok, plan.owner.Kind, plan.to.Y, c.wantKind, c.wantY)
		}
	}
}
