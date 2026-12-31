/*
===========================================================================

storage_pet_repair_test.go - withdrawal preserves unrelated rows and never mutates a failed transfer

===========================================================================
*/
package action

import (
	"math"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"testing"
)

/*
================
TestPickupCargoWithdrawal
================
*/
func TestPickupCargoWithdrawal(t *testing.T) {
	c := testCharacter()
	refs := testCosSource(tradeRepairItems())
	refs.characters["PET"] = &enterworld.CharacterRef{Codename: "PET", RefObjID: 9, TidWord: 0x21c6}
	rt, _ := newTestRuntime(c, refs)
	old := &domain.COSContainer{Capacity: 5, Rows: []domain.InventoryRow{
		{Slot: 0, RefObjID: 5005, Codename: "ITEM_ETC_TRADE_WC_04", TypeFlags: wire.PackTypeFlags(3, 3, 8, 1), StackCount: 12},
		{Slot: 3, RefObjID: 5006, Codename: "ITEM_ETC_E050314_CANDY_01", TypeFlags: wire.PackTypeFlags(3, 3, 8, 0), StackCount: 3},
	}}
	room := domain.NewAccountStorage()
	room.Rows = []domain.InventoryRow{{Slot: 1, RefObjID: 3905, TypeFlags: wire.PackTypeFlags(3, 2, 1, 2), Codename: "ITEM_COS_P_PET_SCROLL", StackCount: 1, Summon: &domain.CharacterCOS{Codename: "PET", RefObjID: 9, Container: old}}}
	q := wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageWithdraw, SourceSlot: 1, DestSlot: 26}
	move := rt.storageMutation(testDivision, q.MovementType, q, false)
	setGold(c, math.MaxInt64)
	authority := &memoryStorage{room: room}
	if _, err := authority.TransactStorage(c, move); err == nil || len(old.Rows) != 2 {
		t.Fatal("overflow should keep the old bag")
	}
	setGold(c, 5000)
	if _, err := authority.TransactStorage(c, move); err != nil {
		t.Fatal(err)
	}
	if goldOf(c) != 6200 || len(old.Rows) != 2 {
		t.Fatal("bad refund or changed source", goldOf(c))
	}
	if _, err := authority.TransactStorage(c, move); err == nil {
		t.Fatal("duplicate withdrawal")
	}
	if err := rt.repairWithdrawnPet(c, 26); err != nil || goldOf(c) != 6200 {
		t.Fatal(err)
	}
	for _, row := range c.MissionInventory {
		if row.Slot != 26 {
			continue
		}
		rows := row.Summon.Container.Rows
		if len(rows) != 1 || rows[0].Slot != 3 {
			t.Fatal(rows)
		}
		return
	}
	t.Fatal("missing pet")
}
