/*
===========================================================================

fortress_intro.go - the fortress introduction read and write (0x19/0x1A)

Port-only, not native to the pinned client (#5341): the later server's
fortress manager reads (0x19) and sets (0x1A) the holding guild's
introduction, the text the fortress page shows. The v1.150 client
never sends either action, so the lane stands behind
SRO_FORT_INTRODUCTION: off, both actions are refused as an unknown
fortress and nothing changes. The refusal ladder is the later
server's, in its order: no such fortress (0x03), the requester is not
of the holding guild (0x06), not its master (0x07, set only), the
stored permission is off (0x4C, set only), and a text over 120 bytes
(0x3F, set only). The fortress authority owns the text; this file owns
the wire.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/fortress"
)

// Low bytes of the later server's 0x28xx introduction refusals
// (notice category 0x1E), beside the fortressErr* table.
const (
	fortressErrNotHolder      uint8 = 0x06 // 0x2806: not the holding guild
	fortressErrIntroForbidden uint8 = 0x4c // 0x284C: modification not permitted
	fortressErrIntroTooLong   uint8 = 0x3f // 0x283F: over the 120-byte cap
)

/*
================
fortressIntroService

One introduction request at the fortress manager: the read answers
any member of the holding guild with the text; the set replaces it
for the guild master alone and answers the fortress. The holder is
the temporary holder while a war capture stands, as the tax door
reads it.
================
*/
func (rt *Runtime) fortressIntroService(division string, c *enterworld.Character, request siege.Interaction) OpResult {
	if !fortress.IntroductionEnabled() || rt.Fortresses == nil {
		// Off (or no authority): the action names no fortress the
		// shard serves, which is all a stock client could ever meet.
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	record, ok := rt.Fortresses.Get(division, request.Fortress)
	if !ok {
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	holder := record.Holder()
	if c.GuildID == nil || *c.GuildID == 0 || holder == 0 || *c.GuildID != holder {
		return fortressRefusal(request.Action, fortressErrNotHolder)
	}
	if request.Action == siege.ActionIntroQuery {
		w := wire.NewWriter(16).U8(request.Action).U8(1).U32(record.ID)
		w.U16(uint16(len(record.Introduction))).Bytes([]byte(record.Introduction))
		return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: w.Payload()}}}
	}
	if rt.Guilds == nil {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	_, members, exists := rt.Guilds.Guild(division, holder)
	if !exists {
		return fortressRefusal(request.Action, fortressErrNotHolder)
	}
	if !guildMaster(members, c.ID) {
		return fortressRefusal(request.Action, fortressErrNotMaster)
	}
	if !record.IntroductionPermission {
		return fortressRefusal(request.Action, fortressErrIntroForbidden)
	}
	if len(request.Text) > fortress.MaxIntroductionBytes {
		return fortressRefusal(request.Action, fortressErrIntroTooLong)
	}
	if record.Introduction != request.Text && !rt.Fortresses.SetIntroduction(division, record.ID, request.Text) {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	w := wire.NewWriter(8).U8(request.Action).U8(1).U32(record.ID)
	return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: w.Payload()}}}
}
