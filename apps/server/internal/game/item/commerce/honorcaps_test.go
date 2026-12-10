/*
===========================================================================

honorcaps_test.go - the earned goods' daily caps

===========================================================================
*/
package commerce

import (
	"testing"
)

/*
================
TestHonorCapsCountUses

Every capped good is an earned good priced in whole uses of its cap
(a two-use booster costs two uses), and its ledger source is the shop's
own with the item, lower-cased.
================
*/
func TestHonorCapsCountUses(t *testing.T) {
	price := map[string]uint64{}
	for _, good := range honorOnlyGoods {
		price[good.codename] = good.honor
	}
	for _, cap := range honorDailyCaps {
		for _, member := range cap.Members {
			honor, sold := price[member.Codename]
			if !sold || honor%member.PerUse != 0 {
				t.Fatalf("%s: price %d (sold %t) is not whole uses of %d", member.Codename, honor, sold, member.PerUse)
			}
		}
	}
	_, twoUse, capped := HonorDailyCapFor("ITEM_MALL_100_EXP_SCROLL_2TIME")
	if !capped || HonorCapUses(twoUse, price["ITEM_MALL_100_EXP_SCROLL_2TIME"]) != 2 {
		t.Fatalf("a two-use booster is %+v, want two uses", twoUse)
	}
	if _, _, capped := HonorDailyCapFor("ITEM_COS_P_BEAR_SCROLL"); capped {
		t.Fatal("a pet is capped")
	}
	if got := HonorShopSource("ITEM_MALL_GACHA_CARD"); got != "shop:item_mall_gacha_card" {
		t.Fatalf("source = %q", got)
	}
}
