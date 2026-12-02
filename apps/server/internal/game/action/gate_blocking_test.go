/*
===========================================================================

gate_blocking_test.go - a shut gate stops its own world layer

Synthetic populations keep the doorway rule's four native branches (the
guard TOWER, the BARRICADE, the fortress GATE and the Forgotten World
OBJECT zone) and the per-layer independence active in CI, without game
data.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	gateTestDivision    = "gate-division"
	gateFortZoneID      = 88
	gateTowerZoneID     = 90
	gateBarricadeZoneID = 91
	gateGodZoneID       = 236
)

/*
================
gateBlockingFixture

One template with a fortress gate on zone 88, a guard tower on zone 90, a
barricade on zone 91 and a Forgotten World gate on zone 236, two live
layers of one world, and the zone table the rule reads. The zone kinds for
the tower and the barricade are the literal eventzonedata Param1 strings.
================
*/
func gateBlockingFixture(t *testing.T) (*Runtime, instance.Lease, instance.Lease) {
	t.Helper()
	var definition instance.Definition
	for _, candidate := range instance.Shipped() {
		if candidate.NativeType != 0 && candidate.LayerLimit >= 2 {
			definition = candidate
			break
		}
	}
	if definition.ID == 0 {
		t.Fatal("no shipped instance world with two layers")
	}
	refs := map[uint32]monster.MonsterRef{
		10: {RefObjID: 10, Codename: "STRUCTURE_POS_TEST_GATE", MaxHP: 100, Structure: true, TypeID4: 3},
		11: {RefObjID: 11, Codename: "STRUCTURE_GOD_TEST_GATE", MaxHP: 100, Structure: true, TypeID4: 4},
		12: {RefObjID: 12, Codename: "STRUCTURE_POS_TEST_TOWER", MaxHP: 100, Structure: true, TypeID4: 1},
		13: {RefObjID: 13, Codename: "STRUCTURE_POS_TEST_BARRICADE", MaxHP: 100, Structure: true, TypeID4: 2},
	}
	point := func(ref uint32) monster.SpawnPoint {
		return monster.SpawnPoint{RefObjID: ref, RegionID: 0x6b4f, X: 100, Y: 0, Z: 100}
	}
	nests := []monster.NestRow{
		{NestID: 1, WorldCode: definition.CodeName, SpawnPoint: point(10), MaxCount: 1, PolicyPinned: true, EventStructID: gateFortZoneID},
		{NestID: 2, WorldCode: definition.CodeName, SpawnPoint: point(11), MaxCount: 1, PolicyPinned: true, EventStructID: gateGodZoneID},
		{NestID: 3, WorldCode: definition.CodeName, SpawnPoint: point(12), MaxCount: 1, PolicyPinned: true, EventStructID: gateTowerZoneID},
		{NestID: 4, WorldCode: definition.CodeName, SpawnPoint: point(13), MaxCount: 1, PolicyPinned: true, EventStructID: gateBarricadeZoneID},
	}
	rt := &Runtime{Monsters: simulation.NewMonsterState(monster.TemplateFromParts(refs, nests))}
	rt.Monsters.SetTimeSource(func() time.Time { return time.UnixMilli(1000) })
	rt.gateZones = map[string]gateZone{
		"TEST_FORT":      {id: gateFortZoneID, kind: eventZoneKindGate},
		"TEST_FW":        {id: gateGodZoneID, kind: eventZoneKindGodObject},
		"TEST_TOWER":     {id: gateTowerZoneID, kind: "1"},
		"TEST_BARRICADE": {id: gateBarricadeZoneID, kind: "2"},
	}
	layers := make([]instance.Lease, 0, 2)
	for layer := uint16(1); layer <= 2; layer++ {
		lease, status := rt.Monsters.AllocatePopulation(gateTestDivision, instance.Pack(definition.ID, layer))
		if status != instance.Success {
			t.Fatalf("open layer %d: status %d", layer, status)
		}
		layers = append(layers, lease)
	}
	rt.Monsters.AdvancePopulation(1000 + monster.NestHiveTickMs)
	return rt, layers[0], layers[1]
}

