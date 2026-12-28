/*
===========================================================================

beach_ruin_seat_test.go - #6125: a terrain walker never boards a sealed
floor it walks down onto

Region 0x655B carries asset 1713 (asia minor_beach_ruin03_01.bsr): a large
closed floor (no link edges, every outline edge blocking) at y=-0.04, under
terrain that slopes from ~12 in the east to ~0.24 at x=421. The reported
walk (BR-261208-2142-C066) went west on the terrain, inside the floor's
footprint; where the terrain came within the at-grade window of the floor,
the resident seat boarded the walker onto it, and every edge of a sealed
floor then refused the object-owned walker: stuck for good. The seat is now
refused on any sealed lane, so the walker stays on the terrain and walks
back out the way it came.

===========================================================================
*/
package movement

import (
	"math"
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
)

const (
	beachRuinRegion   = 0x655B
	ruinWalkStepUnits = 2.0   // one ground step, as stepSkirtWalk
	ruinWalkMaxSteps  = 1000  // ample for the 1300-unit reported walk
	ruinArrivedUnits  = 0.5   // a walk within this of its goal arrived
	insideRuinX       = 515.0 // on the reported walk, just inside the outline
	insideRuinZ       = 360.3
)

/*
================
ruinWalk

Steps from -> goal through the production composition, keeping the
retained owner between steps as the runtime does. Reports the end pose,
whether it arrived, and whether the walker was ever object-owned.
================
*/
func ruinWalk(v *WaterValidator, clipper *ClientClip, from, goal simulation.Spawn) (simulation.Spawn, bool, bool) {
	owner, _, _ := v.ResolveNavOwner(from, simulation.NavOwner{})
	pose, boarded := from, false
	for step := 0; step < ruinWalkMaxSteps; step++ {
		dx, dz := goal.X-pose.X, goal.Z-pose.Z
		dist := math.Hypot(dx, dz)
		if dist < ruinArrivedUnits {
			return pose, true, boarded
		}
		length := math.Min(ruinWalkStepUnits, dist)
		to := simulation.Spawn{RegionID: pose.RegionID, X: pose.X + dx/dist*length, Y: pose.Y, Z: pose.Z + dz/dist*length}
		next, accepted, blocked := clipper.processOwnedStep("ground-step", pose, owner, to)
		if blocked {
			return pose, false, boarded
		}
		if !accepted.Resolved() {
			w := v.WalkOwners(pose, owner, to)
			accepted = w.Rest
			if lifted, y, ok := v.ResolveNavOwner(to, w.Rest); ok {
				to.Y, accepted = y, lifted
			}
			next = to
		}
		pose, owner = next, accepted
		boarded = boarded || owner.Kind == simulation.NavOwnerObject
	}
	return pose, false, boarded
}

/*
================
TestTerrainWalkerNeverBoardsTheSealedBeachRuin
================
*/
func TestTerrainWalkerNeverBoardsTheSealedBeachRuin(t *testing.T) {
	root, err := clientdata.ClientPublicRoot()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, "assets", "world", "world-region-catalog.json")); err != nil {
		t.Skipf("real client assets not present (%v)", err)
	}
	v := NewWaterValidator(root)
	clipper := &ClientClip{Mode: ClipApply, Validator: v}

	// The reported direction walk, from the open terrain east of the ruin.
	// The ruin stands in view here, 15 under the slope, and its outline
	// stops the walker on the terrain, as it does the client's.
	start := simulation.Spawn{RegionID: beachRuinRegion, X: 1664.9, Y: 8.91, Z: 131.5}
	ruin := simulation.Spawn{RegionID: beachRuinRegion, X: 418.0, Z: 379.6}
	end, arrived, boarded := ruinWalk(v, clipper, start, ruin)
	if arrived || boarded {
		t.Fatalf("walk west must stop at the ruin's wall, on the terrain: end %+v arrived=%v boarded=%v", end, arrived, boarded)
	}
	back, arrived, boarded := ruinWalk(v, clipper, end, start)
	if !arrived || boarded {
		t.Fatalf("walk back east must arrive: end %+v arrived=%v boarded=%v", back, arrived, boarded)
	}

	// The rest of the reported walk, by a walker already inside the outline:
	// down the slope to where the terrain meets the floor, never boarding it.
	inside := simulation.Spawn{RegionID: beachRuinRegion, X: insideRuinX, Z: insideRuinZ}
	height, ok := v.TerrainHeightAt(beachRuinRegion, inside.X, inside.Z)
	if !ok {
		t.Fatal("no ground inside the ruin's outline")
	}
	inside.Y = height
	end, arrived, boarded = ruinWalk(v, clipper, inside, ruin)
	if !arrived || boarded {
		t.Fatalf("walk down onto the floor must stay on the terrain: end %+v arrived=%v boarded=%v", end, arrived, boarded)
	}
}
