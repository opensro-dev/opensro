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

No road leads over a river or a cliff its leader crossed by ferry, portal or
a way round. A hired Thief that stands still on its way back is therefore
put on the leader's own footsteps, as far behind as they are kept but never
beside the leader, and walks them from there (BR-261227-1334-36DA).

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
	// thiefTrailMax is how many of its leader's footsteps a hired Thief
	// remembers: 150m of them, so it rejoins from out of sight.
	thiefTrailMax = int(EscortTeleportDistance / trailStep)
	// thiefTrailJump is a gap between two footsteps nobody walks: the leader
	// took a ferry or a portal, and its way starts anew at the landing.
	thiefTrailJump float64 = 32 * UnitsPerMeter
	// dungeonRegionBit marks the regions without a road (caves, instances).
	dungeonRegionBit uint16 = 0x8000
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

Whether a hired Thief may look for a nearer gate now.
================
*/
func (u *AgentUnit) mayRegroup(nowMs int64) bool {
	return u.HiredBy != "" && nowMs >= u.regroupAtMs && u.freeToMoveOn(nowMs)
}

/*
================
freeToMoveOn

Whether a Thief has nothing else going on: no goods, no transport out, no
loot in reach, no return scroll running, and no blow taken lately.
================
*/
func (u *AgentUnit) freeToMoveOn(nowMs int64) bool {
	if u.carriesGoods || u.transportOut || u.thiefReturning || nowMs < u.lootHoldUntilMs {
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

/*
================
noteThiefTrail

Remembers where a hired Thief's leader walks. The steps inside a town are
left out: a Thief does not enter one.
================
*/
func (u *AgentUnit) noteThiefTrail(leader Waypoint) {
	if n := len(u.trail); n > 0 {
		gap := WaypointDistance(u.trail[n-1], leader)
		if gap < trailStep {
			return
		}
		if gap > thiefTrailJump {
			u.trail, u.onTrail = nil, false
		}
	}
	if leader.RegionID&dungeonRegionBit != 0 || isThiefCityWaypoint(leader) {
		return
	}
	u.trail = append(u.trail, leader)
	if len(u.trail) > thiefTrailMax {
		u.trail = u.trail[len(u.trail)-thiefTrailMax:]
	}
}

/*
================
stepThiefCatchUpLocked

A hired Thief runs straight at its leader. Once it has stood still for
followStuckMs it goes on from an old footstep instead, and keeps to them
until it is back. While the leader waits near all of them the Thief waits
too: it never appears beside a player.
================
*/
func (r *Runtime) stepThiefCatchUpLocked(unit *AgentUnit, leader Waypoint, nowMs int64) {
	target := leader
	if unit.onTrail {
		target = unit.nextFootstep(leader)
	}
	r.moveLocked(unit, target, unit.catchUpStep())
	if unit.noteProgress(nowMs) < followStuckMs || !unit.freeToMoveOn(nowMs) {
		return
	}
	if step, ok := unit.farFootstep(leader); ok {
		unit.place(step, nowMs)
		unit.onTrail = true
	}
}

/*
================
farFootstep

The oldest footstep outside the leader's escort radius; false when the
leader has not left that radius since its last ferry or portal.
================
*/
func (u *AgentUnit) farFootstep(leader Waypoint) (Waypoint, bool) {
	for _, step := range u.trail {
		if WaypointDistance(step, leader) >= EscortRoamRadius {
			return step, true
		}
	}
	return Waypoint{}, false
}

/*
================
nextFootstep

The footstep after the last one the Thief has reached, or the leader itself
after the newest.
================
*/
func (u *AgentUnit) nextFootstep(leader Waypoint) Waypoint {
	here := position(u)
	for i := len(u.trail) - 1; i >= 0; i-- {
		if WaypointDistance(here, u.trail[i]) > trailReached {
			continue
		}
		if i+1 < len(u.trail) {
			return u.trail[i+1]
		}
		return leader
	}
	if len(u.trail) > 0 {
		return u.trail[0]
	}
	return leader
}
