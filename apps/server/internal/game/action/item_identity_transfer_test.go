/*
===========================================================================

item_identity_transfer_test.go - a persistent item identity follows its
item through every transfer and conversion (F10)

Port-only, custom (SRO_SERVER_MISSIONS). An item's RecordID is the
alchemy-success kind's deduplication key, so it must stay with the physical
item wherever the native game moves it: the account and guild
warehouses, an exchange, a stall sale, a pet's bag, the ground, and the
conversions that rewrite an item in place (race switch, gender tool,
model switcher, weapon switch). The market's store doors and a reopen
are covered in store/item_identity_transfer_test.go; the ground plane's
own snapshot in storage_identity_test.go.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// movedIdentity is the identity the tests give the moved item.
const movedIdentity = domain.ItemRecordBase + 7

/*
================
stampSlot
================
*/
func stampSlot(t *testing.T, c *enterworld.Character, slot int64) {
	t.Helper()
	for i := range c.MissionInventory {
		if c.MissionInventory[i].Slot == slot {
			c.MissionInventory[i].RecordID = movedIdentity
			return
		}
	}
	t.Fatalf("%s has nothing in slot %d", c.Name, slot)
}

/*
================
identityByCodename
================
*/
func identityByCodename(rows []enterworld.InventoryRow, codename string) uint64 {
	for _, row := range rows {
		if row.Codename == codename {
			return row.RecordID
		}
	}
	return 0
}

/*
================
TestIdentityThroughTheWarehouse
================
*/
func TestIdentityThroughTheWarehouse(t *testing.T) {
	rt, c, authority := storageFixture(t)
	row := potionRow(t, c)
	stampSlot(t, c, row.Slot)
	slot := uint8(row.Slot)
	trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageDeposit, SourceSlot: slot, DestSlot: 3, NpcGID: 17})
	if len(authority.room.Rows) != 1 || authority.room.Rows[0].RecordID != movedIdentity {
		t.Fatalf("warehouse row %+v", authority.room.Rows)
	}
	trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeStorageWithdraw, SourceSlot: 3, DestSlot: slot, NpcGID: 17})
	if got := identityByCodename(c.MissionInventory, row.Codename); got != movedIdentity {
		t.Fatalf("withdrawn identity = %d", got)
	}
}

