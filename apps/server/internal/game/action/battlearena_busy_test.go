/*
===========================================================================

battlearena_busy_test.go - the busy dispatcher of a flag action's actor

While a fighter runs a flag take the reference server answers their
item move, NPC request, COS attack and pickup and compound start with
the busy errors, serves the compound cancel and the client config, and
drops everything else. Once the take finishes everything passes.

===========================================================================
*/
package action

import (
	"bytes"
	"encoding/binary"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
)

// busyCosGid and busyItemGid name the COS and the item of the COS commands.
const (
	busyCosGid  uint32 = 0x01020304
	busyItemGid uint32 = 0x0A0B0C0D
)

/*
================
busyCosCommand

A [u32 cos][u8 tag][u32 target] COS command body.
================
*/
func busyCosCommand(tag uint8) []byte {
	body := binary.LittleEndian.AppendUint32(nil, busyCosGid)
	body = append(body, tag)
	return binary.LittleEndian.AppendUint32(body, busyItemGid)
}

/*
================
TestArenaFlagBusyDispatcher
================
*/
func TestArenaFlagBusyDispatcher(t *testing.T) {
	rt, clock, _, match, red, white := arenaFlagActionMatch(t)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))

	attack := binary.LittleEndian.AppendUint32([]byte{2, wire.CosCommandAttackTag, flagBusyCosAttackError}, busyCosGid)
	pickup := binary.LittleEndian.AppendUint32(binary.LittleEndian.AppendUint32(
		[]byte{2, wire.CosCommandPickupTag, flagBusyCosPickupError}, busyCosGid), busyItemGid)
	cases := []struct {
		name    string
		opcode  uint16
		payload []byte
		answer  wire.Frame
		passes  bool
	}{
		{name: "item move", opcode: wire.OpItemMoveRequest, payload: []byte{0, 13, 14, 1, 0},
			answer: wire.Frame{Opcode: wire.OpItemMoveResponse, Payload: []byte{2, 0x1D}}},
		{name: "NPC request", opcode: wire.OpNpcActionRequest, payload: make([]byte, 8),
			answer: wire.Frame{Opcode: wire.OpNpcInteractionAck, Payload: []byte{2, 0x0B}}},
		{name: "COS attack", opcode: wire.OpCosCommandRequest, payload: busyCosCommand(wire.CosCommandAttackTag),
			answer: wire.Frame{Opcode: wire.OpCosCommandResult, Payload: attack}},
		{name: "COS pickup", opcode: wire.OpCosCommandRequest, payload: busyCosCommand(wire.CosCommandPickupTag),
			answer: wire.Frame{Opcode: wire.OpCosCommandResult, Payload: pickup}},
		{name: "COS follow", opcode: wire.OpCosCommandRequest, payload: binary.LittleEndian.AppendUint32(nil, busyCosGid)},
		{name: "compound start", opcode: alchemy.OpCompound, payload: []byte{2, 1, 1, 0, 0, 0, 1, 13},
			answer: wire.Frame{Opcode: alchemy.OpCompoundResult, Payload: []byte{2, 0x14}}},
		{name: "compound cancel", opcode: alchemy.OpCompound, payload: []byte{1}, passes: true},
		{name: "client config", opcode: enterworld.OpcodeQuickSlotBinding, payload: []byte{0, 7}, passes: true},
		{name: "action command", opcode: wire.OpTargetInteract, payload: []byte{1}, passes: true},
		{name: "select", opcode: wire.OpObjectSelectRequest, payload: make([]byte, 4), passes: true},
		{name: "move", opcode: simulation.OpClientMovementRequest, payload: make([]byte, 9)},
		{name: "logout", opcode: opDepartureRequest, payload: []byte{1}},
	}
	for _, tc := range cases {
		frames, consumed := rt.battleArenaBusyRequest(testDivision, red, tc.opcode, tc.payload)
		if consumed == tc.passes {
			t.Fatalf("%s: consumed %v, want %v", tc.name, consumed, !tc.passes)
		}
		if tc.answer.Opcode == 0 {
			if len(frames) != 0 {
				t.Fatalf("%s: answered %+v, want no answer", tc.name, frames)
			}
			continue
		}
		if len(frames) != 1 || frames[0].Opcode != tc.answer.Opcode || !bytes.Equal(frames[0].Payload, tc.answer.Payload) {
			t.Fatalf("%s: answered %+v, want %+v", tc.name, frames, tc.answer)
		}
	}

	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	arenaRuleFiring(rt, clock, match)
	if frames, consumed := rt.battleArenaBusyRequest(testDivision, red, wire.OpItemMoveRequest, []byte{0, 13, 14, 1, 0}); consumed || len(frames) != 0 {
		t.Fatalf("a free carrier's item move was held: %+v", frames)
	}
}
