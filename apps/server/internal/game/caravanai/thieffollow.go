/*
===========================================================================

thieffollow.go - how a hired Thief gets back to its leader (port-only)

A Thief never appears beside a player: it leaves the Thief Den by the gate
road of the town nearest to its leader and runs from there. A hirer who
then takes a second portal used to leave it a whole map behind, at the
pace of someone on foot (BR-261226-2034-4E1C: 3,000,000 gold of hires that
never reached the fight). A stranded hired Thief therefore moves to a gate
that is really nearer, and a hired Thief that is behind runs at a Hunter's
speed until it is back.

===========================================================================
*/
package caravanai

const (
	// thiefRegroupGain is how much nearer a gate must be before a stranded
	// Thief moves there. A Thief already at the best gate gains nothing, so
	// it is never moved twice to the same one.
	thiefRegroupGain float64 = EscortTeleportDistance
	// thiefRegroupCheckMs spaces the search over the town gates.
	thiefRegroupCheckMs int64 = 2_000
	// thiefRegroupCalmMs is how long after a hit a Thief may not leave.
	thiefRegroupCalmMs int64 = 10_000
	// ThiefCatchUpRunSpeed is the AI Hunter's run speed (75 +40%).
	ThiefCatchUpRunSpeed float32 = 105
)

/*
================
regroupThiefLocked

Moves an empty Thief to the town gate its leader is nearest to: out of the
Den once the leader has left it, and for a hired Thief again whenever its
leader is far off and another gate is much nearer.
================
*/
func (r *Runtime) regroupThiefLocked(unit *AgentUnit, leader Waypoint, nowMs int64) {
	if unit.carriesGoods {
		return
	}
	if place, in := r.placeAtLocked(leader); in && place == TownThiefDen {
		return
	}
	if place, in := r.placeAtLocked(position(unit)); in && place == TownThiefDen {
		r.placeAtGateLocked(unit, r.nearestTownOutskirtsLocked(leader), nowMs)
		return
	}
	behind := WaypointDistance(position(unit), leader)
	if behind <= EscortTeleportDistance || !unit.mayRegroup(nowMs) {
		return
	}
	unit.regroupAtMs = nowMs + thiefRegroupCheckMs
	gate := r.nearestTownOutskirtsLocked(leader)
	if WaypointDistance(gate, leader)+thiefRegroupGain <= behind {
		r.placeAtGateLocked(unit, gate, nowMs)
	}
}

/*
================
mayRegroup

Only a hired Thief with nothing else going on: no transport out, no loot in
hand or in reach, no return scroll running, and no blow taken lately.
================
*/
func (u *AgentUnit) mayRegroup(nowMs int64) bool {
	if u.HiredBy == "" || nowMs < u.regroupAtMs {
		return false
	}
	if u.transportOut || u.thiefReturning || nowMs < u.lootHoldUntilMs {
		return false
	}
	// The world stops looking for loot while the Thief must rejoin, so an
	// old target stays on record: it counts only until its walk gives up.
	if u.lootGID != 0 && nowMs < u.lootUntilMs {
		return false
	}
	return u.lastAttackedAtMs == 0 || nowMs-u.lastAttackedAtMs >= thiefRegroupCalmMs
}

func (r *Runtime) placeAtGateLocked(unit *AgentUnit, gate Waypoint, nowMs int64) {
	unit.place(gate, nowMs)
	unit.catchingUp, unit.escortMoving, unit.roamAtMs = true, false, 0
}

/*
================
catchUpStep

One step of a follower running back to its leader. A hired Thief on foot
runs at ThiefCatchUpRunSpeed; EscortPace publishes that speed to everyone
watching and is cleared before the next step, so a fight, a cast or the end
of the chase puts its own speed back.
================
*/
func (u *AgentUnit) catchUpStep() float32 {
	if u.Role == RoleThief && u.HiredBy != "" && !u.carriesGoods && !u.transportOut && u.RunSpeed < ThiefCatchUpRunSpeed {
		u.EscortPace = ThiefCatchUpRunSpeed
		return ThiefCatchUpRunSpeed / StepsPerSecond
	}
	return stepDistanceFor(u)
}
