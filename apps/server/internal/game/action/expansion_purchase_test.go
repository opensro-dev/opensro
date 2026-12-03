/*
===========================================================================

expansion_purchase_test.go - the mall's storage-addition purchase gate

The mall refuses a storage addition the buyer could not use (#5291):
the same rules the use applies, asked before any silk moves. A held
addition that can no longer be used sells to a merchant for 0 gold,
whatever its row's sale column says; one that can still be used keeps
the row's rule.

===========================================================================
*/

package action

import (
	"encoding/json"
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// The addition's slot in the merchant fixture's bag, and the price its
// row would pay were the sale not held to 0.
const (
	additionSaleSlot  = 13
	additionRowPrice  = 5000
	additionRefObjID  = 24405
	additionBagSlots  = 32
	additionMerchant  = 17
	additionShopGroup = 100
)

/*
================
bareAdditionBuyer

expansionCharacter's buyer with its held additions taken away, so a
case adds exactly what it needs.
================
*/
func bareAdditionBuyer(t *testing.T, codename string, refObjID uint32, params map[string]float64) (*enterworld.Character, *Runtime, *enterworld.ItemRef) {
	t.Helper()
	c, rt, item := expansionCharacter(t, codename, refObjID, params)
	c.MissionInventory = nil
	return c, rt, item
}

/*
================
TestInventoryAdditionPurchaseGate

A fresh bag may buy the addition; a bag at the ceiling, a spent
mark, or one addition already held may not.
================
*/
func TestInventoryAdditionPurchaseGate(t *testing.T) {
	c, rt, item := bareAdditionBuyer(t, "ITEM_MALL_INVENTORY_ADDITION", 24405, map[string]float64{"itemParam1_29c": 32})
	if rt.storageAdditionUnusable(c, item, 1) {
		t.Fatal("a fresh bag was refused the addition")
	}
	c.InventorySize = domain.MaxInventorySize
	if !rt.storageAdditionUnusable(c, item, 1) {
		t.Fatal("a bag at the ceiling (the report's 109) was sold the addition")
	}
	c, rt, item = bareAdditionBuyer(t, "ITEM_MALL_INVENTORY_ADDITION", 24405, map[string]float64{"itemParam1_29c": 32})
	c.InventoryAdditionUsed = true
	if !rt.storageAdditionUnusable(c, item, 1) {
		t.Fatal("a spent one-time mark was sold the addition")
	}
	c, rt, item = expansionCharacter(t, "ITEM_MALL_INVENTORY_ADDITION", 24405, map[string]float64{"itemParam1_29c": 32})
	if !rt.storageAdditionUnusable(c, item, 1) {
		t.Fatal("a buyer already holding an unused addition was sold a second")
	}
}

/*
================
TestWarehouseAdditionPurchaseGate

The account's uses plus the additions held must stay under the
limit, and an unreadable room refuses rather than sells blind.
================
*/
func TestWarehouseAdditionPurchaseGate(t *testing.T) {
	params := map[string]float64{"itemParam1_29c": 30, "itemParam2_2a0": 1}
	c, rt, item := bareAdditionBuyer(t, "ITEM_MALL_WAREHOUSE_ADDITION", 24406, params)
	if !rt.storageAdditionUnusable(c, item, 1) {
		t.Fatal("no storage authority, yet the addition was sold")
	}
	authority := &memoryStorage{room: domain.NewAccountStorage()}
	rt.ConfigureStorage(authority)
	if rt.storageAdditionUnusable(c, item, 1) {
		t.Fatal("a fresh room was refused the addition")
	}
	authority.room.ExpansionUses = warehouseExpansionMaxUses
	if !rt.storageAdditionUnusable(c, item, 1) {
		t.Fatal("a room at its use limit was sold the addition")
	}
	authority.room.ExpansionUses = warehouseExpansionMaxUses - 1
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: 25, RefObjID: item.RefObjID,
		Codename: item.Codename, TypeFlags: item.TypeFlags(), StackCount: 1})
	if !rt.storageAdditionUnusable(c, item, 1) {
		t.Fatal("the last use, already held, was sold again")
	}
}

