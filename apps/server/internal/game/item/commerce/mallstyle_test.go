/*
===========================================================================
mallstyle_test.go - optional prices, native fallbacks and stale confirmations.
===========================================================================
*/
package commerce

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"testing"
)

func TestMallStyleCheckout(t *testing.T) {
	for _, code := range append([]string{enterworld.SkinChangeScrollCodename}, celebrationItems...) {
		offer := MallPackage{PackageID: 42, Silk: 80, GiftSilk: 5, AllowsPoints: true, PurchaseLimit: 1, Contents: []Content{{Ref: &enterworld.ItemRef{Codename: code}}}}
		c := MallCatalog{}
		moved := map[string]bool{}
		t.Setenv(EnvStyleShop, "off")
		c.ApplyStyleShop([]MallPackage{offer}, moved)
		if len(c.Offers) != 0 || moved[code] {
			t.Fatal("disabled listing")
		}
		t.Setenv(EnvStyleShop, "on")
		c.ApplyStyleShop([]MallPackage{offer}, moved)
		if len(c.Offers) != 1 || !moved[code] {
			t.Fatal("missing", code)
		}
		price := uint32(2)
		if code == enterworld.SkinChangeScrollCodename {
			price = 150
		}
		request := wire.MallPurchase{Package: 42, Quantity: 1}
		if _, err := c.Quote(request); err == nil {
			t.Fatal("accepted old price")
		}
		request.Package = c.Offers[0].PackageID
		q, err := c.Quote(request)
		if err != nil || q.Cost.Silk != price || q.Cost.GiftSilk != 0 || !q.Offer.StyleBound {
			t.Fatal(code, q, err)
		}
		request.Points = 1
		if _, err := c.Quote(request); err == nil {
			t.Fatal("style accepted points")
		}
		offer.Contents = append(offer.Contents, Content{Ref: &enterworld.ItemRef{Codename: "ITEM_MALL_GACHA_CARD"}})
		if stylePrice(offer) != 0 {
			t.Fatal("mixed bundle admitted")
		}
	}
}

/*
================
TestStyleFireworksStackAlike

Spin and Spray take the Star Shower's cap only while the shop sells them.
================
*/
func TestStyleFireworksStackAlike(t *testing.T) {
	clientdata.RequireGameData(t)
	for _, shop := range []string{"off", "on"} {
		t.Setenv(EnvStyleShop, shop)
		items := enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))
		if err := ApplyStyleStacks(items); err != nil {
			t.Fatal(err)
		}
		star, _ := items.ItemRefByCodename(starShowerFirework)
		for _, code := range []string{spinFirework, sprayFirework} {
			ref, _ := items.ItemRefByCodename(code)
			want := float64(1)
			if shop == "on" {
				want = star.NativeFields.Get("maxStack")
			}
			if got := ref.NativeFields.Get("maxStack"); got != want || ref.NativeStackCap() != 1 {
				t.Errorf("shop %s: %s stacks %v (native %d), want %v", shop, code, got, ref.NativeStackCap(), want)
			}
		}
	}
}

func TestMallTransportTiers(t *testing.T) {
	const hour = 21000000
	t.Setenv(EnvTransportTiers, "on")
	prices := MallHonorPrices(HonorEarnGoods(hour, false, false, false))
	counts := map[uint64]int{}
	for _, code := range honorTransports {
		offer := MallPackage{PackageID: 42, PurchaseLimit: 1, Contents: []Content{{Ref: &enterworld.ItemRef{Codename: code}}}}
		c := MallCatalog{}
		c.RelistForHonor([]MallPackage{offer}, prices)
		c.ConvertForHonor(prices, MallSilkRate{Hour: hour})
		c.PriceAccessGoods()
		if len(c.Offers) != 1 {
			t.Fatal("missing", code)
		}
		p := c.Offers[0]
		if p.PackageID == 42 || p.Silk != 0 || p.GoldPrice == 0 || p.GoldPrice != prices[code].Gold || p.HonorPrice != prices[code].Honor {
			t.Fatal(code, p)
		}
		counts[p.HonorPrice]++
		oldGold, oldHonor := utilityPrice(code, hour, false)
		if oldGold != 42000000 || oldHonor != 15 {
			t.Fatal("default changed")
		}
	}
	if counts[0] != 8 || counts[2] != 7 || counts[3] != 6 {
		t.Fatal(counts)
	}
	if gold, honor := utilityPrice("ITEM_COS_C_DONKEY", hour, true); gold != 42000000 || honor != 15 {
		t.Fatal("ride price changed")
	}
}

func TestMallWinterPricesWithAvatarBlues(t *testing.T) {
	t.Setenv(EnvStyleShop, "on")
	t.Setenv("SRO_COSMETIC_WARDROBE", "off")
	for suffix, price := range map[string]uint64{"_HAT": 60, "_ATTACH": 120, "": 200} {
		for _, gender := range []string{"M", "W"} {
			code := "ITEM_ORIGIN_AVATAR_" + gender + "_WINTERWRAITH" + suffix
			catalog := MallCatalog{Offers: []MallPackage{{Silk: 130, Contents: []Content{{Ref: &enterworld.ItemRef{Codename: code}}}}}}
			catalog.PriceAccessGoods()
			got := catalog.Offers[0]
			if got.Silk != 0 || !got.Prestige || got.HonorPrice != price {
				t.Fatal(code, got)
			}
		}
	}
}
