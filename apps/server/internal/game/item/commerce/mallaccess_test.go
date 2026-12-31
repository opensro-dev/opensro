/*
===========================================================================

mallaccess_test.go - exercise real catalogue pricing and checkout rules

===========================================================================
*/
package commerce

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"testing"
)

/*
================
TestTravelScrollNativeSilkCheckout
================
*/
func TestTravelScrollNativeSilkCheckout(t *testing.T) {
	for code, price := range map[string]uint32{"ITEM_MALL_RETURN_SCROLL_HIGH_SPEED": 10, "ITEM_MALL_REVERSE_RETURN_SCROLL": 14} {
		c := MallCatalog{Offers: []MallPackage{{PackageID: 42, Silk: price, Count: 11, PurchaseLimit: 5, AllowsPoints: true, Contents: []Content{{Ref: &enterworld.ItemRef{Codename: code}, Stack: 11}}}}}
		c.ConvertForHonor(nil, MallSilkRate{Hour: 21000000})
		c.PriceAccessGoods()
		for range 2 {
			q, err := c.Quote(wire.MallPurchase{Package: 42 ^ accessPackageMask, Quantity: 5, Points: 2})
			if err != nil || q.Cost.Silk != price*5-2 || q.Cost.Points != 2 || q.Cost.Limit.Key != "" || q.Offer.HonorPrice != 0 || q.Offer.GoldPrice != 0 || q.Offer.Count != 11 {
				t.Fatal(code, q, err)
			}
		}
		if _, err := c.Quote(wire.MallPurchase{Package: 42, Quantity: 1}); err == nil {
			t.Fatal("old Honor confirmation")
		}
	}
}

/*
================
TestBoundPaidSuppliesOnly
================
*/
func TestBoundPaidSuppliesOnly(t *testing.T) {
	for _, sample := range []struct {
		code  string
		count uint16
		share bool
	}{
		{"ITEM_MALL_HP_SUPERSET_4_BAG", 1000, true}, {"ITEM_MALL_MP_SUPERSET_5_BAG", 1000, true}, {"ITEM_MALL_QUIVER", 10000, true}, {"ITEM_MALL_BOLT", 10000, true}, {"ITEM_MALL_REPAIR_HAMMER", 11, true},
		{"ITEM_MALL_HP_SUPERSET_4_BAG", 11, false}, {"ITEM_MALL_INVENTORY_ADDITION", 0, false}, {"ITEM_MALL_WAREHOUSE_ADDITION", 0, false}, {"ITEM_MALL_GACHA_CARD", 11, false},
	} {
		c := MallCatalog{Offers: []MallPackage{{PackageID: 42, Count: sample.count, HonorPrice: 1, GoldPrice: 42, Contents: []Content{{Ref: &enterworld.ItemRef{Codename: sample.code}}}}}}
		c.PriceAccessGoods()
		if c.Offers[0].AccountSupply != sample.share {
			t.Errorf("%s count %d", sample.code, sample.count)
		}
	}
}

/*
================
TestStarterSilkOnlyForBasicMonkey
================
*/
func TestStarterSilkOnlyForBasicMonkey(t *testing.T) {
	for _, tc := range []struct {
		code    string
		price   uint32
		starter bool
	}{
		{"ITEM_COS_P_MYOWON_SCROLL", 100, true}, {"ITEM_COS_P_EXTENSION", 50, false}, {"ITEM_COS_P_WOLF_SCROLL", 0, false},
	} {
		c := MallCatalog{Offers: []MallPackage{{PackageID: 42, HonorPrice: 15, GoldPrice: 42000000, Contents: []Content{{Ref: &enterworld.ItemRef{Codename: tc.code}, Stack: 1}}}}}
		c.PriceAccessGoods()
		p := c.Offers[0]
		if p.StarterSilk != tc.starter || p.Silk != tc.price {
			t.Fatal(tc, p)
		}
		if tc.price == 0 {
			if p.HonorPrice != 15 || p.GoldPrice != 42000000 {
				t.Fatal("lost earned price", p)
			}
			continue
		}
		q, err := c.Quote(wire.MallPurchase{Package: p.PackageID, Quantity: 1})
		if err != nil || q.Cost.Limit.Key != tc.code || q.Cost.Limit.Days != 28 || q.Cost.Silk != tc.price || p.HonorPrice != 0 || p.GoldPrice != 0 {
			t.Fatal(tc, q, err)
		}
		if _, err := c.Quote(wire.MallPurchase{Package: p.PackageID, Quantity: 1, Points: 1}); err == nil {
			t.Fatal("accepted points")
		}
		if _, err := c.Quote(wire.MallPurchase{Package: p.PackageID, Quantity: 2}); err == nil {
			t.Fatal("accepted a second scroll")
		}
	}
}