/*
================
TestAdditionPurchaseGateCountsHeldCopies

Copies are what a use spends, so copies are what the gate counts: one
row stacked with two warehouse additions already speaks for both uses
the account will ever have (review of #5304).
================
*/
func TestAdditionPurchaseGateCountsHeldCopies(t *testing.T) {
	params := map[string]float64{"itemParam1_29c": 30, "itemParam2_2a0": 1}
	c, rt, item := bareAdditionBuyer(t, "ITEM_MALL_WAREHOUSE_ADDITION", 24406, params)
	authority := &memoryStorage{room: domain.NewAccountStorage()}
	rt.ConfigureStorage(authority)
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: 25, RefObjID: item.RefObjID,
		Codename: item.Codename, TypeFlags: item.TypeFlags(), StackCount: 2})
	if !rt.storageAdditionUnusable(c, item, 1) {
		t.Fatal("two held copies of the warehouse addition left a use to sell")
	}
}

/*
================
TestAdditionPurchaseGateCountsThePurchase

One purchase can carry several copies (the catalogue's quantity), and
every copy sold must have a use waiting: the second bag addition of a
pair can never be used, and neither can the third warehouse addition
while the account has two uses in all (review of #5304).
================
*/
func TestAdditionPurchaseGateCountsThePurchase(t *testing.T) {
	c, rt, item := bareAdditionBuyer(t, "ITEM_MALL_INVENTORY_ADDITION", 24405, map[string]float64{"itemParam1_29c": 32})
	if !rt.storageAdditionUnusable(c, item, 2) {
		t.Fatal("a pair of one-time bag additions was sold to a fresh bag")
	}
	params := map[string]float64{"itemParam1_29c": 30, "itemParam2_2a0": 1}
	c, rt, item = bareAdditionBuyer(t, "ITEM_MALL_WAREHOUSE_ADDITION", 24406, params)
	rt.ConfigureStorage(&memoryStorage{room: domain.NewAccountStorage()})
	if rt.storageAdditionUnusable(c, item, 2) {
		t.Fatal("two warehouse additions were refused a fresh room")
	}
	if !rt.storageAdditionUnusable(c, item, 3) {
		t.Fatal("a third warehouse addition was sold past the account's two uses")
	}
}

/*
================
TestPurchaseGateIgnoresOtherItems

Anything but a storage addition passes the gate untouched.
================
*/
func TestPurchaseGateIgnoresOtherItems(t *testing.T) {
	c, rt, _ := bareAdditionBuyer(t, "ITEM_MALL_INVENTORY_ADDITION", 24405, map[string]float64{"itemParam1_29c": 32})
	c.InventorySize = domain.MaxInventorySize
	for _, ref := range testItems() {
		if rt.storageAdditionUnusable(c, ref, 1) {
			t.Fatalf("%s was refused as a storage addition", ref.Codename)
		}
	}
}

