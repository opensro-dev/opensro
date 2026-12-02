/*
===========================================================================

aggress_activation_test.go - a hatched row's sight aggression

The reference server's tactics reset (0053f4d0) latches the row's
AggressType as the activation's effective type, replacing type 2 with
AggressData <= rand()%100; the acquisition query (005478f0) then sight-
aggros for effective types 0 and 3. The port used to keep only type 0,
so a later-content row of type 2 or 3 hatched passive and never engaged
a player standing inside its sight (#5168).

===========================================================================
*/
package monster_test

import (
	"testing"

	. "opensro.online/server/internal/game/world/monster"
)

/*
================
hatchedTactics

One nest of the given tactics row, hatched through the registry: the
tactics the spawned instance resolves.
================
*/
func hatchedTactics(t *testing.T, controls TacticsControls) Tactics {
	t.Helper()
	const region = uint16(25258)
	refs := map[uint32]MonsterRef{
		1933: {RefObjID: 1933, TidWord: 0x00C6, Codename: "MOB_CH_MANGNYANG", WalkSpeed: 8, RunSpeed: 22, ScaleDenom: 100, MaxHP: 54},
	}
	registry := newMonsterState(TemplateFromParts(refs, []NestRow{{
		SpawnPoint:   SpawnPoint{RefObjID: 1933, RegionID: region, X: 100, Y: 10, Z: 100},
		PolicyPinned: true, MaxCount: 1,
		Controls: controls, HasControls: true, SightRange: float64(controls.SightRange),
	}}))
	// More zero words than any hatch of this nest draws; crtWords fails
	// the test if the hatch ever draws past the script.
	registry.SetRandomSource(crtWords(t, 0, 0, 0, 0, 0, 0, 0, 0))
	registry.StartDivision("division")
	registry.AdvancePopulation(registry.CurrentTimeMillis())
	instances := registry.InstancesInRegions("division", []uint16{region})
	if len(instances) != 1 {
		t.Fatalf("instances = %d, want 1", len(instances))
	}
	return ResolveTactics(&instances[0])
}

/*
================
TestType3RowHatchesSightAggressive
================
*/
func TestType3RowHatchesSightAggressive(t *testing.T) {
	tactics := hatchedTactics(t, TacticsControls{AggressType: 3, SightRange: 115})
	if !tactics.Aggressive {
		t.Fatal("a type-3 row hatched passive: the acquisition query runs for effective type 3")
	}
	if tactics.SightRange <= 0 {
		t.Fatalf("type-3 tactics lost their sight: %+v", tactics)
	}
}

/*
================
TestType2RowHatchesByItsAggressDataRoll
================
*/
func TestType2RowHatchesByItsAggressDataRoll(t *testing.T) {
	if tactics := hatchedTactics(t, TacticsControls{AggressType: 2, AggressData: 100, SightRange: 115}); !tactics.Aggressive {
		t.Fatal("a type-2 row at AggressData 100 must hatch aggressive: rand()%100 < 100 always")
	}
	if tactics := hatchedTactics(t, TacticsControls{AggressType: 2, AggressData: 0, SightRange: 115}); tactics.Aggressive {
		t.Fatal("a type-2 row at AggressData 0 must hatch passive: rand()%100 < 0 never")
	}
}

/*
================
TestType1RowHatchesPassive
================
*/
func TestType1RowHatchesPassive(t *testing.T) {
	if tactics := hatchedTactics(t, TacticsControls{AggressType: 1, SightRange: 115}); tactics.Aggressive {
		t.Fatal("a type-1 row hatched aggressive")
	}
}
