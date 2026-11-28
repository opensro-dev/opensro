/*
===========================================================================

camp_helpers_test.go - the walled camp a placed object's nav mesh gives a gate

Test helpers for the Battle Arena's gate camps (#3910). A team's gate
stands on a later-client object deck whose camp is closed off by
one-sided internal edges (flags 1 and 2: the client's
CRTNavMeshObj_WalkOwnedCells side-block bits), so a fighter can walk out
of the camp and never back in. The camp is the set of cells reachable
from the gate's landing cell across internal edges open both ways. The
camp protects nobody (the reference server's arena attack check has no
camp test); the tests read it only to prove the walls are one-way.

===========================================================================
*/
package movement

import (
	"math"

	"opensro.online/server/internal/game/world/simulation"
)

// edgeSideBlocks are an internal edge's one-sided bits: 2 blocks the
// crossing from its source cell, 1 from its destination cell.
const edgeSideBlocks byte = 0x3

// campPlacementTolerance is how near two stands' placement origins must
// lie to be one placed object read through two regions' entries.
const campPlacementTolerance = 0.5

/*
================
WaterValidator.campCells

The cells of mesh reachable from cell across internal edges with no
one-sided bit.
================
*/
func (v *WaterValidator) campCells(mesh *objectNavMesh, cell int) []bool {
	count := mesh.cellCount()
	cells := make([]bool, count)
	cells[cell] = true
	queue := []int{cell}
	for len(queue) > 0 {
		at := queue[0]
		queue = queue[1:]
		for i, flags := range mesh.internal.flags {
			if flags&edgeSideBlocks != 0 {
				continue
			}
			a, b := int(mesh.internal.srcCell[i]), int(mesh.internal.dstCell[i])
			if a >= count || b >= count {
				continue
			}
			next := -1
			if a == at {
				next = b
			} else if b == at {
				next = a
			}
			if next >= 0 && !cells[next] {
				cells[next] = true
				queue = append(queue, next)
			}
		}
	}
	return cells
}

/*
================
WaterValidator.objectStandAt

The object stand that owns a point by the entry rule (nearest height,
terrain wins ties), or nil when terrain or nothing owns it.
================
*/
func (v *WaterValidator) objectStandAt(p simulation.Spawn) *objectDeckStand {
	owner, _, ok := v.ResolveNavOwner(p, simulation.NavOwner{})
	if !ok {
		return nil
	}
	return v.standForOwner(owner)
}

/*
================
WaterValidator.InCamp

Whether at stands in the camp of the gate at gate: on the same placed
object's mesh as the gate's landing, in a cell the landing reaches
without crossing a one-sided edge. False whenever either point is not
on an object, so a ground without such a deck has no camp here.
================
*/
func (v *WaterValidator) InCamp(gate, at simulation.Spawn) bool {
	landingY, ok := v.WalkableSpawnHeightAt(gate.RegionID, gate.X, gate.Y, gate.Z)
	if !ok {
		return false
	}
	from := v.objectStandAt(simulation.Spawn{RegionID: gate.RegionID, X: gate.X, Y: landingY, Z: gate.Z})
	to := v.objectStandAt(at)
	if from == nil || to == nil || from.mesh != to.mesh {
		return false
	}
	if math.Abs(from.anchorX+from.placement.x-to.anchorX-to.placement.x) > campPlacementTolerance ||
		math.Abs(from.anchorZ+from.placement.z-to.anchorZ-to.placement.z) > campPlacementTolerance {
		return false
	}
	return v.campCells(from.mesh, from.cellIndex)[to.cellIndex]
}
