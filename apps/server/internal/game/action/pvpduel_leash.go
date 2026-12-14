/*
===========================================================================

pvpduel_leash.go - the ranked duel's leash: come back or forfeit

Port-only, custom (SRO_PVP_QUEUE, pvpduel.go). A standing fighter who
leaves the fight's radius around the spot, or its world, is warned and
has pvpDuelLeashGraceMs to come back; coming back clears the warning,
staying out forfeits the match for their side. A teleport out (the
escape items are refused, pvpduel_relation.go) lands far outside and so
forfeits after the same warning. The dead are not leashed: a death is a
round lost wherever it happens, and the reset stands the fallen up back
inside the fight (pvpDuelReturnToMark). A fighter who is offline without the
logout hook having run (a lost session) forfeits at once.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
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
