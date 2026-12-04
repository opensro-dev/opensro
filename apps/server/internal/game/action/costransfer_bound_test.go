/*
===========================================================================

costransfer_bound_test.go - the bag-to-COS untradable refusals

Pins the remaining allied-storage refusals in applyCosTransfer
(issue #5536): a row whose reference bars trading (RefObjCommon
CanTrade) never enters a COS bag, and a companion capsule never rides
inside another companion. Both answer the cannot-move-to-summon-item
code (0xB1) and change neither inventory. The exchange door's one
judgement reads both doors, so a row admitted here is exactly the row
the exchange would take by hand - the #4133 earned-Silk mark
included, the forge bind excluded (the reference knows none; the
loaded pet is refused at the exchange instead, #4491).

===========================================================================
*/
package action

import (
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// boundTransferCodename is an ordinary item row (TypeIDs 1/1/1/1):
// neither quest class nor COS-summoner class, so only the row's
// CanTrade reference field judges it.
const boundTransferCodename = "ITEM_ETC_TEST_BOUND_01"

/*
================
boundTransferFixture

A test character whose single bag row (slot 20) is the named item
under the given native fields, with a summoned COS ready to trade
container slots.
================
*/
func boundTransferFixture(t *testing.T, codename string, fields map[string]float64) (*enterworld.Character, *Runtime, uint32) {
	t.Helper()
	items := testItems()
	items[codename] = &enterworld.ItemRef{RefObjID: 4243, Codename: codename, TypeIDs: [4]int64{1, 1, 1, 1}, NativeFields: enterworld.NewNativeFields(fields)}
	c := testCharacter()
	c.MissionInventory[0].RefObjID = 4243
	c.MissionInventory[0].Codename = codename
	c.MissionInventory[0].TypeFlags = wire.PackTypeFlags(1, 1, 1, 1)
	rt, _ := newTestRuntime(c, testCosSource(items))
	gid, ok := enterworld.CosObjectIDForCharacter(c)
	if !ok {
		t.Fatal("no COS gid for the test character")
	}
	c.ActiveCOS = &enterworld.CharacterCOS{GID: gid, RefObjID: 3914, Codename: "COS_T_DHORSE3", CurrentHP: 100, Summoned: true, Container: &domain.COSContainer{Capacity: 4}}
	return c, rt, gid
}

/*
================
playerToCosMove

One bag-to-COS drag (slot 20 into container slot 0) through the real
move door.
================
*/
func playerToCosMove(t *testing.T, rt *Runtime, c *enterworld.Character, gid uint32) OpResult {
	t.Helper()
	payload, err := (wire.ItemMoveRequest{MovementType: wire.MoveTypePlayerToCos, CosGID: gid, SourceSlot: 20, DestSlot: 0}).Encode()
	if err != nil {
		t.Fatal(err)
	}
	return rt.HandleItemMove(testDivision, c, payload)
}

/*
================
TestPlayerToCosCannotTradeItemRefused

A row the reference bars from trading (canTrade 0: the Devil's
Spirit / Magic POP card class of the report) is refused at the pet
door with 0xB1 and neither inventory changes - it can no longer ride
the pet past the exchange.
================
*/
func TestPlayerToCosCannotTradeItemRefused(t *testing.T) {
	c, rt, gid := boundTransferFixture(t, boundTransferCodename, map[string]float64{"canTrade": 0})
	before := c.Snapshot()
	got := playerToCosMove(t, rt, c, gid)
	if len(got.Frames) != 1 || got.Frames[0].Opcode != wire.OpItemMoveResponse ||
		!reflect.DeepEqual(got.Frames[0].Payload, wire.EncodeItemMoveError(wire.ErrCodeCannotEnterCosBag)) {
		t.Fatalf("untradable item entered the COS bag or answered wrong: %+v", got)
	}
	if code := got.Frames[0].Payload[1]; code != 0xB1 {
		t.Fatalf("the refusal answered code %#x, want 0xB1", code)
	}
	if !reflect.DeepEqual(before, c.Snapshot()) {
		t.Fatal("the refusal mutated a container")
	}
}

/*
================
TestPlayerToCosTradeableItemStillTransfers

The same row with CanTrade set crosses into the COS bag: the gate
keys on the reference field, not the codename.
================
*/
func TestPlayerToCosTradeableItemStillTransfers(t *testing.T) {
	c, rt, gid := boundTransferFixture(t, boundTransferCodename, map[string]float64{"canTrade": 1})
	got := playerToCosMove(t, rt, c, gid)
	payload, err := (wire.ItemMoveRequest{MovementType: wire.MoveTypePlayerToCos, CosGID: gid, SourceSlot: 20, DestSlot: 0}).Encode()
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Frames) < 1 || !reflect.DeepEqual(got.Frames[0].Payload, append([]byte{1}, payload...)) {
		t.Fatalf("tradeable transfer failed: %+v", got)
	}
	if len(c.ActiveCOS.Container.Rows) != 1 || len(c.MissionInventory) != 0 {
		t.Fatalf("tradeable item landed wrong: cos=%d bag=%d", len(c.ActiveCOS.Container.Rows), len(c.MissionInventory))
	}
}

/*
================
TestPlayerToCosEarnedBoughtItemStillTransfers

A record-bound mall row (canTrade 0) paid for with earned Silk still
enters: the #4133 instance mark judges at this door exactly as at
the exchange, so the deviation reads the same by pet and by hand.
================
*/
func TestPlayerToCosEarnedBoughtItemStillTransfers(t *testing.T) {
	c, rt, gid := boundTransferFixture(t, boundTransferCodename, map[string]float64{"canTrade": 0})
	c.MissionInventory[0].EarnedBought = true
	got := playerToCosMove(t, rt, c, gid)
	payload, err := (wire.ItemMoveRequest{MovementType: wire.MoveTypePlayerToCos, CosGID: gid, SourceSlot: 20, DestSlot: 0}).Encode()
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Frames) < 1 || !reflect.DeepEqual(got.Frames[0].Payload, append([]byte{1}, payload...)) {
		t.Fatalf("earned-bought transfer failed: %+v", got)
	}
	if len(c.ActiveCOS.Container.Rows) != 1 || len(c.MissionInventory) != 0 {
		t.Fatalf("earned-bought item landed wrong: cos=%d bag=%d", len(c.ActiveCOS.Container.Rows), len(c.MissionInventory))
	}
}

/*
================
TestPlayerToCosSummonScrollRefused

A companion capsule is refused at the pet door even with CanTrade
set: the summoner class gates before the row's trade field is read,
and neither inventory changes.
================
*/
func TestPlayerToCosSummonScrollRefused(t *testing.T) {
	c, rt, gid := boundTransferFixture(t, boundTransferCodename, map[string]float64{"canTrade": 1})
	c.MissionInventory[0].Summon = &domain.CharacterCOS{RefObjID: 3913, Codename: "COS_P_TESTWOLF", Container: &domain.COSContainer{Capacity: 2}}
	before := c.Snapshot()
	got := playerToCosMove(t, rt, c, gid)
	if len(got.Frames) != 1 || got.Frames[0].Opcode != wire.OpItemMoveResponse ||
		!reflect.DeepEqual(got.Frames[0].Payload, wire.EncodeItemMoveError(wire.ErrCodeCannotEnterCosBag)) {
		t.Fatalf("capsule entered the COS bag or answered wrong: %+v", got)
	}
	if !reflect.DeepEqual(before, c.Snapshot()) {
		t.Fatal("the refusal mutated a container")
	}
}
