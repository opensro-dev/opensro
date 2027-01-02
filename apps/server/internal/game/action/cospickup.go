/*
===========================================================================

cospickup.go - native COS pickup commands share the inventory authority

The client drop manager submits 0x769E/tag 8. Inventory mutation still belongs
to applyCosGroundAt; this adapter owns the command acknowledgement across both
immediate completion and the existing asynchronous pet approach lifecycle.

===========================================================================
*/
package action

import (
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

const (
	cosPickupSucceeded uint8 = 1
	// The client's 77DD10 result table retires unavailable targets for code 2.
	// Generic invalid/lifecycle refusals use that client-defined class; the
	// later server's broader error namespace is not copied onto the 1.150 wire.
	cosPickupUnavailable uint8 = 2
	// Reference server: 0x189C (low byte 0x9C) arms the client's 77DD10 3 s pet retry
	// backoff without disabling auto-pickup when a shared-loot party member
	// (or the owner in an item-share party on a personal quest drop) cannot
	// accept the item.
	cosPickupRetryBackoff uint8 = 0x9C
	// A pet called back from an approach. The reference server answers 0x189C
	// when a pet leaves its pickup state with a drop pending, which pauses
	// the pet for 3 s and keeps the drop (client 77DE1E). The port's client
	// holds the drop, not the pet, on 0x9C; 0x14 is the same native class
	// and still pauses the pet there.
	cosPickupPetPause uint8 = 0x14
	// Client 77DD10 disables automatic pickup for B4/B5. The reference server emits 0x18B4 when a
	// COS container is full, and 0x18B5 when the owner's player bag
	// is full on a personal quest drop outside an item-share party.
	cosPickupBagFull      uint8 = 0xB4
	cosPickupOwnerBagFull uint8 = 0xB5
)

/*
================
cosPickupAcknowledgement

Client 74FCD0 reads a result byte only for failure, and always reads the item GID
for selector 8. The inventory receipt alone does not clear command pending.
================
*/
func cosPickupAcknowledgement(command wire.CosCommand, code uint8) wire.Frame {
	w := wire.NewWriter(11)
	if code == cosPickupSucceeded {
		w.U8(1).U8(wire.CosCommandPickupTag)
	} else {
		w.U8(2).U8(wire.CosCommandPickupTag).U8(code)
	}
	return wire.Frame{Opcode: wire.OpCosCommandResult, Payload: w.U32(command.CosGid).U32(command.TargetGid).Payload()}
}

/*
================
finishCosPickupCommand

Keep committed item receipts and peer animations intact. An empty result is
a queued approach, so its acknowledgement must wait for the terminal tick.
================
*/
func finishCosPickupCommand(result OpResult, command wire.CosCommand) OpResult {
	if len(result.Frames) == 0 {
		return result
	}
	code := cosPickupUnavailable
	if len(result.Broadcast) > 0 {
		code = cosPickupSucceeded
	}
	frames := make([]wire.Frame, 0, len(result.Frames)+1)
	for _, frame := range result.Frames {
		if frame.Opcode == wire.OpItemMoveResponse && len(frame.Payload) == 2 && frame.Payload[0] == 2 {
			switch frame.Payload[1] {
			case wire.ErrCodeStorageFull:
				code = cosPickupBagFull
			case cosPickupBagFull, cosPickupOwnerBagFull, cosPickupRetryBackoff, cosPickupPetPause:
				code = frame.Payload[1]
			}
		}
		if frame.Opcode == wire.OpItemMoveResponse && len(frame.Payload) > 0 && frame.Payload[0] == 1 {
			code = cosPickupSucceeded
		}
		// A command refusal must not release an unrelated manual inventory
		// request in the browser. Only committed receipts use the B06D lane.
		if frame.Opcode != wire.OpItemMoveResponse || len(frame.Payload) == 0 || frame.Payload[0] != 2 {
			frames = append(frames, frame)
		}
	}
	result.Frames = append(frames, cosPickupAcknowledgement(command, code))
	return result
}

/*
================
handleCosPickupCommand

The division operation lock is held by HandleCosCommand. No client-supplied
GID can bypass the same ownership and inventory checks as manual pet pickup.
================
*/
func (rt *Runtime) handleCosPickupCommand(division string, c *enterworld.Character, command wire.CosCommand) OpResult {
	refused := OpResult{Frames: []wire.Frame{cosPickupAcknowledgement(command, cosPickupUnavailable)}}
	snapshot, ref := rt.commandCOSSnapshot(division, c, command.CosGid)
	if snapshot == nil || snapshot.CompanionByGID(command.CosGid).Mounted || command.TargetGid == 0 || ref.TidWord>>11 != 4 {
		return refused
	}
	rt.petMu.Lock()
	session := rt.petSessions[petOwnerKey{division: division, name: strings.ToLower(c.Name), gid: command.CosGid}]
	rt.petMu.Unlock()
	if session == nil || session.character != c || session.pickup != nil {
		return refused
	}
	request := wire.ItemMoveRequest{MovementType: wire.MoveTypeCosPickup, CosGID: command.CosGid, GroundGID: command.TargetGid}
	result := rt.applyCosGroundAt(division, c, request, cosGroundAttempt{now: rt.Now(), allowApproach: true, command: true, doors: rt.handlerDoors()})
	return finishCosPickupCommand(result, command)
}

/*
================
expireCosPickup

The pet left PICKITEM (battle, displacement, relocation to its owner) with
a pickup still pending. The reference server's PICKITEM exit answers the owner
then: a pending target sends its failure before the state clears.
Expiring the deadline lets the pet's next tick retire it through
finishPendingCosPickup, which answers the 0xB06D (and the command, when one
asked). Clearing the slot instead left the request unanswered, and the
browser drops the session when a pending 0xB06D outlives its 10 s wait.
================
*/
func expireCosPickup(state *petSession) {
	if state.pickup != nil {
		state.pickupDeadline = 0
	}
}

/*
================
finishPendingCosPickup

Retire the pending protocol before publishing, including death, despawn,
timeout and target-loss paths. Manual inventory requests retain their receipt.
================
*/
func finishPendingCosPickup(state *petSession, result OpResult) OpResult {
	if state.pickup == nil {
		return result
	}
	request := *state.pickup
	state.pickup = nil
	// Leaving PICKITEM is a state change.
	resetPetStuck(state)
	if state.pickupCommand {
		result = finishCosPickupCommand(result, wire.CosCommand{CosGid: request.CosGID, TargetGid: request.GroundGID})
	}
	state.pickupCommand = false
	return result
}
