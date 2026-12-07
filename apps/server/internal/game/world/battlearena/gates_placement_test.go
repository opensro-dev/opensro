/*
===========================================================================

gates_placement_test.go - every arena gate lands on its fortress floor

Seen live on 2026-11-26 (#3910): a match moved each fighter to their
gate, and the enter-world stranded rescue read the fortress floor (a
sealed object-nav deck, a closed object) as a trap and dropped them onto
the terrain under it - Score 8 gate A from 172 to 72.9, Flag 8 gate B
from 660 to 434. These tests run the production rescue over the shipped
world authority for all twelve gates.

===========================================================================
*/
package battlearena_test

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// otherOwnerRegion stands for another arena owner's exemption (the Blue
// Berserk trial room 22966), registered after the Battle Arena's.
const otherOwnerRegion = 22966

/*
================
gateSpawn
================
*/
func gateSpawn(gate battlearena.Gate) simulation.Spawn {
	return simulation.Spawn{RegionID: gate.RegionID, X: gate.X, Y: gate.Y, Z: gate.Z}
}

/*
================
TestArenaGatesLandOnTheirFortressFloor

Each gate's nearest floor is the fortress deck, not the terrain below;
without the exemption the rescue strands the gate (the control: the
shipped data reaches the sealed verdict), and with the arena regions
exempt - and another owner's exemption registered after them - the
landing is left on the deck.
================
*/
func TestArenaGatesLandOnTheirFortressFloor(t *testing.T) {
	clientdata.RequireGameDataImport(t, "battle-arena")
	v := movement.NewAuthorityValidator(gamedatatest.WorldAuthorityDir(t))
	v.SetClosedObjectRescue(true)
	for _, world := range battlearena.Worlds {
		for _, gate := range world.Gates {
			spawn := gateSpawn(gate)
			terrainY, ok := v.TerrainHeightAt(spawn.RegionID, spawn.X, spawn.Z)
			if !ok {
				t.Fatalf("%s: no terrain under the gate", gate.CodeName)
			}
			deckY, ok := v.WalkableSpawnHeightAt(spawn.RegionID, spawn.X, spawn.Y, spawn.Z)
			if !ok || math.Abs(deckY-spawn.Y) >= math.Abs(terrainY-spawn.Y) {
				t.Fatalf("%s: nearest floor %.1f (covered %v), terrain %.1f: want the fortress deck nearest the landing",
					gate.CodeName, deckY, ok, terrainY)
			}
			if _, stranded, _ := v.RelocateStrandedSpawn(spawn); !stranded {
				t.Fatalf("%s: control: the sealed fortress floor must strand before the exemption", gate.CodeName)
			}
		}
	}
	v.ExemptStrandedRescue(battlearena.GateRegions())
	v.ExemptStrandedRescue([]uint16{otherOwnerRegion})
	for _, world := range battlearena.Worlds {
		for _, gate := range world.Gates {
			spawn := gateSpawn(gate)
			got, stranded, found := v.RelocateStrandedSpawn(spawn)
			if stranded || found || got != spawn {
				t.Errorf("%s: landing %+v moved to %+v (stranded %v): want it left on the fortress floor",
					gate.CodeName, spawn, got, stranded)
			}
		}
	}
}

/*
================
TestGateRegionsNameEveryGateOnce
================
*/
func TestGateRegionsNameEveryGateOnce(t *testing.T) {
	regions := battlearena.GateRegions()
	listed := map[uint16]int{}
	for _, region := range regions {
		listed[region]++
	}
	for _, world := range battlearena.Worlds {
		for _, gate := range world.Gates {
			if listed[gate.RegionID] != 1 {
				t.Errorf("%s: region %d listed %d times, want once", gate.CodeName, gate.RegionID, listed[gate.RegionID])
			}
		}
	}
	if len(listed) != len(regions) {
		t.Errorf("regions %v repeat an entry", regions)
	}
}
