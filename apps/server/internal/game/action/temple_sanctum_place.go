/*
===========================================================================

temple_sanctum_place.go - a sanctum answers the travel rules as its own world

On the later server each sanctum is an instance world (its world row's
type is 1), and the rules that ask for a permanent world refuse it: no
recall or death point is saved there, the reverse return scroll is not
used there, and a guild master does not recall from there. An instance
that closed is not entered again at the next login. The port keeps the
sanctums as regions of the open world (pharaohtemple.go), so those rules
ask here for the region too.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/game/world/simulation"
)

// sanctumRecoveryLabel names the login move out of a sanctum in the store.
const sanctumRecoveryLabel = "temple-sanctum-recovery"

/*
================
inSanctum

Whether a character stands in one of the temple's sanctums this instant.
================
*/
func (rt *Runtime) inSanctum(division string, c *enterworld.Character) bool {
	_, inside := pharaohtemple.SanctumAt(rt.standingPoint(division, c).spawn.RegionID)
	return inside
}

/*
================
sanctumKeeps

Whether a character who left the game inside a sanctum may enter it
there again: the sanctum's pair is open, for the union the character
joined. Port-only: the later server keeps the character's own opening by
its instance key, and the port keeps none, so a later opening the same
union won counts as the same one.
================
*/
func (rt *Runtime) sanctumKeeps(division string, c *enterworld.Character, sanctum pharaohtemple.Sanctum) bool {
	s := rt.sanctums
	s.mu.Lock()
	state := s.divisions[division]
	open := state != nil && state.open[sanctum.Schedule] != nil
	s.mu.Unlock()
	return open && pharaohtemple.EntranceAdmits(rt.sanctumEntrance(division, sanctum.Schedule), c.Job.Type)
}

/*
================
recoverClosedSanctum

A login whose saved place is a sanctum that closed, or that the other
union won since, enters at that sanctum's leave target in the Temple,
where its close would have sent the character. A resumed socket keeps its
live state. False when the move could not be saved: the character must
not enter where it stands. The caller holds the division lock.
================
*/
func (rt *Runtime) recoverClosedSanctum(division string, c *enterworld.Character) bool {
	if c == nil || rt.sanctums == nil || domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance {
		return true
	}
	key := simulation.WorldKey(division, c.Name)
	if _, admitted := rt.characterAdmissions.Load(key); admitted {
		return true
	}
	sanctum, inside := pharaohtemple.SanctumAt(simulation.SeedWorldState(c).Spawn.RegionID)
	if !inside || rt.sanctumKeeps(division, c, sanctum) {
		return true
	}
	if !rt.deps.Update(c, sanctumRecoveryLabel, func() bool {
		state := simulation.SeedWorldState(c)
		state.Spawn, state.SpawnSet, state.MoveSegment = sanctumSpawn(sanctum.LeaveTarget), true, nil
		writeBackWorld(c, state)
		return true
	}) {
		return false
	}
	rt.Worlds.Forget(key)
	return true
}