/*
================
TestGateBlockingFortressGateType

Type 3 blocks entering while its state word is 0, never blocks leaving,
and passes once the pulley opens it or it is destroyed (a non-zero word).
================
*/
func TestGateBlockingFortressGateType(t *testing.T) {
	rt, layer, _ := gateBlockingFixture(t)
	mover := simulation.GateMover{World: layer.ID}
	gate, standing := rt.Monsters.StructureByZone(gateTestDivision, layer, gateFortZoneID)
	if !standing {
		t.Fatal("fortress gate did not spawn")
	}
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_FORT", true); !known || !blocked {
		t.Fatalf("shut gate entering: blocked=%v known=%v", blocked, known)
	}
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_FORT", false); !known || blocked {
		t.Fatalf("shut gate leaving: blocked=%v known=%v", blocked, known)
	}
	if _, changed := rt.Monsters.SetGateState(gateTestDivision, gate.Gid, 2); !changed {
		t.Fatal("pulley did not open the gate")
	}
	if blocked, _ := rt.GateBlocks(gateTestDivision, mover, "TEST_FORT", true); blocked {
		t.Fatal("an open gate still blocks entering")
	}
	// A destroyed gate's state word is non-zero (3): it passes too.
	rt.Monsters.RestoreStructure(gateTestDivision, gate.Gid, 100, 3)
	if blocked, _ := rt.GateBlocks(gateTestDivision, mover, "TEST_FORT", true); blocked {
		t.Fatal("a destroyed gate still blocks entering")
	}
	// A zone with no structure at all blocks entering: the gate was never
	// built (the native server's answer for an empty gate zone).
	rt.gateZones["TEST_FORT_UNBUILT"] = gateZone{id: 999, kind: eventZoneKindGate}
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_FORT_UNBUILT", true); !known || !blocked {
		t.Fatalf("unbuilt gate entering: blocked=%v known=%v", blocked, known)
	}
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_FORT_UNBUILT", false); !known || blocked {
		t.Fatalf("unbuilt gate leaving: blocked=%v known=%v", blocked, known)
	}
}

/*
================
TestGateBlockingForgottenWorldGate

Type 4 blocks both directions while its gate object is closed and passes
once it is switched on.
================
*/
func TestGateBlockingForgottenWorldGate(t *testing.T) {
	rt, layer, _ := gateBlockingFixture(t)
	mover := simulation.GateMover{World: layer.ID}
	gate, standing := rt.Monsters.StructureByZone(gateTestDivision, layer, gateGodZoneID)
	if !standing {
		t.Fatal("FW gate did not spawn")
	}
	for _, entering := range []bool{true, false} {
		if blocked, _ := rt.GateBlocks(gateTestDivision, mover, "TEST_FW", entering); !blocked {
			t.Fatalf("closed FW gate entering=%v passed", entering)
		}
	}
	if _, changed := rt.Monsters.SetGateState(gateTestDivision, gate.Gid, 2); !changed {
		t.Fatal("trigger did not open the FW gate")
	}
	for _, entering := range []bool{true, false} {
		if blocked, _ := rt.GateBlocks(gateTestDivision, mover, "TEST_FW", entering); blocked {
			t.Fatalf("open FW gate entering=%v blocked", entering)
		}
	}
}

/*
================
TestGateBlockingIsPerLayer

Two layers of one world share geography but not their gates: opening the
gate in one leaves the other blocked.
================
*/
func TestGateBlockingIsPerLayer(t *testing.T) {
	rt, first, second := gateBlockingFixture(t)
	gate, standing := rt.Monsters.StructureByZone(gateTestDivision, second, gateGodZoneID)
	if !standing {
		t.Fatal("second layer's FW gate did not spawn")
	}
	if _, changed := rt.Monsters.SetGateState(gateTestDivision, gate.Gid, 2); !changed {
		t.Fatal("second layer's gate did not open")
	}
	if blocked, _ := rt.GateBlocks(gateTestDivision, simulation.GateMover{World: second.ID}, "TEST_FW", true); blocked {
		t.Fatal("the opened layer still blocks")
	}
	if blocked, _ := rt.GateBlocks(gateTestDivision, simulation.GateMover{World: first.ID}, "TEST_FW", true); !blocked {
		t.Fatal("the untouched layer stopped blocking")
	}
}

