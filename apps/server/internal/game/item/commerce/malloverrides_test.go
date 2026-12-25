/*
===========================================================================

malloverrides_test.go - the operator's own mall prices

===========================================================================
*/
package commerce

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

const (
	overridePet    = "PACKAGE_PET"
	overrideDress  = "PACKAGE_DRESS"
	overrideBundle = "PACKAGE_BUNDLE"
	overrideOther  = "PACKAGE_OTHER"
	overridePrice  = 100
	overrideGold   = 1000000
)

/*
================
overrideMall

A pet sold for honor and gold with its silk copy, a dress for silk, an
earned bundle, and a good no override names.
================
*/
func overrideMall() *MallCatalog {
	item := func(code string) []Content { return []Content{{Ref: &enterworld.ItemRef{Codename: code}}} }
	return &MallCatalog{Offers: []MallPackage{
		{Code: overridePet, PackageID: 1, MallAddress: MallAddress{Slot: 1}, HonorPrice: 15, GoldPrice: 42000000, SecondHonor: 9,
			Prestige: true, Contents: item("ITEM_COS_P_BROWNIE_SCROLL"), ItemIDs: []uint32{1}},
		{Code: overrideDress, PackageID: 2, MallAddress: MallAddress{Slot: 2}, Silk: 60, GiftSilk: 60, CurrencyMask: 22,
			AllowsPoints: true, Contents: item("ITEM_MALL_AVATAR_M_X"), ItemIDs: []uint32{2}},
		{Code: overrideBundle, PackageID: 3, MallAddress: MallAddress{Slot: 3}, GoldPrice: 5, ItemIDs: []uint32{3, 4}},
		{Code: overrideOther, PackageID: 4, MallAddress: MallAddress{Slot: 4}, Silk: 7, CurrencyMask: 2, ItemIDs: []uint32{5}},
		{Code: overridePet, PackageID: 1 ^ silkPetPackageMask, MallAddress: MallAddress{Slot: 5}, Silk: 500, CurrencyMask: 2,
			AccountBound: true, Contents: item("ITEM_COS_P_BROWNIE_SCROLL"), ItemIDs: []uint32{1}},
	}}
}

/*
================
TestMallOverrides
================
*/
func TestMallOverrides(t *testing.T) {
	c := overrideMall()
	changed, unused := c.ApplyOverrides(MallOverrides{
		overridePet: {Silk: overridePrice}, overrideDress: {Gold: overrideGold}, overrideBundle: {Remove: true}, "PACKAGE_GONE": {Remove: true},
	})
	if changed != 3 || !slices.Equal(unused, []string{"PACKAGE_GONE"}) || len(c.Offers) != 3 {
		t.Fatalf("%d changed, unused %v, %d offers", changed, unused, len(c.Offers))
	}
	pet, dress, other := c.Offers[0], c.Offers[1], c.Offers[2]
	if pet.Silk != overridePrice || pet.CurrencyMask != 2 || pet.GoldPrice != 0 || pet.HonorPrice != 0 || pet.SecondHonor != 0 || pet.Prestige {
		t.Errorf("the pet keeps terms of its old price: %+v", pet)
	}
	if !pet.AccountBound || pet.Slot != 1 || pet.PackageID == 1 {
		t.Errorf("the pet must bind, stay in place and refuse an old confirmation: %+v", pet)
	}
	if dress.GoldPrice != overrideGold || dress.Silk != 0 || dress.GiftSilk != 0 || dress.CurrencyMask != 0 || dress.AllowsPoints || dress.AccountBound {
		t.Errorf("the dress has more than its gold price: %+v", dress)
	}
	if other.Silk != 7 || other.PackageID != 4 || other.Slot != 4 || other.Repriced {
		t.Errorf("a good without an override changed: %+v", other)
	}
}

/*
================
TestMallOverrideIdentityFollowsThePrice

The same file gives the same identity; another price or currency another
one, which no other offer has, not even when the first choice is taken.
================
*/
func TestMallOverrideIdentityFollowsThePrice(t *testing.T) {
	identity := func(c *MallCatalog, o MallOverride) uint32 {
		c.ApplyOverrides(MallOverrides{overrideDress: o})
		seen := map[uint32]bool{}
		for _, offer := range c.Offers {
			if seen[offer.PackageID] {
				t.Fatalf("two offers are %d", offer.PackageID)
			}
			seen[offer.PackageID] = true
		}
		return c.Offers[1].PackageID
	}
	first := identity(overrideMall(), MallOverride{Silk: overridePrice})
	if again := identity(overrideMall(), MallOverride{Silk: overridePrice}); again != first {
		t.Fatalf("one price, two identities: %d and %d", first, again)
	}
	for _, other := range []MallOverride{{Silk: overridePrice + 1}, {Gold: overridePrice}} {
		if identity(overrideMall(), other) == first {
			t.Fatalf("%+v kept the identity of another price", other)
		}
	}
	crowded := overrideMall()
	crowded.Offers[3].PackageID = first
	if identity(crowded, MallOverride{Silk: overridePrice}) == first {
		t.Fatal("a taken identity was given again")
	}
}