/*
================
TestIdentityThroughTheGuildWarehouse
================
*/
func TestIdentityThroughTheGuildWarehouse(t *testing.T) {
	rt, a, _, refs := boundPetGuildFixture(t)
	refs.staticItemSource["GUILD_CASE"] = &enterworld.ItemRef{
		Codename: "GUILD_CASE", RefObjID: 13012, TypeIDs: [4]int64{3, 3, 1, 1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canBorrow": 0x40, "canTrade": 1, "keepingFee": 1}),
	}
	a.MissionInventory = append(a.MissionInventory, enterworld.InventoryRow{
		Slot: 24, RefObjID: 13012, Codename: "GUILD_CASE", TypeFlags: wire.PackTypeFlags(3, 3, 1, 1), StackCount: 1, RecordID: movedIdentity})
	openBoundPetGuildWarehouse(t, rt, a)
	deposit := rt.applyGuildStorageMove(testDivision, a, wire.ItemMoveRequest{
		MovementType: wire.MoveTypeGuildStorageDeposit, SourceSlot: 24, DestSlot: 0, NpcGID: guildManagerGid})
	if len(deposit.Frames) == 0 || deposit.Frames[0].Payload[0] != 1 {
		t.Fatalf("guild deposit = %+v", deposit.Frames)
	}
	withdraw := rt.applyGuildStorageMove(testDivision, a, wire.ItemMoveRequest{
		MovementType: wire.MoveTypeGuildStorageWithdraw, SourceSlot: 0, DestSlot: 24, NpcGID: guildManagerGid})
	if len(withdraw.Frames) == 0 || withdraw.Frames[0].Payload[0] != 1 {
		t.Fatalf("guild withdraw = %+v", withdraw.Frames)
	}
	if got := identityByCodename(a.MissionInventory, "GUILD_CASE"); got != movedIdentity {
		t.Fatalf("identity after the guild warehouse = %d", got)
	}
}

/*
================
TestIdentityThroughAnExchange
================
*/
func TestIdentityThroughAnExchange(t *testing.T) {
	rt, a, b, _ := exchangeFixture(t)
	stampSlot(t, a, 20)
	sword := stallSlotItem(t, a, 20)
	rt.HandleExchangeRequest(testDivision, a, wire.NewWriter(4).U32(enterworld.ObjectIDForCharacter(b)).Payload())
	rt.ExchangeConsent().ApplyConsent(nil, testDivision, b, 1, 1)
	rt.HandleItemMove(testDivision, a, []byte{wire.MoveTypeExchangePut, 20})
	rt.HandleExchangeConfirm(testDivision, a, nil)
	rt.HandleExchangeConfirm(testDivision, b, nil)
	rt.HandleExchangeApprove(testDivision, a, nil)
	rt.HandleExchangeApprove(testDivision, b, nil)
	if len(b.MissionInventory) != 1 || b.MissionInventory[0].RefObjID != sword || b.MissionInventory[0].RecordID != movedIdentity {
		t.Fatalf("partner's bag after the exchange: %+v", b.MissionInventory)
	}
}

/*
================
TestIdentityThroughAStallSale
================
*/
func TestIdentityThroughAStallSale(t *testing.T) {
	rt, owner, buyer, _ := stallFixture(t)
	stampSlot(t, owner, 13)
	rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Shop").Payload())
	rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditAdd, 0, 13, 20, 0, 0x2c, 1, 0, 0, 0, 0, 0, 0, 0))
	rt.HandleStallEdit(testDivision, owner, stallEdit(wire.StallEditOpen, 1, 1))
	rt.HandleStallVisit(testDivision, buyer, wire.NewWriter(4).U32(enterworld.ObjectIDForCharacter(owner)).Payload())
	rt.HandleStallBuy(testDivision, buyer, []byte{0})
	if len(buyer.MissionInventory) != 1 || buyer.MissionInventory[0].RecordID != movedIdentity {
		t.Fatalf("buyer's bag after the stall sale: %+v", buyer.MissionInventory)
	}
}

/*
================
TestIdentityThroughAPetsBag
================
*/
func TestIdentityThroughAPetsBag(t *testing.T) {
	c := testCharacter()
	items := testItems()
	items["ITEM_CH_SWORD_01_A_RARE"].NativeFields = enterworld.NewNativeFields(map[string]float64{"canTrade": 1})
	rt, _ := newTestRuntime(c, testCosSource(items))
	gid, _ := enterworld.CosObjectIDForCharacter(c)
	c.ActiveCOS = &enterworld.CharacterCOS{GID: gid, RefObjID: 3914, Codename: "COS_T_DHORSE3", CurrentHP: 100, Summoned: true, Container: &domain.COSContainer{Capacity: 140}}
	stampSlot(t, c, 20)
	for _, q := range []wire.ItemMoveRequest{
		{MovementType: wire.MoveTypePlayerToCos, CosGID: gid, SourceSlot: 20, DestSlot: 139},
		{MovementType: wire.MoveTypeCosToPlayer, CosGID: gid, SourceSlot: 139, DestSlot: 13},
	} {
		payload, err := q.Encode()
		if err != nil {
			t.Fatal(err)
		}
		rt.HandleItemMove(testDivision, c, payload)
		if q.MovementType == wire.MoveTypePlayerToCos && (len(c.ActiveCOS.Container.Rows) != 1 || c.ActiveCOS.Container.Rows[0].RecordID != movedIdentity) {
			t.Fatalf("pet bag %+v", c.ActiveCOS.Container.Rows)
		}
	}
	if len(c.MissionInventory) != 1 || c.MissionInventory[0].RecordID != movedIdentity {
		t.Fatalf("bag after the pet round trip: %+v", c.MissionInventory)
	}
}

