/*
===========================================================================

fortress_staff.go - fortress employment replies and holder synchronization

The reference server queries flags and hires, and sends holder flags only to the
holder guild, not its allies. The holder may be temporary during a war.

===========================================================================
*/
package action

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/social/guild"
)

/*
================
fortressHolderFlags
================
*/
func fortressHolderFlags(id uint32, flags uint8) wire.Frame {
	return wire.Frame{Opcode: opFortressWarState, Payload: wire.NewWriter(6).U8(0x12).U32(id).U8(flags).Payload()}
}

/*
================
FortressHolderFrames

The reference server sends the holder flags on siege-world entry even outside war.
================
*/
func (rt *Runtime) FortressHolderFrames(division string, c *enterworld.Character) []wire.Frame {
	unlock := rt.lockDivision(division)
	defer unlock()
	c = rt.characterSnapshot(division, c)
	if c == nil {
		return nil
	}
	return rt.fortressHolderFramesFor(division, entrantOf(c))
}

/*
================
fortressHolderFramesFor

FortressHolderFrames for an entrant read by the caller, with the division
lock held.
================
*/
func (rt *Runtime) fortressHolderFramesFor(division string, entrant fortressEntrant) []wire.Frame {
	if rt.Fortresses == nil || rt.Guilds == nil || entrant.guild == 0 {
		return nil
	}
	id, ok := rt.Fortresses.ForWorld(entrant.world)
	if !ok {
		return nil
	}
	record, ok := rt.Fortresses.Get(division, id)
	if !ok || record.Holder() != entrant.guild {
		return nil
	}
	if _, ok := rt.Guilds.GuildRecord(division, record.Holder()); !ok {
		return nil
	}
	return []wire.Frame{fortressHolderFlags(id, record.StaffFlags)}
}

/*
================
fortressStaffService

NPC admission precedes both operations, and the staff panel read is
one of the manager reads the visible-service filter judges
(fortress_services.go). The durable hire door rechecks master,
overlap, gold and GP under its lock.
================
*/
func (rt *Runtime) fortressStaffService(division string, c *enterworld.Character, request siege.Interaction) OpResult {
	if rt.Fortresses == nil {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	record, ok := rt.Fortresses.Get(division, request.Fortress)
	if request.Action == siege.ActionStaffQuery {
		if !ok {
			return fortressRefusal(request.Action, fortressErrInvalid)
		}
		return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: []byte{request.Action, 1, record.StaffFlags}}}}
	}
	code, err := rt.Fortresses.HireStaff(division, request.Fortress, c.ID, request.Value8)
	if err != nil {
		log.WithError(err).Error("fortress staff hire")
		code = fortressErrUnknown
	}
	if code != 0 {
		return fortressRefusal(request.Action, code)
	}
	record, _ = rt.Fortresses.Get(division, request.Fortress)
	state := fortressHolderFlags(record.ID, record.StaffFlags)
	var updates []wire.Frame
	if rt.Guilds != nil {
		if row, members, exists := rt.Guilds.Guild(division, record.Holder()); exists {
			updates = []wire.Frame{{Opcode: guild.OpGuildUpdatePush, Payload: guild.EncodeGuildGp3B29(row.GP)}}
			rt.pushGuildMembers(division, record.Holder(), members, c.ID, append(append([]wire.Frame{}, updates...), state))
		}
	}
	return OpResult{Frames: append(updates, goldFrame(c), wire.Frame{Opcode: opFortressInteractionResult, Payload: []byte{request.Action, 1, record.StaffFlags}}, state)}
}
