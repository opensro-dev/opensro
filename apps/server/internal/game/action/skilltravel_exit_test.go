/*
===========================================================================

skilltravel_exit_test.go - a position skill never lands where no walk leaves

#2807: Aerial Teleport seated a character on a tree's standable object cell,
which every walk leg clips at its edge. The fake world here holds one such
tree: a walk may enter it, no leg may leave it. A landing on it is pulled
back along the chord to a seat with an exit; with no such seat the cast is
refused.

===========================================================================
*/

package action

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// treeX, treeZ and treeRadius place the trap disc of the fake world.
const treeX, treeZ, treeRadius = 600.0, 300.0, 20.0

// BR-261227-0242-4D23, the sealed tree surface and an actual skill stop.
const (
	treeRegion                      = 0x6399
	treeAsset                       = 861
	treeSeatX, treeSeatY, treeSeatZ = 885, 200.67266845703125, 1481
)

/*
================
TestSkillTravelSealedTree

The reported deck has room to walk but no exit. The same horizontal
point on the ground below must remain available.
================
*/
func TestSkillTravelSealedTree(t *testing.T) {
	v := movement.NewAuthorityValidator(gamedatatest.Paths(t).WorldAuthorityDir)
	at := simulation.Spawn{RegionID: treeRegion, X: treeSeatX, Y: treeSeatY, Z: treeSeatZ}
	if asset, inside := v.InsideClosedObject(at); !inside || asset != treeAsset {
		t.Fatalf("expected the sealed tree, got asset %d inside %v", asset, inside)
	}
	rt := &Runtime{InsideClosedObject: v.InsideClosedObject}
	rt.ConstrainMovement = func(_ string, _, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) {
		return to, nil
	}
	if rt.landingHasExit("c", skillTravelPlan{to: at}) {
		t.Fatal("a short step inside the tree counted as an exit")
	}
	ground, found := v.WalkableTerrainHeightAt(at.RegionID, at.X, at.Z)
	at.Y = ground
	if !found || !rt.landingHasExit("c", skillTravelPlan{to: at}) {
		t.Fatal("the terrain below the tree was excluded")
	}
}

/*
================
TestSkillMoveChecksEverySeat

Even when local walking succeeds, pull back to a safe seat or decline
the whole cast. A character already trapped may still reach open ground.
================
*/
func TestSkillMoveChecksEverySeat(t *testing.T) {
	from := simulation.Spawn{RegionID: treeRegion, X: treeX - treeRadius*2, Z: treeZ}
	to := simulation.Spawn{RegionID: treeRegion, X: treeX, Z: treeZ}
	rt := &Runtime{InsideClosedObject: func(p simulation.Spawn) (int, bool) { return treeAsset, insideTree(p) }}
	rt.ConstrainMovement = func(_ string, _, goal simulation.Spawn) (simulation.Spawn, *simulation.MoveError) {
		return goal, nil
	}
	for _, landing := range []skillLanding{landWalked, landClicked, landCut} {
		plan, ok := rt.planSkillMove("c", from, simulation.NavOwner{}, to, landing)
		if !ok || plan.to.X != treeX-treeRadius {
			t.Fatalf("landing=%v: wanted the last clear seat, got %+v ok=%v", landing, plan.to, ok)
		}
		if _, ok := rt.planSkillMove("c", to, simulation.NavOwner{}, to, landing); ok {
			t.Fatalf("landing=%v: accepted an enclosed chord", landing)
		}
		if plan, ok := rt.planSkillMove("c", to, simulation.NavOwner{}, from, landing); !ok || plan.to != from {
			t.Fatalf("landing=%v: did not escape to the open seat", landing)
		}
	}
}

/*
================
insideTree
================
*/
func insideTree(p simulation.Spawn) bool {
	return math.Hypot(p.X-treeX, p.Z-treeZ) < treeRadius
}

/*
================
treeWalk

The fake world's walk: a leg that starts inside the tree goes nowhere (its
edge clips it); any other leg reaches its goal. trapped makes every leg go
nowhere, the world with no exit anywhere.
================
*/
func treeWalk(trapped bool) func(string, simulation.Spawn, simulation.NavOwner, simulation.Spawn) (simulation.Spawn, simulation.NavWalk, *simulation.MoveError) {
	return func(_ string, from simulation.Spawn, owner simulation.NavOwner, to simulation.Spawn) (simulation.Spawn, simulation.NavWalk, *simulation.MoveError) {
		if trapped || insideTree(from) {
			return from, simulation.NavWalk{Rest: owner}, nil
		}
		return to, simulation.NavWalk{Rest: owner}, nil
	}
}

/*
================
TestPositionSkillLandingKeepsAWalkableExit
================
*/
func TestPositionSkillLandingKeepsAWalkableExit(t *testing.T) {
	from := simulation.Spawn{RegionID: 26247, X: 400, Y: 0, Z: 300}
	onTree := simulation.Spawn{RegionID: 26247, X: treeX, Y: 0, Z: treeZ}
	for _, landing := range []skillLanding{landClicked, landCut, landWalked} {
		rt, _, _, _ := newCombatTestRuntime(t, 100)
		rt.ConstrainMovement = nil
		rt.ResolveNavOwner = nil
		rt.ConstrainWalk = treeWalk(false)
		plan, ok := rt.planSkillMove("c", from, simulation.NavOwner{}, onTree, landing)
		if !ok {
			t.Fatalf("landing=%v: a landing with an exit short of the tree was refused", landing)
		}
		if insideTree(plan.to) {
			t.Fatalf("landing=%v: landed inside the tree at (%v, %v)", landing, plan.to.X, plan.to.Z)
		}
		// Pulled back along the chord, and only as far as the tree's edge needs.
		if plan.to.Z != from.Z || plan.to.X <= from.X || plan.to.X < treeX-treeRadius-(treeX-from.X)/landingExitSteps {
			t.Fatalf("landing=%v: landed at (%v, %v), want the furthest seat on the chord before the tree", landing, plan.to.X, plan.to.Z)
		}

		rt.ConstrainWalk = treeWalk(true)
		if _, ok := rt.planSkillMove("c", from, simulation.NavOwner{}, onTree, landing); ok {
			t.Fatalf("landing=%v: a cast with no seat to walk away from was accepted", landing)
		}

		rt.ConstrainWalk = treeWalk(false)
		open := simulation.Spawn{RegionID: 26247, X: 500, Y: 0, Z: 400}
		plan, ok = rt.planSkillMove("c", from, simulation.NavOwner{}, open, landing)
		if !ok || plan.to.X != open.X || plan.to.Z != open.Z {
			t.Fatalf("landing=%v: an open landing moved to (%v, %v) ok=%v", landing, plan.to.X, plan.to.Z, ok)
		}
	}
}
