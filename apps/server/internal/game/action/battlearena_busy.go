/*
===========================================================================

battlearena_busy.go - the requests of a fighter busy with a flag action

While a Battle Arena fighter runs a flag take or placement the reference
server holds them busy (battleArenaFlagBusy), and every request of theirs
goes through a busy dispatcher instead of the character's own handlers.
That dispatcher answers six requests and drops every other one, moves,
chat, party, trade and logout included, with no answer:

	action command    result 3, error 0x4004   (HandleTargetInteract)
	object select     error 0x6006             (HandleObjectSelect)
	NPC request       error 0x1C0B
	item move         error 0x181D             (the mall purchase too)
	COS command       attack 0x3009, pickup 0x4414; other kinds dropped
	compound          its cancel served, anything else error 0x5814
	client config     served (the quickslot binding)

The v1.150 answers carry each error's low byte, the byte those readers
take (client 7651F1 for the select). The action command and the select
answer under the division lock in their own handlers; this gate answers
the rest ahead of every handler (transport.Hub.SetRequestGate).

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/transport"
)

const (
	// The character's requests: the reference server's object handlers
	// take only 0x7000-0x77FF requests, and the v1.150 requests that
	// stand for them all sit in 0x7000-0x7FFF. Session requests (the
	// scene ready, the reset ack, the port's control extensions) sit
	// below and are no character's.
	characterRequestFirst uint16 = 0x7000
	characterRequestLast  uint16 = 0x7FFF

	// flagBusyItemMoveError is the low byte of the busy item move's 0x181D.
	flagBusyItemMoveError uint8 = 0x1D
	// flagBusyNpcRequestError is the low byte of the busy NPC request's 0x1C0B.
	flagBusyNpcRequestError uint8 = 0x0B
	// flagBusyCosAttackError is the low byte of the busy COS attack's 0x3009.
	flagBusyCosAttackError uint8 = 0x09
	// flagBusyCosPickupError is the low byte of the busy COS pickup's 0x4414.
	flagBusyCosPickupError uint8 = 0x14
	// flagBusyCompoundError is the low byte of the busy compound start's 0x5814.
	flagBusyCompoundError uint8 = 0x14
	// compoundCancelMode is the compound request's first byte for a cancel.
	compoundCancelMode uint8 = 1
	// busyRefusalResult is the result byte of every busy refusal.
	busyRefusalResult uint8 = 2
)

/*
================
BattleArenaBusyGate

The hub's request gate: true when the request belonged to a busy
fighter and was answered or dropped here.
================
*/
func (rt *Runtime) BattleArenaBusyGate(s *transport.Session, opcode uint16, payload []byte) bool {
	if opcode < characterRequestFirst || opcode > characterRequestLast {
		return false
	}
	character, division, bound := enterworld.SessionCharacter(rt.deps, s)
	if !bound {
		return false
	}
	frames, consumed := rt.battleArenaBusyRequest(division, character, opcode, payload)
	if len(frames) > 0 {
		sendFrames(s, frames)
	}
	return consumed
}

/*
================
BattleArenaFlagBusy

Whether a fighter is held busy by a flag action of theirs, for the
lanes that refuse a busy target (the party invite).
================
*/
func (rt *Runtime) BattleArenaFlagBusy(division string, character *enterworld.Character) bool {
	return rt.battleArenaFlagBusy(division, character)
}

/*
================
battleArenaBusyRequest

The busy dispatcher for one request: its answer frames, and whether
the request stops here. A fighter who is not busy passes everything.
================
*/
func (rt *Runtime) battleArenaBusyRequest(division string, character *enterworld.Character, opcode uint16, payload []byte) ([]wire.Frame, bool) {
	if !rt.battleArenaFlagBusy(division, character) {
		return nil, false
	}
	switch opcode {
	case wire.OpTargetInteract, wire.OpObjectSelectRequest, enterworld.OpcodeQuickSlotBinding:
		// Answered by their own handlers (the busy refusals in
		// HandleTargetInteract and HandleObjectSelect), or served.
		return nil, false
	case alchemy.OpCompound:
		if len(payload) > 0 && payload[0] == compoundCancelMode {
			return nil, false
		}
		return []wire.Frame{{Opcode: alchemy.OpCompoundResult, Payload: []byte{busyRefusalResult, flagBusyCompoundError}}}, true
	case alchemy.OpSocket:
		// Stopping an insertion passes; the later client has no busy code.
		return nil, len(payload) == 0 || payload[0] != alchemy.SocketCancel
	case wire.OpItemMoveRequest:
		return failureResult(flagBusyItemMoveError).Frames, true
	case wire.OpNpcActionRequest:
		return []wire.Frame{{Opcode: wire.OpNpcInteractionAck, Payload: wire.EncodeNpcInteractionRefusal(flagBusyNpcRequestError)}}, true
	case wire.OpCosCommandRequest:
		return battleArenaBusyCosCommand(payload), true
	}
	return nil, true
}

/*
================
battleArenaBusyCosCommand

The busy COS command: an attack or a pickup is refused with the COS
named (and the pickup's item), every other kind dropped.
================
*/
func battleArenaBusyCosCommand(payload []byte) []wire.Frame {
	command, err := wire.DecodeCosCommand(payload)
	if err != nil {
		return nil
	}
	w := wire.NewWriter(11).U8(busyRefusalResult).U8(command.Tag)
	switch command.Tag {
	case wire.CosCommandAttackTag:
		w.U8(flagBusyCosAttackError).U32(command.CosGid)
	case wire.CosCommandPickupTag:
		w.U8(flagBusyCosPickupError).U32(command.CosGid).U32(command.TargetGid)
	default:
		return nil
	}
	return []wire.Frame{{Opcode: wire.OpCosCommandResult, Payload: w.Payload()}}
}
