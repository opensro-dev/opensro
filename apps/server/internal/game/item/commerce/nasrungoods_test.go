/*
===========================================================================

nasrungoods_test.go - the Devil's Spirit goods and the switches that list them

===========================================================================
*/
package commerce

import (
	"testing"

	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/nasrun"
)

/*
================
TestNasrunGoodsAreHonorPricedSpiritsOnEveryHonorShop
================
*/
func TestNasrunGoodsAreHonorPricedSpiritsOnEveryHonorShop(t *testing.T) {
	goods := NasrunGoods()
	want := len(nasrunShopTabs) * (len(nasrunSpirits) + 3)
	if len(goods) != want {
		t.Fatalf("%d goods, want %d", len(goods), want)
	}
	jewels, gears := map[string]bool{}, map[string]int{}
	for _, good := range goods {
		price, currency := uint64(nasrunSpiritHonorPrice), PaymentHonor
		switch {
		case good.Codename == nasrunJewel:
			price = nasrunJewelHonorPrice
			jewels[good.Tab] = true
		case good.Codename == nasrunGear && good.Currency == PaymentGold:
			price, currency = nasrunGearGoldPrice, PaymentGold
			gears[good.Tab]++
		case good.Codename == nasrunGear:
			price = nasrunGearHonorPrice
			gears[good.Tab]++
		}
		if good.Currency != currency || good.Price != price {
			t.Fatalf("%+v is not a %d offer in currency %d", good, price, currency)
		}
		// Wave 1: a Spirit or the jewel bought here is bound to the buyer.
		if bound := good.Codename != nasrunGear; good.CharacterBound != bound {
			t.Fatalf("%s bound %t, want %t", good.Codename, good.CharacterBound, bound)
		}
		if good.Codename == "ITEM_MALL_AVATAR_M_NASRUN_UNIQUE" || good.Codename == "ITEM_MALL_AVATAR_W_NASRUN_UNIQUE" {
			t.Fatalf("the S grade Spirit %s is sold", good.Codename)
		}
	}
	// Sabakun's jewel (step 3c) is on every honor tab.
	if len(jewels) != len(nasrunShopTabs) {
		t.Fatalf("the jewel is on %d tabs, want %d", len(jewels), len(nasrunShopTabs))
	}
	// The gear (slice 4) is on every honor tab, for honor and for gold.
	for _, tab := range nasrunShopTabs {
		if gears[tab] != 2 {
			t.Fatalf("tab %s lists the gear %d times, want 2", tab, gears[tab])
		}
	}
}

/*
================
TestNasrunGoodsFollowTheSwitch

Off (and unset) in any switch keeps native stock; the Nasrun switches
on AND Activity Honor on lists the Devil's Spirit goods (the honor
price nobody could pay stays unlisted, #5860).
================
*/
func TestNasrunGoodsFollowTheSwitch(t *testing.T) {
	for _, system := range []string{"", "off", "on"} {
		for _, uniqueDrops := range []string{"", "off", "on"} {
			for _, honorOn := range []string{"", "on"} {
				t.Setenv(nasrun.Env, system)
				t.Setenv(nasrun.UniqueDropsEnv, uniqueDrops)
				t.Setenv(honor.EnvEnabled, honorOn)
				want := system == "on" && uniqueDrops == "on" && honorOn == "on"
				if got := len(NasrunGoodsFromEnv()) > 0; got != want {
					t.Fatalf("system=%q uniqueDrops=%q honor=%q lists goods %v, want %v", system, uniqueDrops, honorOn, got, want)
				}
			}
		}
	}
}

/*
================
TestNasrunIsNotAnExtraGoodsSetting

The rules page shows SRO_SHOP_EXTRA_GOODS's row from ExtraGoodsFromEnv:
with that setting off and SRO_NASRUN on, the row must stay off, so the
Devil's Spirit goods never come back through it.
================
*/
func TestNasrunIsNotAnExtraGoodsSetting(t *testing.T) {
	t.Setenv(EnvShopExtraGoods, "")
	t.Setenv(nasrun.Env, "on")
	t.Setenv(nasrun.UniqueDropsEnv, "on")
	t.Setenv(honor.EnvEnabled, "on")
	goods, err := ExtraGoodsFromEnv()
	if err != nil || len(goods) != 0 {
		t.Fatalf("extra goods off, Nasrun on: %d goods, %v; want none", len(goods), err)
	}
	if len(NasrunGoodsFromEnv()) == 0 {
		t.Fatal("Nasrun on lists no Devil's Spirit goods")
	}
}
