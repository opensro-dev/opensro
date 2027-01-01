/*
===========================================================================

fortress_ground.go - Hotan's fortress stands over one closed plate

A walker on one object's deck stops at a closed object of the same height:
the port takes it to stand on that deck (closedWallAtStand). Hotan's castle
is built the other way round. A single flat plate, closed all round, lies
under the whole castle, and the bridge to each gate, the stairs to the staff
and those to the temple run 6 to 8 units over it. Taken for an object on the
deck, the plate closed all three gates: nobody could walk in, and nobody
outside could see the gate to strike it.

So a walker who stands on one of this fortress's own buildings passes, as in
the original's own walk, which steps the cells of the object it stands on and
no other object's. The building is known by its mesh, which names the zones
of Hotan's towers, gates and barricades. Every other deck keeps the rule,
Jangan's fortress included.

The client twin is deck-wall.ts.

===========================================================================
*/
package movement

import (
	"strings"

	"opensro.online/server/internal/game/world/simulation"
)

// castlePlateZone opens the codename of every zone a structure of Hotan's fortress stands on.
const castlePlateZone = "STRUCTURE_POS_HT_"

/*
================
runsOverCastlePlate

Whether a deck is one of Hotan's fortress buildings.
================
*/
func runsOverCastlePlate(deck *objectNavMesh) bool {
	for _, zone := range deck.eventZones {
		if strings.HasPrefix(zone, castlePlateZone) {
			return true
		}
	}
	return false
}

/*
================
standsOverCastlePlate

Whether a pose inside the plate's outline stands on a building over it: it is
on its way across, not stuck inside.
================
*/
func (v *WaterValidator) standsOverCastlePlate(surface *groundSurface, pose simulation.Spawn) bool {
	x, z := seedFrame(surface, pose)
	stand := v.objectDeckStandAt(surface, x, z, pose.Y)
	return stand != nil && runsOverCastlePlate(stand.mesh)
}
