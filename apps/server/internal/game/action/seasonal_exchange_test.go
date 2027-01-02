/*
===========================================================================

seasonal_exchange_test.go - one click of a big token stack

The click plans its gifts together. These tests hold it to the walk that
planned them one at a time: the same count, the same rows.

===========================================================================
*/
package action

import (
	"math/rand"
	"reflect"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/progression"
)

const (
	exchangeWalkBags = 300
	exchangeWalkSeed = 20261230
	// The largest click seen when the world stopped for a second.
	exchangeBigStack = 679
	exchangeStackCap = 50
	// How many different gifts the walk draws from.
	exchangeWalkKinds = 3
)

/*
================
giftByGift

The reference: each gift planned with all those before it, up to the first
that does not fit.
================
*/
func giftByGift(rt *Runtime, ex *seasonalExchange, c *enterworld.Character, rolled []inventory.Item) (int, []enterworld.InventoryRow) {
	if _, _, err := rt.planQuestInventoryItems(c, nil, exchangeGrant(rolled[:1])); err != nil {
		return 0, nil
	}
	var rows []enterworld.InventoryRow
	for count := 1; count <= len(rolled); count++ {
		planned, _, err := rt.planQuestInventoryItems(c, ex.spend(count), exchangeGrant(rolled[:count]))
		if err != nil {
			return count - 1, rows
		}
		rows = planned
	}
	return len(rolled), rows
}

/*
================
exchangeWalkBag

A bag with its token stacks between potion rows, and a few free places.
================
*/
func exchangeWalkBag(c *enterworld.Character, random *rand.Rand) int {
	potion := halloweenTestItems()["ITEM_ETC_HP_SPOTION_01"]
	c.MissionInventory = nil
	tokens, free := 0, random.Intn(4)
	for slot := int64(inventory.EquipmentSlotEnd); slot < int64(inventory.BagEnd(c))-int64(free); slot++ {
		if random.Intn(5) == 0 {
			count := 1 + random.Intn(exchangeStackCap)
			tokens += count
			c.MissionInventory = append(c.MissionInventory, halloweenBoxRow(slot, int64(count)))
			continue
		}
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
			Slot: slot, RefObjID: potion.RefObjID, Codename: potion.Codename,
			TypeFlags: potion.TypeFlags(), StackCount: exchangeStackCap,
		})
	}
	return tokens
}

/*
================
TestExchangeStopsWhereTheGiftByGiftWalkStops
================
*/
func TestExchangeStopsWhereTheGiftByGiftWalkStops(t *testing.T) {
	random := rand.New(rand.NewSource(exchangeWalkSeed))
	c := testCharacter()
	rt := sookChristmasRuntime(t, c, true)
	ex := rt.sookChristmasExchange()
	table := ex.gifts()
	partial := 0
	for bag := range exchangeWalkBags {
		tokens := exchangeWalkBag(c, random)
		if tokens == 0 {
			continue
		}
		rolled := make([]inventory.Item, tokens)
		for i := range rolled {
			gift, err := rt.exchangeGiftItem(table[random.Intn(exchangeWalkKinds)], false)
			if err != nil {
				t.Fatal(err)
			}
			rolled[i] = gift
		}
		want, wantRows := giftByGift(rt, ex, c, rolled)
		got := rt.fittingGifts(ex, c, rolled)
		if got != want {
			t.Fatalf("bag %d: %d of %d gifts, the walk gives %d", bag, got, tokens, want)
		}
		if want == 0 {
			continue
		}
		rows, _, err := rt.planQuestInventoryItems(c, ex.spend(got), exchangeGrant(rolled[:got]))
		if err != nil || !reflect.DeepEqual(rows, wantRows) {
			t.Fatalf("bag %d: other rows than the walk: %v", bag, err)
		}
		if want < tokens {
			partial++
		}
	}
	if partial == 0 {
		t.Fatal("no bag ran full, so the search was never tested")
	}
}

/*
================
TestExchangeGrantOpensARowAtTheFullCount

One plain gift more than an item count holds is a second row, never a
count that starts again from zero.
================
*/
func TestExchangeGrantOpensARowAtTheFullCount(t *testing.T) {
	const most = 65535
	grant := exchangeGrant([]inventory.Item{{Codename: "A", Quantity: most}, {Codename: "A", Quantity: 1}, {Codename: "A", Quantity: 1}})
	if len(grant) != 2 || grant[0].Quantity != most || grant[1].Quantity != 2 {
		t.Fatal(grant)
	}
}

/*
================
BenchmarkExchangeBigStack

The planning of one 679-box click, which runs under the store's write lock.
================
*/
func BenchmarkExchangeBigStack(b *testing.B) {
	c := testCharacter()
	rt := sookChristmasRuntime(b, c, true)
	c.MissionInventory = []enterworld.InventoryRow{halloweenBoxRow(20, exchangeBigStack)}
	if bagCount(c, progression.SoOkChristmasBoxCodename) != exchangeBigStack {
		b.Fatal("boxes")
	}
	ex := rt.sookChristmasExchange()
	b.ReportAllocs()
	for b.Loop() {
		if _, _, _, given, err := rt.planExchangeGifts(ex, c, exchangeBigStack, 0); err != nil || len(given) == 0 {
			b.Fatal(len(given), err)
		}
	}
}
