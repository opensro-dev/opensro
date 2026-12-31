/*
===========================================================================

bridge_rail_test.go - the ground under a bridge and its rail are separate

===========================================================================
*/
package movement

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

const bridgeRailRegion = 0x61A5

/*
================
TestBridgeRailKeepsTerrainOwner

The reported approach to asset 719 used to put the walker seven metres
above the road in cell 58. Walking back along the rail was then possible,
but stepping off either end was not.
================
*/
func TestBridgeRailKeepsTerrainOwner(t *testing.T) {
	v := realAuthorityValidator(t)
	from := simulation.Spawn{RegionID: bridgeRailRegion, X: 1380.5, Y: 32.5, Z: 1042.2}
	to := simulation.Spawn{RegionID: bridgeRailRegion, X: 1399, Y: 31, Z: 993}
	got := v.ClipMovementPathFrom(from, simulation.TerrainOwner(), to)
	if got.Outcome != ClipBlocked || got.Class != ClipClassObject {
		t.Fatalf("the outline must still block: %+v", got)
	}
	_, ground, ok := v.ResolveNavOwner(got.Rest, simulation.TerrainOwner())
	if !ok || got.RestOwner != simulation.TerrainOwner() || math.Abs(got.Rest.Y-ground) > 0.01 {
		t.Fatalf("rest %+v, want the ground at %v", got, ground)
	}
	back := v.ClipMovementPathFrom(got.Rest, got.RestOwner, from)
	if back.Outcome != ClipArrived {
		t.Fatalf("could not walk away under the bridge: %+v", back)
	}
}