/*
================
TestIdentityThroughAGroundPickup
================
*/
func TestIdentityThroughAGroundPickup(t *testing.T) {
	rt, gm, _, _ := boundPickupRuntime(t)
	sword := forgeTestItems().staticItemSource[forgeSwordCodename]
	spawn := simulation.SeedWorldState(gm).Spawn
	for _, row := range rt.Ground.Snapshot().Divisions[testDivision] {
		rt.Ground.Remove(testDivision, row.Gid)
	}
	drop := rt.Ground.Add(testDivision, grounditem.Item{
		RecordID: movedIdentity, RefObjID: sword.RefObjID, Codename: sword.Codename, TypeFlags: sword.TypeFlags(),
		Plus: 5, ForgeBound: true, DroppedBy: gm.Name,
		Position: grounditem.Point{RegionID: spawn.RegionID, X: float32(spawn.X), Z: float32(spawn.Z)},
		Y:        float32(spawn.Y),
	})
	rt.HandleTargetInteract(testDivision, gm, wire.TargetInteract{Gid: drop.Gid}.Encode())
	if got := identityByCodename(gm.MissionInventory, forgeSwordCodename); got != movedIdentity {
		t.Fatalf("picked-up identity = %d in %+v", got, gm.MissionInventory)
	}
}

/*
================
TestIdentityThroughConversions

Each conversion rewrites the item in place; its identity stays.
================
*/
func TestIdentityThroughConversions(t *testing.T) {
	t.Run("race switch", func(t *testing.T) {
		rt, c, scroll := raceSwitchFixture(t, commerce.SwitchArmor)
		rowAtSlot(t, c, raceArmorSlot).RecordID = movedIdentity
		rt.HandleItemUse(testDivision, c, raceSwitchUse(scroll, raceArmorSlot))
		if row := rowAtSlot(t, c, raceArmorSlot); row.Codename != "ITEM_EU_W_LIGHT_08_BA_A" || row.RecordID != movedIdentity {
			t.Fatalf("switched row %+v", row)
		}
	})
	t.Run("gender tool", func(t *testing.T) {
		rt, c, tool := genderFixture(t, 1)
		stampSlot(t, c, 21)
		rt.HandleItemUse(testDivision, c, wire.NewWriter(4).U8(25).U16(tool.TypeFlags()).U8(21).Payload())
		if row := slotRow(c, 21); row.Codename != "ITEM_CH_W_HEAVY_01_HA_A" || row.RecordID != movedIdentity {
			t.Fatalf("swapped row %+v", row)
		}
	})
	t.Run("model switcher", func(t *testing.T) {
		t.Setenv(commerce.EnvMallCategories, "on")
		rt, c, scroll := switcherFixture(t, "ITEM_ORIGIN_CH_HW_SWORD_SCROLL")
		stampSlot(t, c, switcherTargetSlot)
		rt.HandleItemUse(testDivision, c, switcherUse(scroll, switcherTargetSlot))
		if row := slotRow(c, switcherTargetSlot); row.Codename != "ITEM_CH_SWORD_09_A_HWSET" || row.RecordID != movedIdentity {
			t.Fatalf("switched row %+v", row)
		}
	})
	t.Run("weapon switch", func(t *testing.T) {
		rt, c, scroll := weaponSwitchFixture(t)
		stampSlot(t, c, switchWeaponSlot)
		rt.HandleItemUse(testDivision, c, weaponSwitchUse(scroll, switchWeaponSlot, 4))
		if row, _ := inventoryRowAt(c, switchWeaponSlot); row.Codename != "ITEM_CH_SPEAR_08_A_RARE" || row.RecordID != movedIdentity {
			t.Fatalf("switched row %+v", row)
		}
	})
}
