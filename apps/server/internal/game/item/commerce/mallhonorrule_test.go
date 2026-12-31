/*
===========================================================================

mallhonorrule_test.go - what the Item Mall still sells for silk

Port-only, custom (owner 2026-12-12, mallhonorrule.go). The wardrobe, a
stall booth and the global chat stay on silk; a good the Honor Shop
prices moves at that price, anything else at the ability pet's rate; a
rental, a mixed package the Honor Shop does not price and a shard
without the rate cannot leak power items onto Silk; and a rate-priced package's honor
is its one item's share.

===========================================================================
*/
package commerce

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// The rule's fixture: a gold sink hour, a potion's silk price and the
// honor and milli-hours of gold that silk converts to (28*15/88 rounded
// up; 28*2000/88).
const (
	mallRuleTestHour       = 21_000_000
	mallRuleTestSilk       = 28
	mallRuleTestHonor      = 5
	mallRuleTestMilliHours = 636
)

/*
================
mallRuleTestRef
================
*/
func mallRuleTestRef(id uint32, codename string, typeIDs [4]int64) *enterworld.ItemRef {
	return &enterworld.ItemRef{RefObjID: id, Codename: codename, TypeIDs: typeIDs}
}

/*
================
mallRuleTestPackage

A silk package at slot of the fixture's tab.
================
*/
func mallRuleTestPackage(slot uint8, contents ...Content) MallPackage {
	return MallPackage{MallAddress: MallAddress{Group: 1, Shop: 2, Tab: 3, Slot: slot}, CurrencyMask: 22,
		Silk: mallRuleTestSilk, GiftSilk: 2, AllowsPoints: true, Contents: contents}
}

/*
================
TestConvertForHonorKeepsTheWardrobeOnSilk
================
*/
func TestConvertForHonorKeepsTheWardrobeOnSilk(t *testing.T) {
	_, _, avatar := mallHonorTestRefs()
	if !wire.IsAvatarBandTid(avatar.TypeFlags()) {
		t.Fatalf("fixture avatar type %04x is no avatar garment", avatar.TypeFlags())
	}
	booth := mallRuleTestRef(201, silkBoothPrefix+"TEST", [4]int64{3, 3, 13, 1})
	chat := mallRuleTestRef(202, silkGlobalChatting, [4]int64{3, 3, 13, 2})
	kept := []MallPackage{
		mallRuleTestPackage(0, Content{Ref: avatar}),
		mallRuleTestPackage(1, Content{Ref: booth}),
		mallRuleTestPackage(2, Content{Ref: chat, Data: mallHonorPackPieces}),
	}
	catalog := &MallCatalog{Offers: append([]MallPackage(nil), kept...)}
	moved := catalog.ConvertForHonor(mallHonorTestPrices(), MallSilkRate{Hour: mallRuleTestHour})
	if len(moved) != 0 {
		t.Fatalf("moved %v, want the wardrobe, the booth and the chat kept", moved)
	}
	for i, offer := range catalog.Offers {
		if offer.HonorPrice != 0 || offer.Silk != kept[i].Silk {
			t.Fatalf("offer %d = %+v, want its silk price", i, offer)
		}
	}
}