/*
================
TestMallOverrideBonusSilk

Bonus Silk prices a good alone, or as a second listing behind its tab's
last; a quote charges the balance its listing names and no other.
================
*/
func TestMallOverrideBonusSilk(t *testing.T) {
	alone := overrideMall()
	alone.ApplyOverrides(MallOverrides{overrideDress: {BonusSilk: overridePrice}})
	if o := alone.Offers[1]; len(alone.Offers) != len(overrideMall().Offers) || o.Silk != 0 || o.GiftSilk != overridePrice || o.CurrencyMask != currencyBonusSilk {
		t.Fatalf("alone: %+v", o)
	}
	both := overrideMall()
	both.Offers[1].PurchaseLimit = 1
	both.ApplyOverrides(MallOverrides{overrideDress: {Gold: overridePrice, BonusSilk: overridePrice + 1}})
	if len(both.Offers) != len(overrideMall().Offers)+1 {
		t.Fatalf("%d offers", len(both.Offers))
	}
	gold, bonus := both.Offers[1], both.Offers[2]
	if gold.GoldPrice != overridePrice || gold.GiftSilk != 0 || bonus.GoldPrice != 0 || bonus.GiftSilk != overridePrice+1 ||
		gold.PackageID == bonus.PackageID || gold.MallAddress == bonus.MallAddress {
		t.Fatalf("both: %+v and %+v", gold, bonus)
	}
	quote, err := both.Quote(wire.MallPurchase{Group: bonus.Group, Shop: bonus.Shop, Tab: bonus.Tab, Slot: bonus.Slot, Package: bonus.PackageID, Quantity: 1})
	if err != nil || quote.Cost != (domain.MallBalance{GiftSilk: overridePrice + 1}) {
		t.Fatalf("quote %+v, %v", quote.Cost, err)
	}
	if _, err := ParseMallOverrides([]byte(`{"offers":{"A":{"remove":true,"bonusSilk":5}}}`)); err == nil {
		t.Fatal("a removed good was given a price")
	}
}

/*
================
TestMallOverrideAlsoSilk

An Honor good keeps its own listing untouched and gets one in silk, bound to
the account; a package the mall already lists twice keeps one of each.
================
*/
func TestMallOverrideAlsoSilk(t *testing.T) {
	c := overrideMall()
	before := c.Offers[0]
	changed, unused := c.ApplyOverrides(MallOverrides{overridePet: {AlsoSilk: overridePrice}, overrideBundle: {AlsoSilk: overridePrice}})
	if changed != 1 || !slices.Equal(unused, []string{overrideBundle}) || len(c.Offers) != 5 {
		t.Fatalf("%d changed, unused %v, %d offers", changed, unused, len(c.Offers))
	}
	honor, silk := c.Offers[0], c.Offers[1]
	if honor.HonorPrice != before.HonorPrice || honor.GoldPrice != before.GoldPrice || honor.PackageID != before.PackageID ||
		honor.MallAddress != before.MallAddress || honor.Silk != 0 || honor.Repriced || !honor.Prestige {
		t.Errorf("the Honor listing changed: %+v", honor)
	}
	if silk.Code != overridePet || silk.Silk != overridePrice || silk.HonorPrice != 0 || silk.GoldPrice != 0 || silk.SecondHonor != 0 ||
		silk.Prestige || !silk.AccountBound || silk.PackageID == honor.PackageID || silk.MallAddress == honor.MallAddress {
		t.Errorf("the silk listing: %+v", silk)
	}
}

/*
================
TestMallOverrideHonor

Honor beside gold prices the good's own listing, alsoSilk its second; the
whole honor is the item's one share, whatever the Honor Shop asks for it. A
daily-capped good and a bundle keep their price.
================
*/
func TestMallOverrideHonor(t *testing.T) {
	c := overrideMall()
	override := MallOverride{Gold: overrideGold, Honor: 2, AlsoSilk: overridePrice}
	changed, unused := c.ApplyOverrides(MallOverrides{overridePet: override, overrideBundle: {Gold: overrideGold, Honor: 2}})
	if changed != 1 || !slices.Equal(unused, []string{overrideBundle}) || len(c.Offers) != 5 {
		t.Fatalf("%d changed, unused %v, %d offers", changed, unused, len(c.Offers))
	}
	earned, silk := c.Offers[0], c.Offers[1]
	if earned.GoldPrice != overrideGold || earned.HonorPrice != 2 || earned.Silk != 0 || earned.SecondHonor != 0 || earned.Prestige || earned.PackageID == 1 {
		t.Errorf("the honor listing: %+v", earned)
	}
	if silk.Silk != overridePrice || silk.HonorPrice != 0 || silk.GoldPrice != 0 || silk.PackageID == earned.PackageID {
		t.Errorf("the silk listing: %+v", silk)
	}
	shop := map[string]MallHonorPrice{"ITEM_COS_P_BROWNIE_SCROLL": {Honor: 15, Gold: 42000000}}
	if source, ok := MallHonorDebit(MallHonorShares(earned, shop), earned.HonorPrice); !ok || source == "" {
		t.Errorf("the honor cannot be charged: %q, %v", source, ok)
	}
	capped := overrideMall()
	capped.Offers[0].Contents[0].Ref.Codename = "ITEM_MALL_GACHA_CARD"
	capped.Offers[4].Contents = capped.Offers[0].Contents
	if changed, _ := capped.ApplyOverrides(MallOverrides{overridePet: override}); changed != 0 || capped.Offers[0].HonorPrice != 15 {
		t.Errorf("a daily-capped good was repriced: %+v", capped.Offers[0])
	}
}

