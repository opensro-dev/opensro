/*
===========================================================================

mallsilkpets_test.go - the silk copies of the pets, mounts and transports

===========================================================================
*/
package commerce

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

const (
	silkPetTestPackage = 42
	silkPetTestLimit   = 5
	silkPetTestSlot    = 3
	silkPetTestHour    = 21000000
	silkPetTestMonkey  = "ITEM_COS_P_MYOWON_SCROLL"
	silkPetTestSnowman = "ITEM_COS_P_WINTER_SNOWMAN_SCROLL"
	silkPetTestPotion  = "ITEM_MALL_PET_GROWTH_POTION"
)

/*
================
silkPetMall

The shaped mall's honor and gold offers for codes, one tab, in order.
================
*/
func silkPetMall(t *testing.T, codes ...string) *MallCatalog {
	t.Helper()
	t.Setenv(EnvTransportTiers, "on")
	prices := MallHonorPrices(HonorEarnGoods(silkPetTestHour, false, false, false))
	var loaded []MallPackage
	for i, code := range codes {
		loaded = append(loaded, MallPackage{PackageID: uint32(silkPetTestPackage + i), PurchaseLimit: silkPetTestLimit,
			MallAddress: MallAddress{Group: 1, Shop: 2, Tab: 3, Slot: uint8(silkPetTestSlot + i)},
			Contents:    []Content{{Ref: &enterworld.ItemRef{Codename: code}}}})
	}
	c := &MallCatalog{}
	c.RelistForHonor(loaded, prices)
	c.PriceAccessGoods()
	if len(c.Offers) != len(codes) {
		t.Fatalf("%d of %d offers relisted", len(c.Offers), len(codes))
	}
	return c
}

/*
================
TestSilkPets

Each kind's silk price, and what a copy keeps and changes. The honor and
gold offers stand untouched.
================
*/
func TestSilkPets(t *testing.T) {
	t.Setenv(EnvMallSilkPets, "on")
	want := map[string]uint32{
		"ITEM_COS_P_BROWNIE_SCROLL":     500,
		"ITEM_COS_P_BEAR_SCROLL":        1000,
		"ITEM_PET2_SCROLL_ENC_CAT_A":    1000,
		"ITEM_COS_C_PEGASUS_SCROLL":     75,
		"ITEM_COS_T_DONKEY":             5,
		"ITEM_COS_T_BEHEMOTH":           15,
		"ITEM_COS_T_RHINOCEROS_SCROLL":  50,
		"ITEM_COS_T_WARELEPHANT_SCROLL": 75,
	}
	codes := make([]string, 0, len(want))
	for code := range want {
		codes = append(codes, code)
	}
	c := silkPetMall(t, codes...)
	before := append([]MallPackage(nil), c.Offers...)
	if listed, full := c.AddSilkPets(); listed != len(want) || full != 0 {
		t.Fatalf("listed %d, full %d, want %d and 0", listed, full, len(want))
	}
	addresses := map[MallAddress]bool{}
	for i, offer := range c.Offers {
		if addresses[offer.MallAddress] {
			t.Fatalf("two offers at %+v", offer.MallAddress)
		}
		addresses[offer.MallAddress] = true
		if i < len(before) {
			if offer.PackageID != before[i].PackageID || offer.GoldPrice != before[i].GoldPrice || offer.HonorPrice != before[i].HonorPrice || offer.AccountBound {
				t.Errorf("the honor and gold offer changed: %+v", offer)
			}
			continue
		}
		code, source := offer.Contents[0].Ref.Codename, before[i-len(before)]
		if offer.Silk != want[code] || offer.CurrencyMask != 2 || offer.AllowsPoints || offer.HonorPrice != 0 || offer.GoldPrice != 0 {
			t.Errorf("%s: silk %d, want %d alone: %+v", code, offer.Silk, want[code], offer)
		}
		if !offer.AccountBound || offer.PackageID == source.PackageID || offer.PurchaseLimit != source.PurchaseLimit {
			t.Errorf("%s: wrong copy %+v", code, offer)
		}
	}
}

/*
================
TestSilkPetsLeaveOthersAlone

The switch off, the goods that keep one price, and a full tab.
================
*/
func TestSilkPetsLeaveOthersAlone(t *testing.T) {
	t.Setenv(EnvMallSilkPets, "off")
	pet := silkPetMall(t, "ITEM_COS_P_BROWNIE_SCROLL")
	if listed, _ := pet.AddSilkPets(); listed != 0 || len(pet.Offers) != 1 {
		t.Fatal("the switch is off, yet a copy is listed")
	}
	t.Setenv(EnvMallSilkPets, "on")
	single := silkPetMall(t, silkPetTestMonkey, silkPetTestSnowman)
	if listed, full := single.AddSilkPets(); listed != 0 || full != 0 {
		t.Fatalf("a good with one price got %d copies, %d full", listed, full)
	}
	potion := MallPackage{HonorPrice: 1, GoldPrice: 1, Contents: []Content{{Ref: &enterworld.ItemRef{Codename: silkPetTestPotion}}}}
	if silkPetPrice(potion) != 0 {
		t.Fatal("the growth potion got a silk copy")
	}
	pet.Offers[0].Slot = math.MaxUint8
	if listed, full := pet.AddSilkPets(); listed != 0 || full != 1 || len(pet.Offers) != 1 {
		t.Fatalf("full tab: listed %d, full %d", listed, full)
	}
}

/*
================
TestSilkPetListsArePriced

Every pet, mount and hauler of the Honor Shop's lists has a silk price,
but the two that keep their own.
================
*/
func TestSilkPetListsArePriced(t *testing.T) {
	for _, code := range append(honorUtilityGoods(), honorPets...) {
		if code == silkPetTestMonkey || code == silkPetTestSnowman {
			continue
		}
		offer := MallPackage{GoldPrice: 1, Contents: []Content{{Ref: &enterworld.ItemRef{Codename: code}}}}
		if silkPetPrice(offer) == 0 {
			t.Errorf("%s has no silk price", code)
		}
	}
}
