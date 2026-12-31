/*
===========================================================================

fireworks.go - where a player may start a firework show

Port-only, custom (SRO_FIREWORKS; game/fireworks owns the shows and their
limits). A show needs the open sky of the shared world: not a cave, not an
instance or arena, and not a fortress ground while its war runs, where
nightfall would change the fight.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	fireworkDeadLine  = "You cannot start a firework show while you are dead."
	fireworkPlaceLine = "A firework show needs the open sky. Go outside, away from arenas, dungeons and fortress wars."
)

/*
================
Runtime.FireworkSpot

Where the character stands now, or why no show may start there. The caller
holds the division's read lock.
================
*/
func (rt *Runtime) FireworkSpot(division string, c *enterworld.Character, nowMs int64) (simulation.Spawn, string) {
	if !enterworld.CharacterAlive(c) {
		return simulation.Spawn{}, fireworkDeadLine
	}
	at := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, nowMs)
	if world.IsDungeonRegion(at.RegionID) || domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance ||
		rt.summonFlowerInFortressWar(division, c) {
		return simulation.Spawn{}, fireworkPlaceLine
	}
	return at, ""
}
