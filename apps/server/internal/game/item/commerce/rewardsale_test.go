/*
===========================================================================

rewardsale_test.go - only the intended paid grants can change hands

===========================================================================
*/
package commerce

import (
	"opensro.online/server/internal/domain"
	"testing"
)

/*
================
TestRewardSaleBoundaries
================
*/
func TestRewardSaleBoundaries(t *testing.T) {
	row := domain.InventoryRow{CharacterBound: true, RewardSale: true, StackCount: 1, Codename: "ITEM_COS_P_FLUTE_WHITE"}
	for _, code := range []string{"ITEM_MALL_GACHA_CARD", "ITEM_COS_P_MYOWON_SCROLL", "ITEM_COS_P_EXTENSION", "ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS"} {
		if HonorResaleItem(code) {
			t.Fatal(code)
		}
	}
	if !GachaResaleItem("ITEM_EVENT_CH_SWORD_09_C_RARE", equipmentClass) || !HonorResaleItem("ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_09") || !HonorResaleItem("ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_10") || !RewardSaleAllowed(row) {
		t.Fatal("eligible reward refused")
	}
	for _, change := range []func(*domain.InventoryRow){
		func(r *domain.InventoryRow) { r.Summon = &domain.CharacterCOS{} },
		func(r *domain.InventoryRow) { r.AccountSupply = true },
		func(r *domain.InventoryRow) { r.ForgeBound = true },
		func(r *domain.InventoryRow) { r.RewardSale = false },
		func(r *domain.InventoryRow) { r.RentExpiresUnix = 1 },
		func(r *domain.InventoryRow) { r.LinkedStorage = &domain.COSContainer{} },
		func(r *domain.InventoryRow) { r.TradeOwner = "other" },
	} {
		copy := row
		change(&copy)
		if RewardSaleAllowed(copy) {
			t.Fatalf("unsafe reward %+v", copy)
		}
	}
}