/*
================
TestConvertForHonorMovesTheRest
================
*/
func TestConvertForHonorMovesTheRest(t *testing.T) {
	card, _, _ := mallHonorTestRefs()
	potion := mallRuleTestRef(203, "ITEM_MALL_TEST_POTION", [4]int64{3, 3, 2, 1})
	catalog := &MallCatalog{Offers: []MallPackage{
		mallRuleTestPackage(0, Content{Ref: potion, Data: mallHonorPackPieces}),
		mallRuleTestPackage(1, Content{Ref: card, Data: mallHonorPackPieces}),
	}}
	moved := catalog.ConvertForHonor(mallHonorTestPrices(), MallSilkRate{Hour: mallRuleTestHour})
	rated := catalog.Offers[0]
	wantGold := goldSinkPrice(mallRuleTestHour, mallRuleTestMilliHours)
	if rated.HonorPrice != mallRuleTestHonor || rated.GoldPrice != wantGold {
		t.Fatalf("potion = %d honor %d gold, want %d and %d (the ability pet's rate)", rated.HonorPrice, rated.GoldPrice,
			mallRuleTestHonor, wantGold)
	}
	if rated.Silk != 0 || rated.GiftSilk != 0 || rated.CurrencyMask != 0 || rated.AllowsPoints {
		t.Fatalf("a moved good still sells for silk: %+v", rated)
	}
	if got := catalog.Offers[1]; got.HonorPrice != mallHonorPackPieces*mallHonorCardHonor || got.GoldPrice != 0 {
		t.Fatalf("card pack = %+v, want the Honor Shop's own price per piece", got)
	}
	if !moved["ITEM_MALL_TEST_POTION"] || !moved[mallHonorTestCard] || len(moved) != 2 {
		t.Fatalf("moved = %v, want the potion and the card", moved)
	}
	shares := MallHonorShares(rated, mallHonorTestPrices())
	if len(shares) != 1 || shares[0] != (MallHonorShare{Codename: "ITEM_MALL_TEST_POTION", Honor: mallRuleTestHonor}) {
		t.Fatalf("shares = %+v, want the potion's whole honor as its one share", shares)
	}
}

/*
================
TestOnlyCosmeticBalloonsStayOnSilk
================
*/
func TestOnlyCosmeticBalloonsStayOnSilk(t *testing.T) {
	ref := mallRuleTestRef(204, "ITEM_MALL_BALLOON_A_EDENP_DMG_UP", [4]int64{3, 3, 13, 1})
	for _, cosmetic := range []bool{false, true} {
		catalog := MallCatalog{Offers: []MallPackage{mallRuleTestPackage(0, Content{Ref: ref})}}
		catalog.ConvertForHonor(mallHonorTestPrices(), MallSilkRate{Hour: mallRuleTestHour, CosmeticBalloons: cosmetic})
		if len(catalog.Offers) != 1 || (catalog.Offers[0].Silk > 0) != cosmetic {
			t.Fatalf("cosmetic=%t: %+v", cosmetic, catalog.Offers)
		}
	}
}

/*
================
TestConvertForHonorWithholdsUnsafePackages
================
*/
func TestConvertForHonorWithholdsUnsafePackages(t *testing.T) {
	_, pet, _ := mallHonorTestRefs()
	potion := mallRuleTestRef(203, "ITEM_MALL_TEST_POTION", [4]int64{3, 3, 2, 1})
	rental := mallRuleTestPackage(0, Content{Ref: potion})
	rental.RentDays = 7
	mixed := mallRuleTestPackage(1, Content{Ref: potion}, Content{Ref: pet})
	unread := mallRuleTestPackage(2, Content{})
	catalog := &MallCatalog{Offers: []MallPackage{rental, mixed, unread}}
	if moved := catalog.ConvertForHonor(mallHonorTestPrices(), MallSilkRate{Hour: mallRuleTestHour}); len(moved) != 0 || len(catalog.Offers) != 0 {
		t.Fatalf("unsafe packages: moved %v, listed %v", moved, catalog.Offers)
	}
	catalog = &MallCatalog{Offers: []MallPackage{mallRuleTestPackage(0, Content{Ref: potion})}}
	if moved := catalog.ConvertForHonor(mallHonorTestPrices(), MallSilkRate{}); len(moved) != 0 || len(catalog.Offers) != 0 {
		t.Fatalf("moved %v without a rate, want nothing", moved)
	}
	card, _, _ := mallHonorTestRefs()
	card.Codename = mallHonorTestBooster
	catalog = &MallCatalog{Offers: []MallPackage{mallRuleTestPackage(0, Content{Ref: card, Data: 11})}}
	if moved := catalog.ConvertForHonor(map[string]MallHonorPrice{mallHonorTestBooster: {Honor: honorBooster100Price}}, MallSilkRate{Hour: mallRuleTestHour}); len(moved) != 0 || len(catalog.Offers) != 0 {
		t.Fatal("over-cap card pack fell back to the Silk rate")
	}
}