/*
================
TestMallOverrideGoldOrSilk

alsoSilk beside gold sells the good for either, never for both.
================
*/
func TestMallOverrideGoldOrSilk(t *testing.T) {
	c := overrideMall()
	changed, unused := c.ApplyOverrides(MallOverrides{overridePet: {Gold: overrideGold, AlsoSilk: overridePrice}})
	if changed != 1 || len(unused) != 0 {
		t.Fatalf("%d changed, unused %v", changed, unused)
	}
	gold, silk := c.Offers[0], c.Offers[1]
	if gold.GoldPrice != overrideGold || gold.Silk != 0 || gold.HonorPrice != 0 {
		t.Errorf("the gold listing: %+v", gold)
	}
	if silk.Silk != overridePrice || silk.GoldPrice != 0 || silk.HonorPrice != 0 || silk.PackageID == gold.PackageID {
		t.Errorf("the silk listing: %+v", silk)
	}
}

/*
================
TestMallOverridesLeaveWhatTheyCannotPrice

No instructions change nothing; an earned bundle has no silk price.
================
*/
func TestMallOverridesLeaveWhatTheyCannotPrice(t *testing.T) {
	c := overrideMall()
	if changed, unused := c.ApplyOverrides(nil); changed != 0 || unused != nil || len(c.Offers) != 5 {
		t.Fatal("no overrides, yet the mall changed")
	}
	changed, unused := c.ApplyOverrides(MallOverrides{overrideBundle: {Silk: overridePrice}})
	if changed != 0 || !slices.Equal(unused, []string{overrideBundle}) || c.Offers[2].GoldPrice != 5 || c.Offers[2].Silk != 0 {
		t.Fatalf("%d changed, unused %v: %+v", changed, unused, c.Offers[2])
	}
}

/*
================
TestMallOverridesFromEnv
================
*/
func TestMallOverridesFromEnv(t *testing.T) {
	t.Setenv(EnvMallOverrides, "")
	if overrides, err := MallOverridesFromEnv(); overrides != nil || err != nil {
		t.Fatalf("unset: %v, %v", overrides, err)
	}
	path := filepath.Join(t.TempDir(), "mall.json")
	t.Setenv(EnvMallOverrides, path)
	if _, err := MallOverridesFromEnv(); err == nil {
		t.Fatal("a missing file was accepted")
	}
	for text, good := range map[string]bool{
		`{"offers":{"A":{"silk":100},"B":{"gold":5},"C":{"remove":true}}}`: true,
		`{"offers":{"A":{"silk":100,"gold":5}}}`:                           false,
		`{"offers":{"A":{"remove":true,"silk":1}}}`:                        false,
		`{"offers":{"A":{}}}`:                                              false,
		`{"offers":{"A":{"silk":0}}}`:                                      false,
		`{"offers":{"A":{"silk":-1}}}`:                                     false,
		`{"offers":{"A":{"silk":1.5}}}`:                                    false,
		`{"offers":{"A":{"honor":5}}}`:                                     false,
		`{"offers":{"A":{"gold":5,"honor":5}}}`:                            true,
		`{"offers":{"A":{"gold":5,"honor":5,"alsoSilk":1}}}`:               true,
		`{"offers":{"A":{"gold":5,"alsoSilk":1}}}`:                         true,
		`{"offers":{"A":{"gold":5,"alsoSilk":1,"silk":1}}}`:                false,
		`{"offers":{"A":{"gold":5,"alsoSilk":1,"bonusSilk":1}}}`:           false,
		`{"offers":{"A":{"silk":5,"honor":5}}}`:                            false,
		`{"offers":{"A":{"gold":5,"honor":5,"bonusSilk":1}}}`:              false,
		`{"offers":{}}`:                  false,
		`{}`:                             false,
		`{"offers":{"A":{"silk":1}}} {}`: false,
		``:                               false,
	} {
		if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := MallOverridesFromEnv(); (err == nil) != good {
			t.Errorf("%s: %v", text, err)
		}
	}
}
