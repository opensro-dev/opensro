/*
===========================================================================

fortress_ground.go - a fortress's bridges and stairs run through its walls

A walker on one object's deck stops at a closed object of the same height:
the port takes it to stand on that deck (closedWallAtStand). A fortress is
built the other way round. Hotan's wall is one closed object 6 units high,
and the bridge to each gate, the stairs to the staff and those to the
temple lie 6 to 8 units higher and run through it. Taken for an object on
the deck, that wall closed all three gates: nobody could walk in, and
nobody outside could see the gate to strike it.

So on a fortress's ground a deck carries its walker past closed objects, as
the original's own walk does: it steps the cells of the object it stands on
and no other object's. The ground is known by the buildings: a fortress
building's mesh names the zones its towers, gates and barricades stand on.

The client twin is deck-wall.ts.

===========================================================================
*/
package movement

import (
	"strings"

	"opensro.online/server/internal/game/world/simulation"
)

// fortressZoneStem opens the codename of every zone a fortress structure stands on.
const fortressZoneStem = "STRUCTURE_POS_"

/*
================
fortressBuilding

Whether a mesh names a zone of a fortress structure.
================
*/
func fortressBuilding(mesh *objectNavMesh) bool {
	for _, zone := range mesh.eventZones {
		if strings.HasPrefix(zone, fortressZoneStem) {
			return true
		}
	}
	return false
}

/*
================
holdsFortressBuilding
================
*/
func holdsFortressBuilding(set []resolvedObjectNav) bool {
	for i := range set {
		for _, mesh := range set[i].meshes {
			if fortressBuilding(mesh) {
				return true
			}
		}
	}
	return false
}

/*
================
markFortressGround

Marks every placement of a region that holds a fortress building.
================
*/
func markFortressGround(set []resolvedObjectNav) {
	if !holdsFortressBuilding(set) {
		return
	}
	for i := range set {
		set[i].fortress = true
	}
}

/*
================
onFortressPassage

Whether a pose over a closed object on a fortress's ground stands on another
object's deck: it is on its way through the wall, not inside it.
================
*/
func (v *WaterValidator) onFortressPassage(surface *groundSurface, closed *resolvedObjectNav, pose simulation.Spawn) bool {
	if !closed.fortress {
		return false
	}
	x, z := seedFrame(surface, pose)
	stand := v.objectDeckStandAt(surface, x, z, pose.Y)
	return stand != nil && stand.placement.assetID != closed.placement.assetID
}
