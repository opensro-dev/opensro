/*
===========================================================================

pvpduel_leash.go - the ranked duel's leash: come back or forfeit

Port-only, custom (SRO_PVP_QUEUE, pvpduel.go). A standing fighter who
leaves the fight's radius around the spot, or its world, is warned and
has pvpDuelLeashGraceMs to come back; coming back clears the warning,
staying out forfeits the match for their side. Only a fighter's own way
leads out: an opponent's hit pushes nobody past the edge
(pvpDuelPushEnd). A teleport out (the
escape items are refused, pvpduel_relation.go) lands far outside and so
forfeits after the same warning. The dead are not leashed: a death is a
round lost wherever it happens, and the reset stands the fallen up back
inside the fight (pvpDuelReturnToMark). A fighter who is offline without the
logout hook having run (a lost session) forfeits at once.

===========================================================================
*/

package action

import (
	"math"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
pvpDuelOutside

Whether a standing fighter is out of the fight: in another world, or
farther than the radius from the spot.
================
*/
func (rt *Runtime) pvpDuelOutside(match *pvpDuelMatch, f *pvpDuelFighter, c *enterworld.Character) bool {
	if instance.ID(domain.CharacterWorldInstance(c)) != f.homeWorld {
		return true
	}
	return simulation.WorldDistance2D(rt.LiveSpawnFor(match.division, c), pvpDuelSpots[match.spot]) > pvpDuelLeashRadius
}

/*
================
pvpDuelCheckArena

Only an active round runs the forfeit clock. During a protected
countdown put a stray fighter back on their mark. Never send anyone
on another trip before the previous scene has loaded.
================
*/
func (rt *Runtime) pvpDuelCheckArena(match *pvpDuelMatch, nowMs int64) bool {
	if match.phase == wire.PvpDuelPhaseCountdown && match.phaseEndMs == 0 {
		return false
	}
	for _, f := range match.fighters {
		if f.gone {
			continue
		}
		c := rt.findCharacterByID(match.division, f.id)
		if _, online := rt.EntryPopulationLease(match.division, f.name); c == nil || !online {
			rt.pvpDuelStopEarly(match, 1-f.side, "lost_admission", nowMs)
			return true
		}
		if match.phase != wire.PvpDuelPhaseFight {
			if rt.pvpDuelProtectedBoundary(match, f, c, nowMs) {
				return true
			}
			continue
		}
		if rt.pvpDuelLeashOne(match, f, c, nowMs) {
			rt.pvpDuelStopEarly(match, 1-f.side, "boundary", nowMs)
			return true
		}
	}
	return false
}

/*
================
pvpDuelLeashOne

Starts, clears or runs out one fighter's warning; true when it ran out.
================
*/
func (rt *Runtime) pvpDuelLeashOne(match *pvpDuelMatch, f *pvpDuelFighter, c *enterworld.Character, nowMs int64) bool {
	alive := false
	rt.deps.Read(match.division, func() { alive = enterworld.CharacterAlive(c) })
	outside := alive && rt.pvpDuelOutside(match, f, c)
	switch {
	case outside && f.outsideMs == 0:
		f.outsideMs = nowMs
		rt.pvpDuelPush(match.division, f.name, pvpDuelFrame(wire.EncodePvpDuelLeash(true, pvpDuelLeashGraceMs)))
	case !outside && f.outsideMs != 0:
		f.outsideMs = 0
		rt.pvpDuelPush(match.division, f.name, pvpDuelFrame(wire.EncodePvpDuelLeash(false, 0)))
	case outside && nowMs-f.outsideMs >= pvpDuelLeashGraceMs:
		return true
	}
	return false
}

/*
================
pvpDuelPushEnd

Where a hit's push from one point to another ends for this character: a
fighter stops at the push radius, and one who already stands past it
stays. Anybody else goes the whole way.
================
*/
func (rt *Runtime) pvpDuelPushEnd(victim *enterworld.Character, from, to simulation.Spawn) simulation.Spawn {
	event := rt.pvpDuel
	if event == nil {
		return to
	}
	event.mu.Lock()
	match, f := event.matchOf(victim)
	event.mu.Unlock()
	if f == nil {
		return to
	}
	return pushEndInside(pvpDuelSpots[match.spot], from, to, pvpDuelPushRadius)
}

/*
================
pushEndInside

The last point of the straight push that lies within radius of centre.
It solves |start + share * push| = radius for the share of the push.
================
*/
func pushEndInside(centre, from, to simulation.Spawn, radius float64) simulation.Spawn {
	if simulation.WorldDistance2D(to, centre) <= radius {
		return to
	}
	start := worldgeom.RegionXZ{RegionID: from.RegionID, X: from.X, Z: from.Z}
	sx, sz := worldgeom.Delta(worldgeom.RegionXZ{RegionID: centre.RegionID, X: centre.X, Z: centre.Z}, start)
	dx, dz := worldgeom.Delta(start, worldgeom.RegionXZ{RegionID: to.RegionID, X: to.X, Z: to.Z})
	room := radius*radius - sx*sx - sz*sz
	length := dx*dx + dz*dz
	if room <= 0 || length == 0 {
		return from
	}
	along := sx*dx + sz*dz
	share := (math.Sqrt(along*along+length*room) - along) / length
	end := from
	end.X += dx * share
	end.Z += dz * share
	return simulation.NormalizeSpawnFrame(end)
}
