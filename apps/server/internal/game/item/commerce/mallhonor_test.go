/*
===========================================================================

mallhonor_test.go - the Honor Shop's mall goods back in the Item Mall

Port-only, custom (owner 2026-12-11, mallhonor.go). A package a switch
withheld comes back at its own address, priced as the Honor Shop prices
its items (a stack counted per piece), with no silk; a package the silk
mall still sells, a rental and one holding a good the Honor Shop does
not sell are left as they were. The Honor Shop then drops only its own
bound copies of the goods, and an emptied tab is reported as such.

===========================================================================
*/
package commerce

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

// The fixture goods and their Honor Shop prices.
const (
	mallHonorTestCard     = "ITEM_MALL_TEST_CARD"
	mallHonorTestPet      = "ITEM_COS_P_TEST_SCROLL"
	mallHonorTestAvatar   = "ITEM_MALL_TEST_AVATAR"
	mallHonorCardHonor    = 8
	mallHonorPetHonor     = 30
	mallHonorPetGold      = 40000
	mallHonorPackPieces   = 11
	mallHonorTestHonorTab = 7
	// mallHonorTestBooster is a good the booster cap (two uses a day) counts.
	mallHonorTestBooster = "ITEM_MALL_100_EXP_SCROLL_1TIME"
)

/*
================
mallHonorTestRefs
================
*/
func mallHonorTestRefs() (card, pet, avatar *enterworld.ItemRef) {
	card = &enterworld.ItemRef{RefObjID: 101, Codename: mallHonorTestCard, TypeIDs: [4]int64{3, 3, 14, 1}}
	pet = &enterworld.ItemRef{RefObjID: 102, Codename: mallHonorTestPet, TypeIDs: [4]int64{3, 2, 1, 1}}
	avatar = &enterworld.ItemRef{RefObjID: 103, Codename: mallHonorTestAvatar, TypeIDs: [4]int64{3, 1, 13, 1}}
	return card, pet, avatar
}

/*
================
mallHonorTestPrices

The Honor Shop's list as HonorEarnGoods writes it: the card for honor
alone, the pet for honor and gold, on two tabs each, the skin scroll
and an unbound good beside them.
================
*/
func mallHonorTestPrices() map[string]MallHonorPrice {
	var goods []ExtraGood
	for _, tab := range []string{"STORE_CH_HONOR_TAB2", "STORE_EU_HONOR_TAB2"} {
		goods = append(goods,
			ExtraGood{Tab: tab, Codename: mallHonorTestCard, Price: mallHonorCardHonor, Currency: PaymentHonor, CharacterBound: true},
			ExtraGood{Tab: tab, Codename: mallHonorTestPet, Price: mallHonorPetGold, Currency: PaymentGold,
				HonorPrice: mallHonorPetHonor, CharacterBound: true},
			ExtraGood{Tab: tab, Codename: enterworld.SkinChangeScrollCodename, Price: 1, Currency: PaymentGold,
				HonorPrice: 1, CharacterBound: true},
			ExtraGood{Tab: tab, Codename: mallHonorTestAvatar, Price: 1, Currency: PaymentHonor})
	}
	return MallHonorPrices(goods)
}

/*
================
TestMallHonorPricesReadTheHonorShop
================
*/
func TestMallHonorPricesReadTheHonorShop(t *testing.T) {
	prices := mallHonorTestPrices()
	if got := prices[mallHonorTestCard]; got != (MallHonorPrice{Honor: mallHonorCardHonor}) {
		t.Fatalf("card = %+v, want honor alone", got)
	}
	if got := prices[mallHonorTestPet]; got != (MallHonorPrice{Honor: mallHonorPetHonor, Gold: mallHonorPetGold}) {
		t.Fatalf("pet = %+v, want honor and gold", got)
	}
	if _, ok := prices[enterworld.SkinChangeScrollCodename]; ok {
		t.Fatal("the skin scroll's rising price was relisted")
	}
	if _, ok := prices[mallHonorTestAvatar]; ok {
		t.Fatal("an unbound good was priced as an earned one")
	}
}

