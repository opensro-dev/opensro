/*
===========================================================================

camp_test.go - the Battle Arena gate camps read from the arena ground

Port-only, not native (#3910). A synthetic mesh pins the cut (a one-sided
internal edge bounds the camp either way round); the projected arena
ground pins that every Score and Flag gate's camp holds its own landing
and none of the other gate, the monster spots or the flag poles. The
arena regions exist only in a projection built with SRO_BATTLE_ARENA=on;
without them the ground test skips.

===========================================================================
*/
package movement

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestCampStopsAtOneSidedEdges

Four cells in a row: 0-1 open both ways, 1-2 one-sided (each bit in
turn), 2-3 open. The camp of cell 0 is cells 0 and 1; that of cell 3 is
cells 2 and 3.
================
*/
func TestCampStopsAtOneSidedEdges(t *testing.T) {
	for _, bit := range []byte{0x1, 0x2} {
		mesh := &objectNavMesh{
			cellA: make([]uint16, 4), cellB: make([]uint16, 4), cellC: make([]uint16, 4),
			internal: objectNavEdges{
				srcCell: []uint16{0, 1, 2},
				dstCell: []uint16{1, 2, 3},
				flags:   []byte{0x4, 0x4 | bit, 0x4},
			},
		}
		v := &WaterValidator{}
		if got := v.campCells(mesh, 0); fmt.Sprint(got) != "[true true false false]" {
			t.Fatalf("bit %#x: the camp of cell 0 = %v", bit, got)
		}
		if got := v.campCells(mesh, 3); fmt.Sprint(got) != "[false false true true]" {
			t.Fatalf("bit %#x: the camp of cell 3 = %v", bit, got)
		}
	}
}

/*
================
landing

The walkable ground under an authored spot.
================
*/
func landing(t *testing.T, v *WaterValidator, region uint16, x, y, z float64) simulation.Spawn {
	t.Helper()
	ground, ok := v.WalkableSpawnHeightAt(region, x, y, z)
	if !ok {
		t.Fatalf("no surface under (%d %.0f,%.0f)", region, x, z)
	}
	return simulation.Spawn{RegionID: region, X: x, Y: ground, Z: z}
}

/*
================
TestArenaGateCampsAreTheirOwn
================
*/
func TestArenaGateCampsAreTheirOwn(t *testing.T) {
	paths := gamedatatest.Paths(t)
	for _, region := range battlearena.GateRegions() {
		bundle := filepath.Join(paths.WorldAuthorityDir, "movement", "outdoor", "regions", fmt.Sprintf("region-%04x.json", region))
		if _, err := os.Stat(bundle); err != nil {
			t.Skipf("arena region %#x is not projected (SRO_BATTLE_ARENA off): %v", region, err)
		}
	}
	v := realAuthorityValidator(t)
	for _, world := range battlearena.Worlds {
		if world.Rule != battlearena.RuleScore && world.Rule != battlearena.RuleFlag {
			continue
		}
		for side, gate := range world.Gates {
			t.Run(gate.CodeName, func(t *testing.T) {
				at := simulation.Spawn{RegionID: gate.RegionID, X: gate.X, Y: gate.Y, Z: gate.Z}
				if !v.InCamp(at, landing(t, v, gate.RegionID, gate.X, gate.Y, gate.Z)) {
					t.Fatal("the gate's own landing is outside its camp")
				}
				other := world.Gates[1-side]
				if v.InCamp(at, landing(t, v, other.RegionID, other.X, other.Y, other.Z)) {
					t.Fatal("the other side's gate is inside this camp")
				}
				for _, spot := range battlearena.SpawnsFor(world, 1) {
					if v.InCamp(at, landing(t, v, spot.RegionID, spot.X, spot.Y, spot.Z)) {
						t.Errorf("monster spot %s is inside the camp", spot.Codename)
					}
				}
				for _, pole := range battlearena.PolesFor(world) {
					if v.InCamp(at, landing(t, v, pole.RegionID, pole.X, pole.Y, pole.Z)) {
						t.Errorf("a pole at (%d %.0f,%.0f) is inside the camp", pole.RegionID, pole.X, pole.Z)
					}
				}
			})
		}
	}
}
