/*
===========================================================================

prize_transfer_test.go - exercise private withdrawal through the room transaction

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestPrizeTransfer
================
*/
func TestPrizeTransfer(t *testing.T) {
	rt, c, store := storageFixture(t)
	c.ID = 42
	row := domain.InventoryRow{Slot: 3, RefObjID: 500, Codename: "ITEM_EVENT_CH_SWORD_10_C_RARE",
		TypeFlags: wire.PackTypeFlags(3, 1, 6, 2), StackCount: 1, Plus: 9, VarianceBits: "123",
		CharacterBound: true, RewardSale: true, WarehouseOwner: domain.WarehouseOwnerKey(testDivision, 41)}
	room := &store.room
	room.Rows = []domain.InventoryRow{row}
	viewer := domain.WarehouseOwnerKey(testDivision, c.ID)
	t.Setenv(EnvMagicPopTransfer, "off")
	if transferablePrize(row, viewer) {
		t.Fatal("enabled in vanilla")
	}
	t.Setenv(EnvMagicPopTransfer, "on")
	if !transferablePrize(row, viewer) || transferablePrize(row, row.WarehouseOwner) || transferablePrize(row, "other/42") {
		t.Fatal("foreign owner check")
	}
	payload, err := rt.storageForViewer(*room, viewer)
	// Capacity, count and slot precede the item body. All four lock bits
	// must be visible to the receiving tab before it can confirm.
	if err != nil || len(payload) < 7 || payload[2] != 3 || payload[6]&0xf0 != 0xf0 {
		t.Fatalf("claimable storage listing %x: %v", payload, err)
	}
	claim := prizeClaimID(payload[3:])
	req := wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageWithdraw, SourceSlot: 3, DestSlot: 15, NpcGID: 17}
	reject := func(q wire.ItemMoveRequest) {
		t.Helper()
		if rt.storageMutation(testDivision, q.MovementType, q, false)(c, room) == nil || len(room.Rows) != 1 || !room.Rows[0].RewardSale {
			t.Fatal("unconfirmed, occupied or stale withdrawal consumed the prize")
		}
	}
	reject(req)
	req.PrizeClaim = claim
	req.DestSlot = 14
	reject(req)
	req.DestSlot = 15
	room.Rows[0].Plus++
	reject(req)
	room.Rows[0] = row
	if rt.storageMutation(testDivision, req.MovementType, req, true)(c, room) == nil {
		t.Fatal("guild claim")
	}
	if out := trade(t, rt, c, req); len(out.Frames) == 0 || out.Frames[0].Payload[0] != 1 || len(room.Rows) != 0 {
		t.Fatalf("claim failed: %+v", out)
	}
	if rt.storageMutation(testDivision, req.MovementType, req, false)(c, room) == nil {
		t.Fatal("replayed claim")
	}
	if !room.ClaimedPrize {
		t.Fatal("missing sibling claim receipt")
	}
	for _, received := range c.MissionInventory {
		if received.Slot != 15 {
			continue
		}
		if !received.CharacterBound || received.AccountSupply || received.RewardSale || received.WarehouseOwner != "" ||
			commerce.RewardSaleAllowed(received) || received.Plus != 9 || received.VarianceBits != "123" {
			t.Fatalf("incorrect item after transfer: %+v", received)
		}
		return
	}
	t.Fatal("missing prize")
}

/*
================
TestPrizeExclusions
================
*/
func TestPrizeExclusions(t *testing.T) {
	t.Setenv(EnvMagicPopTransfer, "on")
	row := domain.InventoryRow{Codename: "ITEM_EVENT_CH_SWORD_10_C_RARE", TypeFlags: wire.PackTypeFlags(3, 1, 6, 2),
		StackCount: 1, CharacterBound: true, RewardSale: true, WarehouseOwner: "d/1"}
	for _, change := range []func(*domain.InventoryRow){
		func(r *domain.InventoryRow) { r.RewardSale = false },
		func(r *domain.InventoryRow) { r.WarehouseOwner = "" },
		func(r *domain.InventoryRow) { r.WarehouseOwner = "d/0" },
		func(r *domain.InventoryRow) { r.AccountSupply = true },
		func(r *domain.InventoryRow) { r.ForgeBound = true },
		func(r *domain.InventoryRow) { r.RentExpiresUnix = 1 },
		func(r *domain.InventoryRow) { r.StackCount = 2 },
		func(r *domain.InventoryRow) { r.Codename = "ITEM_MALL_GACHA_CARD_WIN" },
		func(r *domain.InventoryRow) { r.Codename = "ITEM_ETC_ARCHEMY_RONDO_02" },
	} {
		bad := row
		change(&bad)
		if transferablePrize(bad, "d/2") {
			t.Fatalf("accepted %+v", bad)
		}
	}
}