/*
================
TestGateBlockingGuardTowerType

Type 1 (a guard tower) always blocks entering - standing, destroyed or
not yet built, the zone is the tower's footing - and never blocks leaving.
================
*/
func TestGateBlockingGuardTowerType(t *testing.T) {
	rt, layer, _ := gateBlockingFixture(t)
	mover := simulation.GateMover{World: layer.ID}
	tower, standing := rt.Monsters.StructureByZone(gateTestDivision, layer, gateTowerZoneID)
	if !standing {
		t.Fatal("guard tower did not spawn")
	}
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_TOWER", true); !known || !blocked {
		t.Fatalf("standing tower entering: blocked=%v known=%v", blocked, known)
	}
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_TOWER", false); !known || blocked {
		t.Fatalf("standing tower leaving: blocked=%v known=%v", blocked, known)
	}
	// A destroyed tower's footing still blocks: the word is never read.
	rt.Monsters.RestoreStructure(gateTestDivision, tower.Gid, 100, 1)
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_TOWER", true); !known || !blocked {
		t.Fatalf("destroyed tower entering: blocked=%v known=%v", blocked, known)
	}
	// A tower zone with no tower at all blocks entering too.
	rt.gateZones["TEST_TOWER_UNBUILT"] = gateZone{id: 999, kind: "1"}
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_TOWER_UNBUILT", true); !known || !blocked {
		t.Fatalf("unbuilt tower entering: blocked=%v known=%v", blocked, known)
	}
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_TOWER_UNBUILT", false); !known || blocked {
		t.Fatalf("unbuilt tower leaving: blocked=%v known=%v", blocked, known)
	}
}

/*
================
TestGateBlockingBarricadeType

Type 2 (a barricade) blocks entering only while it stands built (state
word 0): destroyed (a non-zero word) or not yet built passes, and leaving
never blocks.
================
*/
func TestGateBlockingBarricadeType(t *testing.T) {
	rt, layer, _ := gateBlockingFixture(t)
	mover := simulation.GateMover{World: layer.ID}
	barricade, standing := rt.Monsters.StructureByZone(gateTestDivision, layer, gateBarricadeZoneID)
	if !standing {
		t.Fatal("barricade did not spawn")
	}
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_BARRICADE", true); !known || !blocked {
		t.Fatalf("built barricade entering: blocked=%v known=%v", blocked, known)
	}
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_BARRICADE", false); !known || blocked {
		t.Fatalf("built barricade leaving: blocked=%v known=%v", blocked, known)
	}
	// A destroyed barricade's state word is non-zero (1): it passes.
	rt.Monsters.RestoreStructure(gateTestDivision, barricade.Gid, 100, 1)
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_BARRICADE", true); !known || blocked {
		t.Fatalf("destroyed barricade entering: blocked=%v known=%v", blocked, known)
	}
	// A barricade zone with nothing built on it passes: unlike a fortress
	// gate, an empty barricade zone is not a doorway.
	rt.gateZones["TEST_BARRICADE_UNBUILT"] = gateZone{id: 998, kind: "2"}
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_BARRICADE_UNBUILT", true); !known || blocked {
		t.Fatalf("unbuilt barricade entering: blocked=%v known=%v", blocked, known)
	}
	if blocked, known := rt.GateBlocks(gateTestDivision, mover, "TEST_BARRICADE_UNBUILT", false); !known || blocked {
		t.Fatalf("unbuilt barricade leaving: blocked=%v known=%v", blocked, known)
	}
}

/*
================
TestGateBlockingUnknownZonesAreNotThisRule

Zones this port does not decide - an unlisted type, a zone with no type,
or a name the table does not carry - report no opinion, so the movement
clip keeps the edge's ordinary wall rules.
================
*/
func TestGateBlockingUnknownZonesAreNotThisRule(t *testing.T) {
	rt, layer, _ := gateBlockingFixture(t)
	rt.gateZones["TEST_FIVE"] = gateZone{id: 5, kind: "5"}
	rt.gateZones["TEST_NOTYPE"] = gateZone{id: 6, kind: ""}
	for _, zone := range []string{"TEST_FIVE", "TEST_NOTYPE", "TEST_UNKNOWN"} {
		if blocked, known := rt.GateBlocks(gateTestDivision, simulation.GateMover{World: layer.ID}, zone, true); known || blocked {
			t.Fatalf("%s: blocked=%v known=%v, want no opinion", zone, blocked, known)
		}
		if rt.gateZoneDecided(zone) {
			t.Fatalf("%s: the visit filter calls it decided", zone)
		}
	}
	for _, zone := range []string{"TEST_FORT", "TEST_FW", "TEST_TOWER", "TEST_BARRICADE"} {
		if !rt.gateZoneDecided(zone) {
			t.Fatalf("%s: the visit filter does not call it decided", zone)
		}
	}
}
