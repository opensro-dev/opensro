/*
===========================================================================

skilltravel_bridge_test.go - exercise both movement skills with the bridge map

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

const (
	bridgeRegion      = 24466
	archRegion        = 0x61A5
	archTeleportRange = 210
	archDeckY         = 98.0
	archTolerance     = 1.0
)

/*
================
TestBridgeLandingRetainsReturnPath

A move onto the bridge lip could rest inside the isolated terrain cell
under the deck. Verify a real walk back, not just a changed landing.
================
*/
func TestBridgeLandingRetainsReturnPath(t *testing.T) {
	v := movement.NewAuthorityValidator(gamedatatest.Paths(t).WorldAuthorityDir)
	m := &movement.Runtime{Nav: v, ClientClip: &movement.ClientClip{Mode: movement.ClipApply, Validator: v}}
	rt := &Runtime{ConstrainWalk: m.ConstrainMovementFrom, ResolveNavOwner: v.ResolveNavOwner}
	from := simulation.Spawn{RegionID: bridgeRegion, X: 204.03468, Y: 1049.72159, Z: 547.6314}
	dest := simulation.Spawn{RegionID: bridgeRegion, X: 297, Y: 1036, Z: 394}
	owner, _, ok := v.ResolveNavOwner(from, simulation.NavOwner{})
	if !ok {
		t.Fatal("missing approach terrain")
	}
	for _, landing := range []skillLanding{landWalked, landClicked, landCut} {
		plan, ok := rt.planSkillMove("traveler", from, owner, dest, landing)
		if !ok {
			t.Fatalf("landing=%v: safe landing available on the approach", landing)
		}
		back, _, err := m.ConstrainMovementFrom("traveler", plan.to, plan.owner, from)
		if err != nil || back.X != from.X || back.Z != from.Z {
			t.Fatalf("landing=%v: landing %v stranded at %v (%v)", landing, plan.to, back, err)
		}
	}
}

/*
================
TestTeleportCutShortStaysOnTheArchedBridge

BR-261230-0939-6CE8: the click lay on the far end of an arched bridge, past
the skill's range. The cut point's height on the straight line is nearer
the river bank than the deck, and the Wizard landed under the bridge.
================
*/
func TestTeleportCutShortStaysOnTheArchedBridge(t *testing.T) {
	v := movement.NewAuthorityValidator(gamedatatest.Paths(t).WorldAuthorityDir)
	m := &movement.Runtime{Nav: v, ClientClip: &movement.ClientClip{Mode: movement.ClipApply, Validator: v}}
	rt := &Runtime{ConstrainWalk: m.ConstrainMovementFrom, ResolveNavOwner: v.ResolveNavOwner}
	from := simulation.Spawn{RegionID: archRegion, X: 1775.25, Y: 78.42, Z: 1066.2}
	clicked := simulation.Spawn{RegionID: archRegion, X: 1316, Y: 87, Z: 1063}
	cut, ok := positionSkillGoal(from, clicked, archTeleportRange)
	if !ok {
		t.Fatal("no goal")
	}
	plan, ok := rt.planSkillTeleport("wizard", from, simulation.TerrainOwner(), cut, clicked)
	if !ok || plan.owner.Kind != simulation.NavOwnerObject || math.Abs(plan.to.Y-archDeckY) > archTolerance {
		t.Fatalf("landed at %+v owner %+v, want the deck near y %v", plan.to, plan.owner, archDeckY)
	}
}
