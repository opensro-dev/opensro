/*
===========================================================================

fortress_ground_test.go - players reach every fortress's towers and stone

Hotan's bridges and stairs run through its castle wall. With that wall taken
for an object on the bridge, all three gates stayed shut for good.

===========================================================================
*/
package movement

import (
	"math"
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

const (
	floodStep       = 40.0 // one step of the flood, a run of a second
	floodFloor      = 30.0 // two stands this far apart in height are two floors
	floodReach      = 60.0 // how near a structure's centre a walker must come
	floodFloorSlack = 40.0 // a structure's own height over the ground it stands on
)

// floodPlace is one spot of the flood: its square and its floor.
type floodPlace struct {
	x, z, floor int
}

// floodWalker is one walker of the flood.
type floodWalker struct {
	at    simulation.Spawn
	owner simulation.NavOwner
}

// openGates answers every doorway as open.
var openGates = simulation.GateRule{
	Blocks: func(simulation.GateMover, string, bool) (bool, bool) { return false, true },
	Knows:  func(string) bool { return true },
}

/*
================
worldXZ
================
*/
func worldXZ(regionID uint16, x, z float64) (float64, float64) {
	return float64(simulation.SectorX(regionID))*simulation.NativeRegionSize + x,
		float64(simulation.SectorY(regionID))*simulation.NativeRegionSize + z
}

/*
================
floodFrom

Every spot a walker reaches from start with all gates open, inside the
regions of the given structures and one around them.
================
*/
func floodFrom(v *WaterValidator, start simulation.Spawn, structures []fortressStructure) []simulation.Spawn {
	near := map[uint16]bool{}
	for _, s := range structures {
		for around := range 9 {
			near[s.RegionID+uint16(around/3-1)<<8+uint16(around%3-1)] = true
		}
	}
	owner, y, _ := v.ResolveNavOwner(start, simulation.NavOwner{})
	start.Y = y
	seen := map[floodPlace]bool{}
	var reached []simulation.Spawn
	for queue := []floodWalker{{start, owner}}; len(queue) > 0; queue = queue[1:] {
		for _, step := range [][2]float64{{floodStep, 0}, {-floodStep, 0}, {0, floodStep}, {0, -floodStep}} {
			to := queue[0].at
			to.X, to.Z = to.X+step[0], to.Z+step[1]
			report := v.ClipMovementPathFromGated(queue[0].at, queue[0].owner, simulation.NormalizeSpawnFrame(to), openGates)
			x, z := worldXZ(report.Rest.RegionID, report.Rest.X, report.Rest.Z)
			place := floodPlace{int(math.Round(x / floodStep)), int(math.Round(z / floodStep)), int(math.Round(report.Rest.Y / floodFloor))}
			if report.Outcome != ClipArrived || seen[place] || !near[report.Rest.RegionID] {
				continue
			}
			seen[place] = true
			reached = append(reached, report.Rest)
			queue = append(queue, floodWalker{report.Rest, report.RestOwner})
		}
	}
	return reached
}

/*
================
nearestReach

How near to a structure the flood came, on its own floor.
================
*/
func nearestReach(reached []simulation.Spawn, s fortressStructure) float64 {
	x, z := worldXZ(s.RegionID, s.X, s.Z)
	best := math.Inf(1)
	for _, at := range reached {
		if math.Abs(at.Y-s.Y) > floodFloorSlack {
			continue
		}
		ax, az := worldXZ(at.RegionID, at.X, at.Z)
		best = math.Min(best, math.Hypot(ax-x, az-z))
	}
	return best
}

/*
================
TestEveryFortressStructureCanBeReachedOnFoot

From an attackers' camp outside the walls, with the gates open, a walker
reaches every tower, gate, barricade and the stone of every fortress the
build places.
================
*/
func TestEveryFortressStructureCanBeReachedOnFoot(t *testing.T) {
	v := realAuthorityValidator(t)
	fortresses := map[string][]fortressStructure{}
	for _, s := range fortressStructures(t, v) {
		fortresses[s.fortress()] = append(fortresses[s.fortress()], s)
	}
	for code, structures := range fortresses {
		var camp simulation.Spawn
		for _, s := range structures {
			if strings.HasSuffix(s.Name, "_HEADQUARTERS_01") {
				camp = simulation.Spawn{RegionID: s.RegionID, X: s.X, Y: s.Y, Z: s.Z}
			}
		}
		if camp.RegionID == 0 {
			t.Fatalf("%s has no attackers' camp", code)
		}
		reached := floodFrom(v, camp, structures)
		for _, s := range structures {
			if near := nearestReach(reached, s); near > floodReach {
				t.Errorf("%s: a walker comes no nearer than %.0f", s.Name, near)
			}
		}
	}
}

/*
================
TestWayThroughAFortressWallIsNotInsideIt

A walker in the passage of a Hotan gate stands over the castle's wall and is
not taken for stuck in it. Skipped where the build places no Hotan fortress.
================
*/
func TestWayThroughAFortressWallIsNotInsideIt(t *testing.T) {
	const intoWall = 40.0 // from the gate back to the middle of the wall
	v := realAuthorityValidator(t)
	checked := 0
	for _, s := range fortressStructures(t, v) {
		if !strings.HasPrefix(s.Name, "STRUCTURE_POS_HT_GATE_") {
			continue
		}
		checked++
		for _, side := range gateSides(v, s, intoWall) {
			side.Y = s.Y
			if asset, inside := v.InsideClosedObject(side); inside {
				t.Errorf("%s: the passage at %+v counts as inside object %d", s.Name, side, asset)
			}
		}
	}
	if checked == 0 {
		t.Skip("this build places no Hotan fortress")
	}
}

/*
================
TestHotansRuleLeavesJanganAsItIs

Four walks in Jangan's fortress that end at a closed object on a deck.
================
*/
func TestHotansRuleLeavesJanganAsItIs(t *testing.T) {
	const reach = 63.6396103067893 // 90 units along a diagonal, per axis
	const rounding = 0.1
	v := realAuthorityValidator(t)
	for _, walk := range []struct {
		region         uint16
		x, z           float64
		east           float64
		stopsX, stopsZ float64
	}{
		{17990, 1050, 210, -reach, 987.5, 272.5},
		{17990, 990, 270, -reach, 987.5, 272.5},
		{17992, 510, 570, reach, 532.8, 592.8},
		{17992, 930, 210, reach, 934.5, 214.5},
	} {
		start := simulation.Spawn{RegionID: walk.region, X: walk.x, Z: walk.z}
		owner, y, _ := v.ResolveNavOwner(start, simulation.NavOwner{})
		start.Y = y
		to := start
		to.X, to.Z = to.X+walk.east, to.Z+reach
		rest := v.ClipMovementPathFromGated(start, owner, to, openGates).Rest
		if math.Hypot(rest.X-walk.stopsX, rest.Z-walk.stopsZ) > rounding {
			t.Errorf("%d: %.0f/%.0f now ends at %.1f/%.1f, want %.1f/%.1f", walk.region, walk.x, walk.z, rest.X, rest.Z, walk.stopsX, walk.stopsZ)
		}
	}
}
