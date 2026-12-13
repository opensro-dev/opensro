/*
===========================================================================

traderepair_test.go - the port-only bag trade-goods repair (#3144)

===========================================================================
*/
package action

import (
	"math"
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
tradeRepairCharacter

A character with a stuck trade stack in the personal bag (slot 28,
the report's shape), an event-food row the repair must leave alone,
and 5000 gold. The horseshoe's reference price is 100.
================
*/
func tradeRepairCharacter() *enterworld.Character {
	c := testCharacter()
	c.MissionInventory = append(c.MissionInventory,
		enterworld.InventoryRow{Slot: 28, RefObjID: 5005, Codename: "ITEM_ETC_TRADE_WC_04",
			TypeFlags: wire.PackTypeFlags(3, 3, 8, 1), StackCount: 40},
		enterworld.InventoryRow{Slot: 29, RefObjID: 5006, Codename: "ITEM_ETC_E050314_CANDY_01",
			TypeFlags: wire.PackTypeFlags(3, 3, 8, 0), StackCount: 3},
	)
	return c
}

/*
================
tradeRepairItems
================
*/
func tradeRepairItems() staticItemSource {
	items := testItems()
	items["ITEM_ETC_TRADE_WC_04"] = &enterworld.ItemRef{
		RefObjID: 5005, Codename: "ITEM_ETC_TRADE_WC_04", TypeIDs: [4]int64{3, 3, 8, 1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{"price": 100}),
	}
	items["ITEM_ETC_E050314_CANDY_01"] = &enterworld.ItemRef{
		RefObjID: 5006, Codename: "ITEM_ETC_E050314_CANDY_01", TypeIDs: [4]int64{3, 3, 8, 0},
	}
	return items
}

/*
================
TestBagTradeGoodsRepairRefundsOnce

On load the stuck stack leaves the bag and its reference price
(40 x 100) lands in the balance; the event food stays. A second
load changes nothing: the repair has converged.
================
*/
func TestBagTradeGoodsRepairRefundsOnce(t *testing.T) {
	c := tradeRepairCharacter()
	rt, _ := newTestRuntime(c, tradeRepairItems())

	rt.RestoreTimedSkillJobs(testDivision, c.Name)
	if bagCount(c, "ITEM_ETC_TRADE_WC_04") != 0 {
		t.Fatalf("the stuck stack survived the repair: %+v", c.MissionInventory)
	}
	if bagCount(c, "ITEM_ETC_E050314_CANDY_01") != 3 {
		t.Fatalf("the repair took a row it does not own: %+v", c.MissionInventory)
	}
	if got := goldOf(c); got != 9000 {
		t.Fatalf("gold = %d, want 5000 + 40*100 refund", got)
	}

	before := c.Snapshot()
	rt.RestoreTimedSkillJobs(testDivision, c.Name)
	if !reflect.DeepEqual(before, c.Snapshot()) {
		t.Fatal("a second load changed the character; the repair must converge")
	}
}

/*
================
TestBagTradeGoodsRepairKeepsRowsWhenRefundOverflows

A refund that would overflow the gold balance is refused the way
the gold-credit lanes refuse it: the rows stay for the next load
and the balance does not wrap.
================
*/
func TestBagTradeGoodsRepairKeepsRowsWhenRefundOverflows(t *testing.T) {
	c := tradeRepairCharacter()
	*c.Gold = math.MaxInt64 - 100
	rt, _ := newTestRuntime(c, tradeRepairItems())

	rt.RestoreTimedSkillJobs(testDivision, c.Name)
	if bagCount(c, "ITEM_ETC_TRADE_WC_04") != 40 {
		t.Fatalf("the repair removed a stack it could not refund: %+v", c.MissionInventory)
	}
	if got := goldOf(c); got != uint64(math.MaxInt64-100) {
		t.Fatalf("gold = %d, want the balance untouched", got)
	}
}

/*
================
TestPickupPetTradeGoodsRepairRefundsAndSparesTransport

#6276: a summoned pickup pet's bag full of looted trade goods. On
load the goods leave the pet's bag and their reference price (12 x
100) lands in the balance, the pet's other row stays, and a trade
transport's cargo of the same goods is never touched. A second load
changes nothing.
================
*/
func TestPickupPetTradeGoodsRepairRefundsAndSparesTransport(t *testing.T) {
	c := testCharacter()
	refs := testCosSource(tradeRepairItems())
	refs.characters["PET"] = &enterworld.CharacterRef{Codename: "PET", RefObjID: 9, TidWord: 0x21c6}
	refs.characters["COS_T_DONKEY"] = &enterworld.CharacterRef{Codename: "COS_T_DONKEY", RefObjID: 3910, TidWord: 0x11c6}
	goods := domain.InventoryRow{Slot: 0, RefObjID: 5005, Codename: "ITEM_ETC_TRADE_WC_04",
		TypeFlags: wire.PackTypeFlags(3, 3, 8, 1), StackCount: 12}
	kept := c.MissionInventory[0]
	kept.Slot = 1
	c.ActiveCOS = &enterworld.CharacterCOS{Codename: "PET", RefObjID: 9, CurrentHP: 100, Summoned: true,
		Container: &domain.COSContainer{Capacity: 2, Rows: []domain.InventoryRow{goods, kept}}}
	transport := &enterworld.CharacterCOS{Codename: "COS_T_DONKEY", RefObjID: 3910,
		Container: &domain.COSContainer{Capacity: 2, Rows: []domain.InventoryRow{goods}}}
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: 40, RefObjID: 3905,
		Codename: "ITEM_COS_T_DHORSE3", TypeFlags: wire.PackTypeFlags(3, 3, 3, 2), StackCount: 1, Summon: transport})
	rt, _ := newTestRuntime(c, refs)

	rt.RestoreTimedSkillJobs(testDivision, c.Name)
	if !reflect.DeepEqual(c.ActiveCOS.Container.Rows, []domain.InventoryRow{kept}) {
		t.Fatalf("pet bag after repair = %+v, want only the non-goods row", c.ActiveCOS.Container.Rows)
	}
	if !reflect.DeepEqual(transport.Container.Rows, []domain.InventoryRow{goods}) {
		t.Fatalf("the repair touched a transport's cargo: %+v", transport.Container.Rows)
	}
	if got := goldOf(c); got != 6200 {
		t.Fatalf("gold = %d, want 5000 + 12*100 refund", got)
	}

	before := c.Snapshot()
	rt.RestoreTimedSkillJobs(testDivision, c.Name)
	if !reflect.DeepEqual(before, c.Snapshot()) {
		t.Fatal("a second load changed the character; the repair must converge")
	}
}