/*
================
additionShopFixture

A character holding one bag addition in front of an open merchant,
settled through the real authority store. The row forbids its sale
(canSell 0) and names a price, so a 0-gold sale can only come from
the #5291 rule. bagSize sets the character's bag.
================
*/
func additionShopFixture(t *testing.T, bagSize uint8) (*Runtime, *enterworld.Character) {
	t.Helper()
	addition := &enterworld.ItemRef{RefObjID: additionRefObjID, Codename: "ITEM_MALL_INVENTORY_ADDITION", Country: 3,
		TypeIDs: [4]int64{3, 3, 13, 17}, ReqQuadTypes: [4]int64{-1, -1, -1, -1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1, "maxStack": 1,
			"itemParam1_29c": additionBagSlots, "canSell": 0, "sellPrice": additionRowPrice})}
	seed := testCharacter()
	seed.InventorySize = bagSize
	seed.MissionInventory = append(seed.MissionInventory, enterworld.InventoryRow{Slot: additionSaleSlot,
		RefObjID: addition.RefObjID, Codename: addition.Codename, TypeFlags: addition.TypeFlags(),
		StackCount: 1, VarianceBits: "0"})
	authority, err := store.Open(t.TempDir(), store.Options{DefaultSkills: doorSkillSeeder})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	if err := authority.CreateCharacter(testDivision, "test-account", seed); err != nil {
		t.Fatal(err)
	}
	c := authority.Characters().CharactersForDivision(testDivision)[0]
	items := testItems()
	items[addition.Codename] = addition
	deps := &enterworld.Deps{Characters: enterworld.StaticCharacterSource{testDivision: {c}}, Items: items}
	deps.UpdateTrade = authority.UpdateTrade
	deps.ReadCharacter = func(_ string, read func()) { authority.ReadState(read) }
	rt := NewRuntime(deps, nil)
	rt.Now = (&fakeClock{now: time.UnixMilli(1_000_000)}).Now
	rt.NpcSpawn.Enabled = true
	rt.NpcRoster = []simulation.NpcDef{{ObjectID: additionMerchant, RefObjID: 100, Codename: "NPC_CH_SMITH",
		TalkFlags: simulation.NpcTalkFlagShop, AuthoredSpawn: true, Spawn: simulation.SeedWorldState(c).Spawn,
		NpcTalkStoreGroups: []simulation.NpcTalkStoreGroup{{StoreGroupID: additionShopGroup,
			Tabs: []simulation.NpcTalkStoreTab{{TabID: 1}}}}}}
	rt.Selected.Set(testDivision, c.Name, additionMerchant)
	rt.Selected.OpenFunction(testDivision, c.Name, additionMerchant)
	rt.Commerce = &commerce.Catalog{Tabs: map[int32][]commerce.Offer{}}
	return rt, c
}

/*
================
additionQuote

The merchant's sale quote for the addition's slot, and whether one is
offered at all.
================
*/
func additionQuote(t *testing.T, rt *Runtime, c *enterworld.Character) (string, bool) {
	t.Helper()
	var quote shopProjection
	if err := json.Unmarshal(rt.shopCatalog(testDivision, c, additionMerchant).Payload, &quote); err != nil {
		t.Fatal(err)
	}
	for _, row := range quote.SaleQuotes {
		if row.Slot == additionSaleSlot {
			return row.Price, true
		}
	}
	return "", false
}

/*
================
TestSpentAdditionSellsForNothing

The report's case: a bag at the 109 ceiling holds an addition it can
never use. The merchant quotes it at 0, the sale clears the row, and
no gold moves.
================
*/
func TestSpentAdditionSellsForNothing(t *testing.T) {
	rt, c := additionShopFixture(t, domain.MaxInventorySize)
	if price, offered := additionQuote(t, rt, c); !offered || price != "0" {
		t.Fatalf("quote = %q offered %v, want 0", price, offered)
	}
	goldBefore := goldOf(c)
	result := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeShopSell, NpcGID: additionMerchant,
		SourceSlot: additionSaleSlot, Quantity: 1})
	if len(result.Frames) == 0 || result.Frames[0].Payload[0] != 1 {
		t.Fatalf("the sale did not succeed: %+v", result.Frames)
	}
	if bagCount(c, "ITEM_MALL_INVENTORY_ADDITION") != 0 {
		t.Fatalf("the sold addition stayed in the bag: %+v", c.MissionInventory)
	}
	if goldOf(c) != goldBefore {
		t.Fatalf("gold moved %d -> %d", goldBefore, goldOf(c))
	}
}

/*
================
TestUsableAdditionKeepsItsRowSaleRule

An addition its holder can still use is not touched: its row forbids
the sale, so no quote is offered and the merchant refuses it.
================
*/
func TestUsableAdditionKeepsItsRowSaleRule(t *testing.T) {
	rt, c := additionShopFixture(t, domain.InventoryPagesBase-additionBagSlots)
	if price, offered := additionQuote(t, rt, c); offered {
		t.Fatalf("a usable addition was quoted at %q", price)
	}
	result := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeShopSell, NpcGID: additionMerchant,
		SourceSlot: additionSaleSlot, Quantity: 1})
	if len(result.Frames) != 0 && result.Frames[0].Payload[0] == 1 {
		t.Fatalf("a usable addition was sold: %+v", result.Frames)
	}
	if bagCount(c, "ITEM_MALL_INVENTORY_ADDITION") != 1 {
		t.Fatalf("the refused addition left the bag: %+v", c.MissionInventory)
	}
}
