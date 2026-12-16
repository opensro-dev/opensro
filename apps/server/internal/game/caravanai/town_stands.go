/*
===========================================================================

town_stands.go - where idle Traders and Hunters wait in town

Town stands keep idle traders and recruiters off the shop counter. The
roster index is stable even when a group changes towns together. Each
stand is proven reachable on a clear straight leg from the shop at boot
(wiring_caravanstands.go), so a parked agent can pace a few steps along
that leg and back without new path work beyond the step itself.

===========================================================================
*/
package caravanai

import "math/rand/v2"

const (
	// standPaceDistance is how far a parked agent walks toward the shop
	// and back: enough to read as alive, short of the counter (stands
	// sit 7 m or more out). Port-only, custom (BR-261215-1710-2E37).
	standPaceDistance float32 = 4 * UnitsPerMeter
	// standDwellMinMs and standDwellSpanMs bound the random wait at the
	// stand between paces: 20 to 45 s, so a crowd never moves in step.
	standDwellMinMs  int64 = 20_000
	standDwellSpanMs int64 = 25_000
	// standPaceOutMs is the time from leaving the stand to turning back:
	// the 2 s walk out at walk speed plus a few seconds standing there.
	standPaceOutMs int64 = 6_000
)

/*
================
townStandLocked
================
*/
func (r *Runtime) townStandLocked(u *AgentUnit, town TownID) (Waypoint, bool) {
	spots := r.cfg.TownStands[town]
	if len(spots) == 0 || u.Role == RoleThief {
		return Waypoint{}, false
	}
	return spots[u.townSlot%len(spots)], true
}

/*
================
standOrLocked
================
*/
func (r *Runtime) standOrLocked(u *AgentUnit, town TownID, fallback Waypoint) Waypoint {
	if spot, ok := r.townStandLocked(u, town); ok {
		return spot
	}
	return fallback
}

/*
================
waitAtStandLocked

Use normal, budgeted navigation on return. Once parked, the agent stays
at its stand except for a short pace toward the shop and back every 20
to 45 s (standGoalLocked).
================
*/
func (r *Runtime) waitAtStandLocked(u *AgentUnit, town TownID, nowMs int64) bool {
	stand, ok := r.townStandLocked(u, town)
	if !ok {
		return false
	}
	u.roamAtMs, u.moveDueAtMs, u.escortMoving = 0, 0, false
	target := r.standGoalLocked(u, town, stand, nowMs)
	if WaypointDistance(position(u), target) <= TownStopRadius {
		u.progressAtMs = 0
		return true
	}
	if _, inTown := r.placeAtLocked(position(u)); !inTown {
		r.returnToTownLocked(u, stand, nowMs)
		return true
	}
	u.Walking = true
	r.moveLocked(u, target, u.WalkSpeed()/StepsPerSecond)
	return true
}

/*
================
standGoalLocked

The point a waiting agent heads for: its stand, or, for standPaceOutMs
after each random dwell, its pace point. A clock older than one full
dwell belongs to an earlier wait (a run in between) and starts over at
the stand.
================
*/
func (r *Runtime) standGoalLocked(u *AgentUnit, town TownID, stand Waypoint, nowMs int64) Waypoint {
	if u.standPaceAtMs == 0 || nowMs-u.standPaceAtMs > standDwellMinMs+standDwellSpanMs {
		u.standPacing = false
		u.standPaceAtMs = nowMs + standDwellMinMs + rand.Int64N(standDwellSpanMs)
	}
	if nowMs >= u.standPaceAtMs {
		u.standPacing = !u.standPacing
		u.standPaceAtMs = nowMs + standDwellMinMs + rand.Int64N(standDwellSpanMs)
		if u.standPacing {
			u.standPaceAtMs = nowMs + standPaceOutMs
		}
	}
	if !u.standPacing {
		return stand
	}
	return standPacePoint(stand, r.terminalLocked(town))
}

/*
================
standPacePoint

The point standPaceDistance from the stand toward the shop, on the leg
the stand was proven clear along, and never past half of it.
================
*/
func standPacePoint(stand, shop Waypoint) Waypoint {
	step := min(standPaceDistance, float32(WaypointDistance(stand, shop)/2))
	region, x, z, _ := StepWaypoint(stand.RegionID, stand.X, stand.Z, shop, step)
	return Waypoint{RegionID: region, X: x, Y: stand.Y, Z: z}
}

/*
================
returnToTownLocked

Preserve the existing recovery path for an idle agent stranded outside town.
================
*/
func (r *Runtime) returnToTownLocked(u *AgentUnit, target Waypoint, nowMs int64) {
	if u.Role != RoleTrader && u.State == StateIdleInTown {
		if _, ok := r.townStandLocked(u, u.OriginTown); !ok {
			target = offsetPoint(target, 20, 20)
		}
		u.place(target, nowMs)
		u.pendingTeleport = nil
		u.roamAtMs = 0
		return
	}
	r.moveLocked(u, target, stepDistanceFor(u))
	if u.noteProgress(nowMs) >= stuckTeleportMs {
		u.place(target, nowMs)
	}
}
