/*
===========================================================================

mall_honor_utility_test.go - the ability pets, rides and transports leave
the mall for the Honor Shop (owner 2026-12-11, port-only, custom)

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
TestHonorUtilityGoodsLeaveTheMall

With the switch on, a grab pet, a ride and a transport leave the mall,
packs included; a storage expansion stays. Off, the mall keeps every
good.
================
*/
func TestHonorUtilityGoodsLeaveTheMall(t *testing.T) {
	items := testItems()
	for id, codename := range map[uint32]string{
		62001: "ITEM_COS_P_BLACKPIG_SCROLL",
		62002: "ITEM_COS_C_CAMEL1",
		62003: "ITEM_COS_T_BEHEMOTH",
		62004: "ITEM_MALL_STORAGE_EXPANSION",
	} {
		items[codename] = &enterworld.ItemRef{RefObjID: id, Codename: codename, TypeIDs: [4]int64{3, 3, 13, 1}}
	}
	for _, tc := range []struct {
		off  bool
		want []string
	}{
		{true, []string{"STORAGE"}},
		{false, []string{"GRAB_PET", "GRAB_PET_PACK", "RIDE", "TRANSPORT", "STORAGE"}},
	} {
		rt, _ := newTestRuntime(testCharacter(), gmItemSource{items})
		rt.HonorUtilityOffMall = tc.off
		mall := &commerce.MallCatalog{Offers: []commerce.MallPackage{
			{Code: "GRAB_PET", ItemIDs: []uint32{62001}},
			{Code: "GRAB_PET_PACK", ItemIDs: []uint32{62001, 62004}},
			{Code: "RIDE", ItemIDs: []uint32{62002}},
			{Code: "TRANSPORT", ItemIDs: []uint32{62003}},
			{Code: "STORAGE", ItemIDs: []uint32{62004}},
		}}
		withholdHonorUtility(mall, rt.deps.ItemReferences(), rt.mallRules())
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
