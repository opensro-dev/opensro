/*
===========================================================================

battlearena_reentry.go - a Battle Arena fighter logging back in

Native (#3910). The reference server never saves an instanced world
into a character's record: the saved position follows the player only
while they stand in a world of the catalogue's normal type on its first
layer (the movement's syncs, a teleport's destination, the logout's own
save), so a fighter's record keeps the field point they stood on when
the arena transfer took them, and a logout inside the arena writes
nothing. The login places the character where the record says and asks
the arena nothing. The same logout takes the fighter off the match: it
leaves the match's list of fielded fighters and its side seats, and its
queued revival goes. So a fighter who logs out inside an arena world
logs back in on that field point, whether their match still runs or has
closed, and is no longer one of its fighters: no seat, no team, no arena
scene, no notice, no result and no pay. Nothing refuses their next
application.

The port takes the fighter off the match at the session's close, as
the logout does (battleArenaLogoutLeave). It keeps the arena layer and
pose in the record while the fighter plays (the transfer's return
anchor is the field point the reference record keeps), so the world
entry applies the reference outcome before admission
(world_admission.go): the record goes to its return anchor. The crash recovery is the same rule: no match
outlives the process, so a record a killed process left on an arena
field goes home at its next entry (an orderly stop sends everyone home
itself, battlearena_shutdown.go).

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/styria"
)

/*
================
recoverBattleArena

The entry's arena check, before admission (world_admission.go): a
character whose record names an arena world logged out inside it (or
the process died under them), so they enter on their return anchor.
The logout already took them off their match (battleArenaLogoutLeave).
A resumed socket is no logout: it keeps its live membership. The
caller holds the division door.
================
*/
func (rt *Runtime) recoverBattleArena(division string, c *enterworld.Character) {
	if c == nil {
		return
	}
	// A resumed socket keeps its live membership: the close's
	// evacuation owns an admitted fighter, never the entry.
	if _, admitted := rt.characterAdmissions.Load(simulation.WorldKey(division, c.Name)); admitted {
		return
	}
	world := instance.ID(domain.CharacterWorldInstance(c))
	// A saved Styria layer can still be open or already reused. Only
	// an existing admitted session above may resume a live seat.
	if world.Definition() == instance.DefinitionID(styria.WorldID) {
		rt.battleArenaSendHome(division, c, "styria-recover")
		return
	}
	if _, arena := battlearena.WorldByID(uint16(world.Definition())); !arena {
		return
	}
	rt.battleArenaSendHome(division, c, "battle-arena-recover")
}

/*
================
battleArenaLogoutLeave

The session's close (forgetCharacterLocked): a fighter logging out
while they stand in their match's layer leaves it as the reference
server's logout leave takes them, at the logout itself
(battleArenaLetGo). One who walked or scrolled out first, or logs out
anywhere else, keeps their list entry and side seat, as only a logout
inside an arena world runs the leave. The caller holds the division
door.
================
*/
func (rt *Runtime) battleArenaLogoutLeave(division, name string) {
	c := rt.findCharacter(division, name)
	match := rt.battleArenaMatchOf(division, c)
	if match == nil || instance.ID(domain.CharacterWorldInstance(c)) != match.lease.ID {
		return
	}
	// The carrier's flag falls where they logged out, not where the
	// last reconciliation saw them.
	pose := rt.LiveSpawnFor(division, c)
	match.mu.Lock()
	if p := match.participants[c.ID]; p != nil {
		p.pose, p.hasPose = pose, true
	}
	match.mu.Unlock()
	rt.battleArenaLetGo(match, c.ID)
}

/*
================
battleArenaLetGo

A fighter who logs out inside the arena leaves their match as the
reference server's logout leave takes them, under every rule: off the
list and the side seats (delisted, no longer entered), so no later
send, take or verdict reaches them, and their queued revival is
dropped. Their points stay in the side's score and in the rank list
(scoresFrameLocked). The relog is a new player object, whose
flag-action busy count starts at zero.

DELIBERATE PORT DEVIATION, not native (owner decision 2026-11-28): a
carrier let go here drops the flag where they logged out, and everyone
still listed hears it. Natively a carrier's logout drops nothing, and
the carry sweep later erases the carry without a drop or a notice,
losing the flag; the owner keeps the drop.
================
*/
func (rt *Runtime) battleArenaLetGo(match *battleArenaMatch, characterID int64) {
	match.mu.Lock()
	var pushes []battleArenaPush
	if p := match.participants[characterID]; p != nil && p.entered {
		p.entered = false
		p.delisted = true
		match.dropRevivalLocked(characterID)
		if match.flag != nil {
			match.flag.ResetBusy(characterID)
		}
		// Only a carry falls: the logout leave clears no pole action, so a
		// running take or placement ends unfinished when due, its actor
		// no longer standing in the match (battleArenaFlagTick).
		if match.flag != nil && match.flag.Carrying(characterID) {
			pushes = rt.battleArenaFlagDropLocked(match, p)
		}
	}
	match.mu.Unlock()
	rt.battleArenaPushAll(match.division, pushes)
}

/*
================
battleArenaHome

Where a fighter goes when they leave the arena by a logout or a stop:
the transfer's return anchor (the field point the reference record
keeps), or the appointed town for a record without one (cleared by an
older reconciliation).
================
*/
func (rt *Runtime) battleArenaHome(division string, c *enterworld.Character) travelPoint {
	if c.World == nil || c.World.InstanceReturn == nil {
		return rt.appointedRebirth(division, c)
	}
	anchor := *c.World.InstanceReturn
	home := travelPoint{world: instance.ID(anchor.PackedInstance), spawn: simulation.Spawn{
		RegionID: anchor.RegionID, X: float64(anchor.X), Y: float64(anchor.Y), Z: float64(anchor.Z), Angle: anchor.Angle}}
	if home.world == 0 {
		home.world = instance.ID(domain.DefaultWorldInstance)
	}
	return home
}

/*
================
battleArenaSendHome

Rewrites the record of a fighter with no live session (logging in, or
offline while the server stops) from the arena field to their home, in
one commit, with the return anchor cleared. Everything else the arena
holds about a fighter (side, points, a carried flag, the hostility that
lets sides fight) lives in the match, never on the record, so no other
field needs resetting; the move off the layer ends the event team
(setCharacterWorld). The caller holds the division door.
================
*/
func (rt *Runtime) battleArenaSendHome(division string, c *enterworld.Character, label string) bool {
	home := rt.battleArenaHome(division, c)
	if !rt.deps.Update(c, label, func() bool {
		state := simulation.SeedWorldState(c)
		state.Spawn = home.spawn
		state.MoveSegment = nil
		writeBackWorld(c, state)
		rt.setCombatPetWorld(c, home.world)
		c.World.InstanceReturn = nil
		return true
	}) {
		return false
	}
	// Admission must seed from the restored town, not the arena pose the
	// previous session left in the movement lane.
	rt.Worlds.Forget(simulation.WorldKey(division, c.Name))
	return true
}
