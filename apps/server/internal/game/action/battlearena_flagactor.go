/*
===========================================================================

battlearena_flagactor.go - the Flag rule's questions about one fighter

Whether a fighter carries the flag, is busy with a take or placement,
and how a running action stops. Split from battlearena_flag.go
unchanged.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
battleArenaFlagCarrier

Whether a character carries a flag in a running Flag match. No skill
or item rule asks it: the reference server gates no carrier's cast.
================
*/
func (rt *Runtime) battleArenaFlagCarrier(division string, character *enterworld.Character) bool {
	match := rt.battleArenaMatchOf(division, character)
	if match == nil || match.flag == nil {
		return false
	}
	match.mu.Lock()
	defer match.mu.Unlock()
	return match.flag.Carrying(character.ID)
}

/*
================
battleArenaFlagBusy

Whether a fighter is held busy by the Flag rule: the reference
server's per-player busy count, raised at a take's or placement's start
and lowered at a placement's end, a settled take and each clear, sets
the player's busy byte while above zero (FlagField.Acting). While it is
set the reference server skips the player's command tick and sends
each request through a busy dispatcher (battlearena_busy.go), which
answers six of them and drops every other one; other players' party
and academy invites to them are refused, and their pickups and their
COS's are refused at the grant. The close lowers no count: the
evacuation's teleport makes a new player object, whose count starts
at zero, so a fighter left busy stays busy until they leave the match's
layer. A relog makes a new object too (battleArenaLetGo).
================
*/
func (rt *Runtime) battleArenaFlagBusy(division string, character *enterworld.Character) bool {
	match := rt.battleArenaMatchOf(division, character)
	if match == nil || match.flag == nil {
		return false
	}
	match.mu.Lock()
	defer match.mu.Unlock()
	return match.flag.Acting(character.ID)
}

/*
================
battleArenaFlagStopActions

The flag actions' stop of their actor, the player's action cancel that
keeps every effect but the conditional ones: the reference server's
start, end and clear each call it. It is the abnormal owner's
CancelActions(false), the same cancel a freeze runs: the walk settles at
the live point, the attack or skill command and its pursuit end, a
preparing cast closes and the conditional effects retire. A pickup
approach is an action command too, so it ends with them. Returns the
fighter's private frames and the frames for them and their viewers,
for the caller to publish; nothing for a record being deleted. The
caller holds the division door, not the match lock.
================
*/
func (rt *Runtime) battleArenaFlagStopActions(division string, c *enterworld.Character) (actor, public []wire.Frame) {
	var owner *playerAbnormalOwner
	if !rt.deps.Update(c, "battle-arena-flag-stop", func() bool {
		if c.DeletePending {
			return false
		}
		owner = rt.newPlayerAbnormalOwner(division, c, rt.Now().UnixMilli())
		owner.CancelActions(false)
		owner.commit()
		return true
	}) {
		return nil, nil
	}
	rt.Pending.Clear(grounditem.PendingKey(division, c.Name))
	publication := rt.playerAbnormalPublication(division, c, owner)
	return publication.actor, publication.public
}

/*
================
battleArenaFlagStop

battleArenaFlagStopActions, published: the private frames to the
fighter, the rest to them and their viewers. The caller holds the
division door, not the match lock.
================
*/
func (rt *Runtime) battleArenaFlagStop(division string, c *enterworld.Character) {
	actor, public := rt.battleArenaFlagStopActions(division, c)
	if len(actor) > 0 && rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(division, c.Name, actor)
	}
	rt.publishBodyStatus(division, c.Name, public)
}
