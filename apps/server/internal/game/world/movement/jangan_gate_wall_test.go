/*
===========================================================================

jangan_gate_wall_test.go - a defender on the Jangan gate wall top

The fortress rig parks a defender bot on the Jangan gatehouse roof, over
the big gate (STRUCTURE_POS_JA_GATE_01), to strike attackers on the
ground outside. This pins, on the real region bundles, that plain ground
clicks carry a walker from the courtyard up the gatehouse stairs to that
roof, and that the line from the roof to the ground 5 m and 10 m south
of the gate is clear: the roof's south edge is a 0x80 hit-record outline,
and the native line test (v1.188 CheckLineOfSight tail) refuses such an
edge only when both ends stand on terrain. The same sight is pinned for
every fortress gate with a roof deck over it.

===========================================================================
*/
package movement

import (
	"math"
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

// The gatehouse (region 0x4547 object guil_cj_cent_ent_close door_01) and
// its roof deck over the gate line, all in region-local units (10 = 1 m).
const (
	// jaGateRegion and jaGateZ place Jangan's big gate
	// (STRUCTURE_POS_JA_GATE_01) in region-local units.
	jaGateRegion = 17479
	jaGateZ      = 1916.0382080078125
	jaYardRegion = 0x4547
	// jaRoofY is the gatehouse roof deck's plane height over terrain at 0.
	jaRoofY = 123.2
	// jaRoofStandZ is the roof stand in the gate's region, 0.4 m north of
	// the gate line (z 1916.04), just inside the roof's south edge.
	jaRoofStandZ = 1912
	// jaHeightTolerance bounds the deck plane against the rested height.
	jaHeightTolerance = 0.5
)

const (
	// gateRoofProbeHeight is how far over a gate's placement the roof probe
	// starts: above every gatehouse roof (Jangan's 123, Constantinople's 141).
	gateRoofProbeHeight = 300
	// gateRoofMinHeight is the least height over the gate an object deck
	// must lie at to be a roof a defender stands on, not the gate's own deck.
	gateRoofMinHeight = 50
)

// jaWallClimb is the ground-click route from the courtyard up the west
// stairs (foot x 345, landing y 67), the north-to-south flight onto the
// wall walk (y 102), the ramp up east onto the roof (y 123) and across
// it to the stand over the gate. Each leg is one straight walk.
var jaWallClimb = []simulation.Spawn{
	{RegionID: jaYardRegion, X: 330, Y: 0, Z: 240},
	{RegionID: jaYardRegion, X: 580, Y: 65, Z: 240},
	{RegionID: jaYardRegion, X: 600, Y: 67, Z: 268},
	{RegionID: jaYardRegion, X: 650, Y: 67, Z: 268},
	{RegionID: jaYardRegion, X: 650, Y: 96, Z: 205},
	{RegionID: jaYardRegion, X: 650, Y: 102, Z: 150},
	{RegionID: jaYardRegion, X: 620, Y: 102, Z: 150},
	{RegionID: jaYardRegion, X: 620, Y: 102, Z: 90},
	{RegionID: jaYardRegion, X: 760, Y: 123, Z: 90},
	{RegionID: jaYardRegion, X: 960, Y: 123, Z: 20},
	{RegionID: jaGateRegion, X: 960, Y: 123, Z: jaRoofStandZ},
}

/*
================
TestWallTopSeesOutsideTheGate

Every climb leg arrives and the pathguard passes it; the walker ends on
the roof deck, which the stand point resolves to on its own; and the
line from there to the ground 5 m and 10 m outside the gate is clear,
both ways.
================
*/
func TestWallTopSeesOutsideTheGate(t *testing.T) {
	validator := realAuthorityValidator(t)
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}

	from := simulation.Spawn{RegionID: jaYardRegion, X: 300, Y: 0, Z: 330}
	owner := simulation.TerrainOwner()
	for i, to := range jaWallClimb {
		clip := validator.ClipMovementPathFrom(from, owner, to)
		if clip.Outcome != ClipArrived {
			t.Fatalf("leg %d to %+v: %s at %+v", i, to, clip.Outcome, clip.Rest)
		}
		if guard := validator.ValidateMovementPathFrom(from, owner, to); guard.Verdict != PathLegal {
			t.Fatalf("leg %d to %+v: pathguard %+v", i, to, guard)
		}
		from, owner = clip.Rest, clip.RestOwner
	}
	if owner.Kind != simulation.NavOwnerObject || math.Abs(from.Y-jaRoofY) > jaHeightTolerance {
		t.Fatalf("climb ended at %+v owner %+v, want the roof deck at y %.1f", from, owner, jaRoofY)
	}

	stand := simulation.Spawn{RegionID: jaGateRegion, X: 960, Y: jaRoofY, Z: jaRoofStandZ}
	resolved, y, ok := validator.ResolveNavOwner(stand, simulation.NavOwner{})
	if !ok || resolved.Kind != simulation.NavOwnerObject || math.Abs(y-jaRoofY) > jaHeightTolerance {
		t.Fatalf("stand point resolves to %+v y %.2f ok %v, want the roof deck", resolved, y, ok)
	}

	for _, metres := range []float64{5, 10} {
		outside := simulation.Spawn{RegionID: jaGateRegion, X: 960, Z: jaGateZ - metres*10}
		outside.Y, _ = validator.TerrainHeightAt(outside.RegionID, outside.X, outside.Z)
		if !rt.LineOfSight(from, owner, outside) {
			t.Errorf("roof to %.0f m outside the gate: blocked", metres)
		}
		if !rt.LineOfSight(outside, simulation.TerrainOwner(), from) {
			t.Errorf("%.0f m outside the gate to the roof: blocked", metres)
		}
	}
}

/*
================
TestEveryGateRoofSeesTheGroundOnBothSides

Every fortress gate with a roof deck over it (the gatehouse a defender
holds): the line from the roof over the gate to the ground 5 m and 10 m
out on either side of the doorway is clear, both ways. Gates with no
deck within the probe over their centre (Bandit's and Hotan's, two of
Constantinople's) are logged.
================
*/
func TestEveryGateRoofSeesTheGroundOnBothSides(t *testing.T) {
	validator := realAuthorityValidator(t)
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	roofs := 0
	for _, structure := range fortressStructures(t, validator) {
		if !strings.Contains(structure.Name, "_GATE_") {
			continue
		}
		probe := simulation.Spawn{RegionID: structure.RegionID, X: structure.X, Y: structure.Y + gateRoofProbeHeight, Z: structure.Z}
		owner, y, ok := validator.ResolveNavOwner(probe, simulation.NavOwner{})
		if !ok || owner.Kind != simulation.NavOwnerObject || y-structure.Y < gateRoofMinHeight {
			t.Logf("%s: no roof deck over the gate", structure.Name)
			continue
		}
		roofs++
		roof := probe
		roof.Y = y
		for _, metres := range []float64{5, 10} {
			for i, outside := range gateSides(validator, structure, metres*10) {
				if !rt.LineOfSight(roof, owner, outside) {
					t.Errorf("%s: roof to %.0f m out on side %d: blocked", structure.Name, metres, i)
				}
				if !rt.LineOfSight(outside, simulation.TerrainOwner(), roof) {
					t.Errorf("%s: %.0f m out on side %d to the roof: blocked", structure.Name, metres, i)
				}
			}
		}
	}
	if roofs == 0 {
		t.Fatal("no gate has a roof deck")
	}
}
