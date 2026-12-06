/*
===========================================================================

barricade_blocking_integration_test.go - a placed barricade stops the walker

The full path of a fortress war barricade on the shipped Jangan geometry:
the siege manual's raise (raiseSiegeStructure) stands the barricade on its
event zone, a player's finite ground step runs through the movement
runtime with the rule Runtime.GateRule builds, and the step stops at the
barricade's footing. Native: eventzonedata type 2 blocks entering while
the barricade stands (gate_blocking.go).

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// STRUCTURE_POS_JA_BARRICADE_01: eventzonedata id 109, type 2, its
	// placement in region 17733 at (1027.9, 312.2), yaw 0.
	janganBarricadeRegion = 17733
	janganBarricadeZoneID = 109
	// STRUCTURE_BARRICADE_05, the zone's default structure (TID 1/2/5/6).
	janganBarricadeRef = 22572
)

/*
================
TestPlacedBarricadeStopsAGroundStep

Before the raise the zone is empty and the step crosses it; once the
siege manual's raise stands the barricade there, the same step stops
short of the far side.
================
*/
func TestPlacedBarricadeStopsAGroundStep(t *testing.T) {
	refs := map[uint32]monster.MonsterRef{
		janganBarricadeRef: {RefObjID: janganBarricadeRef, MaxHP: 30000, ScaleDenom: 100, Structure: true,
			TypeID4: structureKindBarricade},
	}
	nests := []monster.NestRow{{
		WorldCode: "INS_FORT_JA", PolicyPinned: true, MaxCount: 1, EventStructID: janganBarricadeZoneID, StartVacant: true,
		SpawnPoint: monster.SpawnPoint{RefObjID: janganBarricadeRef, RegionID: janganBarricadeRegion, X: 1027.92, Y: 28.28, Z: 312.17},
	}}
	rt, c, clock := fortressFixtureWithPopulation(t, testFieldFortGate, monster.TemplateFromParts(refs, nests))
	enterFortress(t, rt, c)
	rt.Monsters.AdvancePopulation(clock.NowMs() + monster.NestHiveTickMs)
	lease, admitted := rt.EntryPopulationLease(testDivision, c.Name)
	if !admitted || uint32(lease.ID) != uint32(instance.Pack(2, 1)) {
		t.Fatalf("character not admitted into the Jangan fortress world: %08x %v", uint32(lease.ID), admitted)
	}
	water := movement.NewAuthorityValidator(gamedatatest.Paths(t).WorldAuthorityDir)
	mv := movement.NewRuntime(nil, simulation.NewWorldStore())
	mv.Now = clock.Now
	mv.Validator = water
	mv.Nav = water
	mv.ClientClip = &movement.ClientClip{Mode: movement.ClipApply, Validator: water}
	mv.GateRule = rt.GateRule(testDivision)
	mv.EnableGroundWalk()

	from := simulation.Spawn{RegionID: janganBarricadeRegion, X: 1027.9, Y: 28, Z: 290}
	to := simulation.Spawn{RegionID: janganBarricadeRegion, X: 1027.9, Y: 28, Z: 335}
	key := simulation.WorldKey(testDivision, c.Name)
	seed := func() simulation.WorldState { return simulation.SeedWorldState(c) }
	groundStep := func() simulation.Spawn {
		now := clock.NowMs()
		mv.Worlds.Update(key, seed, func(w *simulation.WorldState) {
			w.Spawn = to
			w.Run = 100
			w.MoveSegment = w.TravelSegment(from, to, simulation.RunMode, now)
		})
		clock.Advance(2 * time.Second)
		pose := mv.Worlds.Snapshot(key, seed).PersistedSpawn()
		mv.Worlds.Forget(key)
		return pose
	}

	if _, standing := rt.Monsters.StructureByZone(testDivision, lease, janganBarricadeZoneID); standing {
		t.Fatal("the barricade zone is not vacant before the raise")
	}
	if pose := groundStep(); pose.Z < to.Z-0.5 {
		t.Fatalf("an empty barricade zone stopped the step at %+v", pose)
	}

	rt.raiseSiegeStructure(testDivision, siegeManualPlan{fortressID: janganFortressID(t, rt), world: lease.ID,
		zone: janganBarricadeZoneID, refObjID: janganBarricadeRef, guild: 1}, clock.NowMs())
	if _, standing := rt.Monsters.StructureByZone(testDivision, lease, janganBarricadeZoneID); !standing {
		t.Fatal("the raise stood no barricade on its zone")
	}
	if pose := groundStep(); pose.Z >= to.Z-0.5 {
		t.Fatalf("a standing barricade let the step through to %+v", pose)
	}
}
