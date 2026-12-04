/*
===========================================================================

reference_once_wire_test.go - a drop's reference crosses to a viewer once

The real stack end to end (transport.Server on loopback WebSocket, the
hub wiring of wire_delivery_test.go): the same item dropped twice in
front of an observer sends the observer its reference row once, ahead
of the first spawn that names it; a viewer that starts watching later
gets the row with the next drop. Before the OnceKey, every drop re-sent
the row to every viewer: 94% of the control 14 rows eight bots farming
together received were rows they already held (captures of 2026-11-26).

===========================================================================
*/
package action

import (
	"encoding/json"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// onceWirePotion is the fixture's droppable HP potion (testItems): it is
// not in the published static set, so a drop of it is led by its row.
const onceWirePotion uint32 = 3630

/*
================
expectReferenceRow

The next frame is a reference delta of exactly one row, for refObjID.
================
*/
func (c *wireClient) expectReferenceRow(t *testing.T, refObjID uint32) {
	t.Helper()
	frame := c.readFrame(t)
	if frame.Opcode != opCommerceItemReferences {
		t.Fatalf("frame = 0x%04X payload % X, want the reference delta", frame.Opcode, frame.Payload)
	}
	var delta struct {
		Items []struct {
			ID uint32 `json:"refObjId"`
		} `json:"items"`
	}
	if err := json.Unmarshal(frame.Payload, &delta); err != nil {
		t.Fatal(err)
	}
	if len(delta.Items) != 1 || delta.Items[0].ID != refObjID {
		t.Fatalf("reference rows %+v, want one row for %d", delta.Items, refObjID)
	}
}

/*
================
expectOpcode
================
*/
func (c *wireClient) expectOpcode(t *testing.T, opcode uint16) {
	t.Helper()
	if frame := c.readFrame(t); frame.Opcode != opcode {
		t.Fatalf("frame = 0x%04X payload % X, want 0x%04X", frame.Opcode, frame.Payload, opcode)
	}
}

/*
================
TestRepeatedDropSendsItsReferenceOncePerViewer
================
*/
func TestRepeatedDropSendsItsReferenceOncePerViewer(t *testing.T) {
	t.Parallel()
	character := wireCharacter()
	for slot := int64(21); slot <= 23; slot++ {
		character.MissionInventory = append(character.MissionInventory, enterworld.InventoryRow{
			Slot: slot, RefObjID: onceWirePotion, Codename: "ITEM_ETC_HP_POTION_01",
			TypeFlags: wire.PackTypeFlags(3, 3, 1, 1), StackCount: 1,
		})
	}
	rt, _ := newTestRuntime(character, testItems())
	srv := wireStartServer(t, rt)

	dropper := wireConnect(t, srv, testDivision, character.Name)
	peer := wireConnect(t, srv, testDivision, "peer1")
	wireObserveCharacter(t, srv, peer, character)
	drop := func(slot uint8) {
		dropper.send(t, wire.OpItemMoveRequest, encodeMove(t, wire.ItemMoveRequest{
			MovementType: wire.MoveTypeGroundDrop,
			SourceSlot:   slot,
		}))
	}

	// First drop: the row leads the spawn, for the dropper and the peer.
	drop(21)
	dropper.expectReferenceRow(t, onceWirePotion)
	dropper.expectFrame(t, wire.OpItemMoveResponse, []byte{0x01, 0x07, 21})
	dropper.expectOpcode(t, wire.OpSingleObjectSpawn)
	peer.expectReferenceRow(t, onceWirePotion)
	peer.expectOpcode(t, wire.OpSingleObjectSpawn)

	// Second drop of the same item: both already hold the row.
	drop(22)
	dropper.expectFrame(t, wire.OpItemMoveResponse, []byte{0x01, 0x07, 22})
	dropper.expectOpcode(t, wire.OpSingleObjectSpawn)
	peer.expectOpcode(t, wire.OpSingleObjectSpawn)

	// A viewer on a new transport session holds nothing yet: it gets the
	// row with the next drop, ahead of the spawn; the others do not.
	late := wireConnect(t, srv, testDivision, "peer2")
	wireObserveCharacter(t, srv, late, character)
	drop(23)
	late.expectReferenceRow(t, onceWirePotion)
	late.expectOpcode(t, wire.OpSingleObjectSpawn)
	dropper.expectFrame(t, wire.OpItemMoveResponse, []byte{0x01, 0x07, 23})
	dropper.expectOpcode(t, wire.OpSingleObjectSpawn)
	peer.expectOpcode(t, wire.OpSingleObjectSpawn)

	if count := rt.Ground.Count(testDivision); count != 3 {
		t.Fatalf("ground registry holds %d drops, want 3", count)
	}
	expectSilenceAll(t, 300*time.Millisecond, dropper, peer, late)
}
