package movement

import (
	"opensro.online/server/internal/game/world/simulation"
	"testing"
)

/*
================
TestDeniedJanganPortalCanWalkOffPad
================
*/
func TestDeniedJanganPortalCanWalkOffPad(t *testing.T) {
	v := realAuthorityValidator(t)
	for _, coords := range [][4]float64{{162.31, 587.766, 189, 689}, {202.67855, 574.064, 276, 412}, {202.67855, 574.064, 60, 412}, {202.67855, 574.064, 60, 580}, {202.67855, 574.064, 212, 554}} {
		from := simulation.Spawn{RegionID: 23720, X: coords[0], Y: 171.29, Z: coords[1]}
		to := simulation.Spawn{RegionID: 23720, X: coords[2], Y: 169, Z: coords[3]}
		r := v.ClipMovementPath(from, to)
		if r.Outcome != ClipArrived {
			t.Errorf("%v: %s %s %+v", coords, r.Outcome, r.Class, r.Rest)
		}
	}
}

/*
================
TestJanganGateAttackSightFromApproach

Use the reported attacker position and the actual gate line.
================
*/
func TestJanganGateAttackSightFromApproach(t *testing.T) {
	v := realAuthorityValidator(t)
	rt := Runtime{ClientClip: &ClientClip{Validator: v, Mode: ClipApply}}
	from := simulation.Spawn{RegionID: jaGateRegion, X: 962, Z: 1895}
	to := simulation.Spawn{RegionID: jaGateRegion, X: 961.65, Z: jaGateZ}
	if !rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("the gate blocks a strike at its own position")
	}
}

/*
================
TestGuildPortalRetainsEntryWallAndOriginalMesh
================
*/
func TestGuildPortalRetainsEntryWallAndOriginalMesh(t *testing.T) {
	m := &objectNavMesh{cellA: []uint16{0, 1}, eventNames: []string{"EVENT"}, outline: objectNavEdges{flags: []byte{3, 3, 3, 3}}}
	rows := []*objectNavMesh{m}
	pad := portalExitMeshes(rows)[0]
	if pad == m || m.outline.flags[0] != 3 || !objectNavEdgeBlocks(pad.outline.flags[0], true, false) || objectNavEdgeBlocks(pad.outline.flags[0], true, true) {
		t.Fatal("portal exit must remain one way")
	}
	m.outline.flags[0] = 8
	if portalExitMeshes(rows)[0] != m {
		t.Fatal("linked gate modified")
	}
}
