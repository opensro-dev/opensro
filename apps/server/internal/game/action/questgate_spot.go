/*
===========================================================================

questgate_spot.go - where an exit gate or a Hole's gate stands

The reference server's quest handlers place the gate at a random offset from
the fallen boss and ask no more. In a town that put a Forgotten World gate
behind a wall or inside a building about one time in five, where its owner
could neither see nor click it, with the Hole used up (BR-261227-1257-0867).

Port-only: the gate stands where a straight walk from its origin arrives. The
offset stays the reference one.

===========================================================================
*/
package action

import "opensro.online/server/internal/game/world/simulation"

const (
	// The reference quest handlers place the gate 20 to 100 from the
	// fallen boss on each horizontal axis, facing a random direction.
	questGateOffsetMin  = 20.0
	questGateOffsetSpan = 80.0
	// questGateSpotTries is how many random spots are tried before the gate
	// stands at its origin.
	questGateSpotTries = 8
)

/*
================
gateSpot

A random spot beside at that a straight walk from there reaches, on the
ground of that spot. at itself when none of the tries is. walker is the
character the walk is asked for; empty for a gate that has no owner.
================
*/
func (rt *Runtime) gateSpot(walker string, at simulation.Spawn, roll func() float64) simulation.Spawn {
	for range questGateSpotTries {
		spot := at
		spot.X += roll()*questGateOffsetSpan + questGateOffsetMin
		spot.Z += roll()*questGateOffsetSpan + questGateOffsetMin
		spot = simulation.NormalizeSpawnFrame(spot)
		if rt.ConstrainMovement == nil {
			return spot
		}
		reached, refusal := rt.ConstrainMovement(walker, at, spot)
		if refusal == nil && reached.RegionID == spot.RegionID && reached.X == spot.X && reached.Z == spot.Z {
			return reached
		}
	}
	return at
}
