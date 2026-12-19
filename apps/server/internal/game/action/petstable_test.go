/*
===========================================================================
petstable_test.go - town stock bands and unsealed, blue-free pet purchases.
===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestPetStableStockAndPurchase
================
*/
func TestPetStableStockAndPurchase(t *testing.T) {
	if len(petStableGoods()) != 54 {
		t.Fatal("missing town stock")
	}
	for _, shop := range petStableBands() {
		checkStableBand(t, shop)
	}
}

/*
================
checkStableBand

Try every pet item against one stable, including forged offers.
================
*/
func checkStableBand(t *testing.T, shop petStableBand) {
	for _, d := range companion.D.Gear {
		for _, g := range d.Items {
			checkStableItem(t, shop, g, d.Degree)
		}
	}
}

/*
================
checkStableItem

Drive the actual purchase and reject extra seal or affix data.
================
*/
func checkStableItem(t *testing.T, shop petStableBand, g companion.GearItem, degree int) {
	rt, c := merchantFixture(t)
	rt.AttackPetExpansion = true
	ref := &enterworld.ItemRef{RefObjID: g.ID, Codename: g.Codename, Name: g.Name, TypeIDs: [4]int64{3, 3, 9, 0}, NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 1})}
	rt.deps.ItemReferences().(staticItemSource)[g.Codename] = ref
	offer := commerce.Offer{Slot: 3, Ref: ref, Price: 1, Currency: commerce.PaymentGold, Stack: 1, Contents: []commerce.Content{{Ref: ref, Stack: 1}}}
	rt.NpcRoster[0].NpcTalkStoreGroups[0].Tabs[0].TabID = shop.id
	rt.Commerce.Tabs[shop.id] = []commerce.Offer{offer}
	want := degree >= shop.first && degree <= shop.last
	if petStableOffer(shop.id, offer) != want {
		t.Fatalf("wrong degree band %s D%d", shop.tab, degree)
	}
	trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeShopBuy, NpcGID: 17, ShopSlot: 3, Quantity: 1})
	item, bought := bagItem(c, g.Codename)
	if bought != want || bought && len(item.MagicOptions) != 0 {
		t.Fatalf("purchase %s D%d bought=%v", shop.tab, degree, bought)
	}
	offer.Contents[0].Magic = []uint64{companion.EncodeAffix(84, 5)}
	if petStableOffer(shop.id, offer) {
		t.Fatal("stable admitted rolled blues")
	}
	offer.Contents[0].Magic = nil
	ref.RefObjID += 10
	if petStableOffer(shop.id, offer) {
		t.Fatal("stable admitted sealed gear")
	}
}

/*
================
TestHotanStableD10Price
================
*/
func TestHotanStableD10Price(t *testing.T) {
	const price = 500000
	const pieces = 3
	count := 0
	for _, offer := range petStableGoods() {
		if offer.Price != price {
			continue
		}
		if offer.Tab != "STORE_KT_STABLE_TAB3" {
			t.Fatalf("unexpected D10 offer in %s", offer.Tab)
		}
		count++
	}
	if count != pieces {
		t.Fatalf("got %d D10 offers, want %d", count, pieces)
	}
}
