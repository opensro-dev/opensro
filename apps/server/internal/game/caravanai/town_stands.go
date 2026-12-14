// Town stands keep idle traders and recruiters off the shop counter.
// The roster index is stable even when a group changes towns together.
package caravanai

func (r *Runtime) townStandLocked(u *AgentUnit, town TownID) (Waypoint, bool) {
	spots := r.cfg.TownStands[town]
	if len(spots) == 0 || u.Role == RoleThief {
		return Waypoint{}, false
	}
	return spots[u.townSlot%len(spots)], true
}

func (r *Runtime) standOrLocked(u *AgentUnit, town TownID, fallback Waypoint) Waypoint {
	if spot, ok := r.townStandLocked(u, town); ok {
		return spot
	}
	return fallback
}

// Use normal, budgeted navigation on return. Once parked, issue no new
// destination until the agent is dispatched, hired or called to combat.
func (r *Runtime) waitAtStandLocked(u *AgentUnit, town TownID, nowMs int64) bool {
	target, ok := r.townStandLocked(u, town)
	if !ok {
		return false
	}
	u.roamAtMs, u.moveDueAtMs, u.escortMoving = 0, 0, false
	if WaypointDistance(position(u), target) <= TownStopRadius {
		u.progressAtMs = 0
		return true
	}
	if _, inTown := r.placeAtLocked(position(u)); !inTown {
		r.returnToTownLocked(u, target, nowMs)
		return true
	}
	u.Walking = true
	r.moveLocked(u, target, u.WalkSpeed()/StepsPerSecond)
	return true
}

// Preserve the existing recovery path for an idle agent stranded outside town.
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
