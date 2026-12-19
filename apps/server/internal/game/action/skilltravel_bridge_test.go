/*
===========================================================================

skilltravel_bridge_test.go - exercise both movement skills with the bridge map

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"testing"
)

const bridgeRegion = 24466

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
	for _, teleport := range []bool{false, true} {
		plan, ok := rt.planSkillMove("traveler", from, owner, dest, teleport)
		if !ok {
			t.Fatalf("teleport=%v: safe landing available on the approach", teleport)
		}
		back, _, err := m.ConstrainMovementFrom("traveler", plan.to, plan.owner, from)
		if err != nil || back.X != from.X || back.Z != from.Z {
			t.Fatalf("teleport=%v: landing %v stranded at %v (%v)", teleport, plan.to, back, err)
		}
	}
}
