/*
===========================================================================

closedentry.go - name the walk step that enters a closed object

BR-261215-0959-5BA4 (#6448): a player stood inside a buried rock (asset
990, region 0x669B) and none of the logged placement paths had put them
there. Every non-walk placement reports itself (action/placementguard.go);
the walk did not. By the walker's own rule no walk can enter a closed
object (placementguard.go), so a step that does names a hole in the clip.
This observer logs that step once, as it happens, with both poses and
owners. It changes no position.

===========================================================================
*/
package movement

import (
	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/world/simulation"
)

// closedObjectProbe is the movement authority's closed-object query
// (WaterValidator.InsideClosedObject).
type closedObjectProbe interface {
	InsideClosedObject(pose simulation.Spawn) (int, bool)
}

/*
================
samePlacement

Whether two owners stand on the same placed object (any of its cells).
================
*/
func samePlacement(a, b simulation.NavOwner) bool {
	if a.Kind != b.Kind {
		return false
	}
	return a.Object.Surface == b.Object.Surface && a.Object.DX == b.Object.DX &&
		a.Object.DZ == b.Object.DZ && a.Object.Object == b.Object.Object
}

/*
================
Runtime.noteClosedEntry

Logs a ground step that stepped from outside a closed object onto one
of its cells and inside it. Only a step onto a new placement is tested,
so a walk across terrain or along one deck costs nothing. Once inside,
the next step starts inside and logs no more.
================
*/
func (rt *Runtime) noteClosedEntry(key string, from simulation.Spawn, owner simulation.NavOwner, rest simulation.Spawn, restOwner simulation.NavOwner) {
	if restOwner.Kind != simulation.NavOwnerObject || samePlacement(owner, restOwner) {
		return
	}
	probe, ok := rt.Nav.(closedObjectProbe)
	if !ok {
		return
	}
	asset, inside := probe.InsideClosedObject(rest)
	if !inside {
		return
	}
	if _, was := probe.InsideClosedObject(from); was {
		return
	}
	log.WithFields(log.Fields{"mover": key, "asset": asset,
		"from_region": from.RegionID, "from_x": from.X, "from_y": from.Y, "from_z": from.Z, "from_owner": owner.Kind,
		"region": rest.RegionID, "x": rest.X, "y": rest.Y, "z": rest.Z, "owner": restOwner.Object}).
		Warn("movement: walk step entered a closed object")
}
