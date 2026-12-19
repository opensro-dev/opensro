/*
===========================================================================

merchant_safety_test.go - lock the resale basis across catalogues and taxes

===========================================================================
*/
package commerce

import (
	"opensro.online/server/internal/game/enterworld"
	"testing"
)

/*
================
TestMerchantSafety
================
*/
func TestMerchantSafety(t *testing.T) {
	const (
		nine     = "ITEM_ETC_ARCHEMY_ATTRSTONE_PA_09"
		ten      = "ITEM_ETC_ARCHEMY_MAGICSTONE_INT_10"
		special  = "ITEM_ETC_ARCHEMY_MAGICSTONE_SOLID_10"
		cheap    = "ITEM_ETC_ARCHEMY_ATTRSTONE_PD_09"
		bound    = "ITEM_ETC_ARCHEMY_MAGICSTONE_HP_09"
		original = 125
	)
	c := &Catalog{Tabs: map[int32][]Offer{}}
	for _, code := range []string{nine, ten, special, cheap, bound} {
		ref := &enterworld.ItemRef{Codename: code, NativeFields: enterworld.NewNativeFields(map[string]float64{"sellPrice": original})}
		o := Offer{Currency: PaymentGold, Price: 3_000_000, Ref: ref, CharacterBound: code == bound}
		c.Tabs[1] = append(c.Tabs[1], o)
		if code == cheap {
			o.Contents = []Content{{Ref: ref, Data: 2}}
			o.Price = 1_000_000
			c.Tabs[2] = []Offer{o}
		}
	}
	ref := c.Tabs[1][0].Ref
	if price, _, ok := c.SalePrices(ref, nil, Tax{}); !ok || price != original || c.ConfirmPurchases() {
		t.Fatal("vanilla sale changed")
	}
	c.priceStones()
	for code, want := range map[string]uint64{nine: 400_000, ten: 470_000, cheap: 100_000, special: 0, bound: 0} {
		if price, ok := c.StoneResale(code); ok != (want > 0) || price != want {
			t.Errorf("%s got %d,%t", code, price, ok)
		}
	}
	if price, restore, ok := c.SalePrices(ref, nil, Tax{Precision: 53, Percent: 10}); !ok || price != 360_000 || restore != 400_000 {
		t.Fatalf("taxed: %d %d %t", price, restore, ok)
	}
}