/*
================
TestPickupCargoRecoveryInSummoningScroll

A pickup bag persisted in the scroll itself, with cargo across pages.
Even a dormant pet gets one refund and keeps all unrelated slot numbers.
================
*/
func TestPickupCargoRecoveryInSummoningScroll(t *testing.T) {
	c := testCharacter()
	const code = "ITEM_ETC_TRADE_CH_01"
	const other = "ITEM_ETC_TRADE_KT_01"
	const price = 348
	items := testItems()
	items[code] = &enterworld.ItemRef{RefObjID: 2147, Codename: code, TypeIDs: [4]int64{3, 3, 8, 1}, NativeFields: enterworld.NewNativeFields(map[string]float64{"price": price})}
	items[other] = &enterworld.ItemRef{RefObjID: 2155, Codename: other, TypeIDs: [4]int64{3, 3, 8, 1}, NativeFields: enterworld.NewNativeFields(map[string]float64{"price": price})}
	refs := testCosSource(items)
	refs.characters["COS_P_CHARMANDER"] = &enterworld.CharacterRef{RefObjID: 41811, Codename: "COS_P_CHARMANDER", TidWord: wire.PackTypeFlags(1, 2, 3, 4)}
	bag := &domain.COSContainer{Capacity: 140}
	var kept []domain.InventoryRow
	for slot := int64(0); slot < 83; slot++ {
		row := c.MissionInventory[0]
		row.Slot = slot
		if slot < 28 || (slot >= 43 && slot < 56) {
			row = domain.InventoryRow{Slot: slot, Codename: code, RefObjID: 2147, TypeFlags: wire.PackTypeFlags(3, 3, 8, 1), StackCount: 40}
		} else if slot >= 67 && slot < 80 {
			row = domain.InventoryRow{Slot: slot, Codename: other, RefObjID: 2155, TypeFlags: wire.PackTypeFlags(3, 3, 8, 1), StackCount: 40}
		} else {
			kept = append(kept, row)
		}
		bag.Rows = append(bag.Rows, row)
	}
	pet := &domain.CharacterCOS{Codename: "COS_P_CHARMANDER", RefObjID: 41811, Container: bag}
	c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{Slot: 43, Codename: "ITEM_COS_P_CHARMANDER_SCROLL", RefObjID: 41812, StackCount: 1, Summon: pet})
	rt, _ := newTestRuntime(c, refs)
	preview := rt.inspectPetBags(c, "Inventory")
	if len(preview) != 1 || preview[0].Stacks != 54 || preview[0].Kept != 29 || preview[0].Refund != 751680 || preview[0].Slot != 43 || len(bag.Rows) != 83 {
		t.Fatal(preview)
	}
	before := goldOf(c)
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	// Production entry uses admission and explicitly disables RestoreEntryEffects.
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 0); err == nil || goldOf(c) != before || len(bag.Rows) != 83 {
		t.Fatal("refused admission changed inventory or balance")
	}
	for range 2 {
		if err := rt.AdmitCharacterSession(testDivision, c.Name, 101); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(bag.Rows, kept) || goldOf(c) != before+54*40*price {
			t.Fatal("unexpected contents or duplicate refund", len(bag.Rows), goldOf(c))
		}
	}
}
