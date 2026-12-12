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
