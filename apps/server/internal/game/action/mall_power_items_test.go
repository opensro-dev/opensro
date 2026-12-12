/*
===========================================================================

mall_power_items_test.go - the power and growth goods leave the mall
(wave 1 slice 1, port-only, custom)

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
)

/*
================
TestPowerItemsLeaveTheMall

With the switch on, the Gacha Card, a stone, a time ticket and an EXP
booster leave, the single and the pack alike; the return scroll and the
inventory expansion (convenience) stay. Off keeps every good.
================
*/
func TestPowerItemsLeaveTheMall(t *testing.T) {
	items := testItems()
	for id, codename := range map[uint32]string{
		62001: "ITEM_MALL_GACHA_CARD",
		62002: "ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_05",
		62003: "ITEM_MALL_GOLD_TIME_SERVICE_TICKET_4W",
		62004: "ITEM_MALL_100_EXP_SCROLL_1TIME",
		62005: "ITEM_MALL_REVERSE_RETURN_SCROLL",
		62006: "ITEM_MALL_INVENTORY_ADDITION",
	} {
		items[codename] = &enterworld.ItemRef{RefObjID: id, Codename: codename, TypeIDs: [4]int64{3, 3, 13, 1}}
	}
	for _, tc := range []struct {
		off  bool
		want []string
	}{
		{true, []string{"RETURN", "INVENTORY"}},
		{false, []string{"GACHA", "GACHA_10", "ASTRAL", "GOLD_TIME", "EXP_BOOSTER", "RETURN", "INVENTORY"}},
	} {
		rt, _ := newTestRuntime(testCharacter(), gmItemSource{items})
		rt.MallPowerItemsOff = tc.off
		mall := &commerce.MallCatalog{Offers: []commerce.MallPackage{
			{Code: "GACHA", ItemIDs: []uint32{62001}},
			{Code: "GACHA_10", ItemIDs: []uint32{62001}},
			{Code: "ASTRAL", ItemIDs: []uint32{62002}},
			{Code: "GOLD_TIME", ItemIDs: []uint32{62003}},
			{Code: "EXP_BOOSTER", ItemIDs: []uint32{62004}},
			{Code: "RETURN", ItemIDs: []uint32{62005}},
			{Code: "INVENTORY", ItemIDs: []uint32{62006}},
		}}
		withholdPowerItems(mall, rt.deps.ItemReferences(), rt.mallRules())
		if len(mall.Offers) != len(tc.want) {
			t.Fatalf("off %t: kept %+v, want %v", tc.off, mall.Offers, tc.want)
		}
		for i, code := range tc.want {
			if mall.Offers[i].Code != code {
				t.Fatalf("off %t: offer %d is %s, want %s", tc.off, i, mall.Offers[i].Code, code)
			}
		}
	}
}

/*
================
TestPowerItemsListLeavesConvenienceAndTheScrollSwitch

The list holds no convenience good the audit keeps for silk, and none
of SRO_MALL_P2W_SCROLLS_OFF's items: the two switches stay separable.
The skin change scroll is on it: decision 1 takes it out of the mall,
and slice 5 gives every new character a starter copy instead.
================
*/
func TestPowerItemsListLeavesConvenienceAndTheScrollSwitch(t *testing.T) {
	listed := map[string]bool{}
	for _, codename := range commerce.MallPowerItems {
		if listed[codename] {
			t.Fatalf("%s is listed twice", codename)
		}
		listed[codename] = true
	}
	for _, kept := range append([]string{"ITEM_MALL_REVERSE_RETURN_SCROLL", "ITEM_MALL_RETURN_SCROLL_HIGH_SPEED",
		"ITEM_MALL_INVENTORY_ADDITION", "ITEM_MALL_WAREHOUSE_ADDITION", "ITEM_COS_P_EXTENSION",
		"ITEM_MALL_HP_SUPERSET_2_BAG"}, commerce.P2WScrollItems...) {
		if listed[kept] {
			t.Fatalf("%s is on the power list", kept)
		}
	}
	if !listed[enterworld.SkinChangeScrollCodename] {
		t.Fatal("the skin change scroll is missing from the power list")
	}
}