/*
================
TestRelistForHonorBringsBackOnlyWithheldEarnedGoods
================
*/
func TestRelistForHonorBringsBackOnlyWithheldEarnedGoods(t *testing.T) {
	card, pet, avatar := mallHonorTestRefs()
	address := func(slot uint8) MallAddress { return MallAddress{Group: 1, Shop: 2, Tab: 3, Slot: slot} }
	silk := func(slot uint8, contents ...Content) MallPackage {
		return MallPackage{MallAddress: address(slot), CurrencyMask: 22, Silk: 50, GiftSilk: 5, AllowsPoints: true,
			PurchaseLimit: 1, Contents: contents}
	}
	stillSold := silk(0, Content{Ref: card, Data: 1})
	pack := silk(1, Content{Ref: card, Data: mallHonorPackPieces})
	petScroll := silk(2, Content{Ref: pet})
	mixed := silk(3, Content{Ref: pet}, Content{Ref: avatar})
	rental := silk(4, Content{Ref: pet})
	rental.RentDays = 7
	loaded := []MallPackage{stillSold, pack, petScroll, mixed, rental}
	catalog := &MallCatalog{Offers: []MallPackage{stillSold}}
	moved := catalog.RelistForHonor(loaded, mallHonorTestPrices())
	if len(catalog.Offers) != 3 {
		t.Fatalf("offers = %+v, want the silk card, the card pack and the pet", catalog.Offers)
	}
	if catalog.Offers[0].Silk != stillSold.Silk || catalog.Offers[0].HonorPrice != 0 {
		t.Fatalf("a good the silk mall still sells was repriced: %+v", catalog.Offers[0])
	}
	got := catalog.Offers[1]
	if got.MallAddress != pack.MallAddress || got.HonorPrice != mallHonorPackPieces*mallHonorCardHonor || got.GoldPrice != 0 {
		t.Fatalf("card pack = %+v, want %d honor at its own address", got, mallHonorPackPieces*mallHonorCardHonor)
	}
	if got.Silk != 0 || got.GiftSilk != 0 || got.CurrencyMask != 0 || got.AllowsPoints {
		t.Fatalf("a relisted good still sells for silk: %+v", got)
	}
	if got := catalog.Offers[2]; got.HonorPrice != mallHonorPetHonor || got.GoldPrice != mallHonorPetGold {
		t.Fatalf("pet = %+v, want the Honor Shop's honor and gold", got)
	}
	if !moved[mallHonorTestCard] || !moved[mallHonorTestPet] || moved[mallHonorTestAvatar] || len(moved) != 2 {
		t.Fatalf("moved = %v, want the card and the pet", moved)
	}
	shares := MallHonorShares(catalog.Offers[1], mallHonorTestPrices())
	if len(shares) != 1 || shares[0] != (MallHonorShare{Codename: mallHonorTestCard, Honor: mallHonorPackPieces * mallHonorCardHonor}) {
		t.Fatalf("shares = %+v, want the pack's whole honor on the card", shares)
	}
}

/*
================
TestWithholdEarnedGoodsLeavesUnboundStock
================
*/
func TestWithholdEarnedGoodsLeavesUnboundStock(t *testing.T) {
	card, pet, _ := mallHonorTestRefs()
	const stableTab = 8
	c := &Catalog{Tabs: map[int32][]Offer{
		mallHonorTestHonorTab: {{Ref: card, CharacterBound: true}, {Ref: pet, CharacterBound: true}},
		stableTab:             {{Ref: pet}},
	}}
	removed := c.WithholdEarnedGoods(map[string]bool{mallHonorTestCard: true, mallHonorTestPet: true})
	if removed != 2 || len(c.Tabs[stableTab]) != 1 {
		t.Fatalf("removed %d, stable %+v: want both bound goods gone and the stable's own pet kept", removed, c.Tabs[stableTab])
	}
	if !c.Emptied(mallHonorTestHonorTab) || c.Emptied(stableTab) {
		t.Fatalf("emptied honor %v stable %v, want only the honor tab", c.Emptied(mallHonorTestHonorTab), c.Emptied(stableTab))
	}
}

/*
================
TestRelistForHonorLeavesOutAPackOverADailyCap

The review of #6253 found six eleven-packs of boosters relisted on a
two-a-day cap: no one could ever buy one. The single scroll comes back;
the pack stays withheld.
================
*/
func TestRelistForHonorLeavesOutAPackOverADailyCap(t *testing.T) {
	booster := &enterworld.ItemRef{RefObjID: 104, Codename: mallHonorTestBooster, TypeIDs: [4]int64{3, 3, 14, 1}}
	prices := MallHonorPrices([]ExtraGood{{Tab: "STORE_CH_HONOR_TAB2", Codename: mallHonorTestBooster,
		Price: honorBooster100Price, Currency: PaymentHonor, CharacterBound: true}})
	single := MallPackage{MallAddress: MallAddress{Slot: 0}, Contents: []Content{{Ref: booster, Data: 1}}}
	pack := MallPackage{MallAddress: MallAddress{Slot: 1}, Contents: []Content{{Ref: booster, Data: mallHonorPackPieces}}}
	catalog := &MallCatalog{}
	catalog.RelistForHonor([]MallPackage{single, pack}, prices)
	if len(catalog.Offers) != 1 || catalog.Offers[0].MallAddress != single.MallAddress {
		t.Fatalf("offers = %+v, want the single scroll alone", catalog.Offers)
	}
}
