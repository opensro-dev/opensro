/*
===========================================================================

arenastore_test.go - buying from the Battle Arena store with arena coins

Port-only, not native to v1.150 (#3910). A coin-priced package costs its
gold and its coins together; a short coin count refuses with the native
0x4D (0x184D) and moves nothing; the coins leave the bag's stacks lowest
slot first, and an emptied stack is reported to the client.

===========================================================================
*/
package action

import (
	"encoding/json"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
)

// The test store package: 60 gold and 92 coins (the degree 9 ring's
// coin price).
const (
	arenaTestGold  = 60
	arenaTestCoins = 92
	arenaCoinRefID = 27465
)

/*
================
arenaStoreFixture

The merchant fixture with its one offer priced in gold and coins, the
coin known to the item source, and bag coin stacks at the given slots.
================
*/
func arenaStoreFixture(t *testing.T, stacks map[int64]int64) (*Runtime, *enterworld.Character) {
	t.Helper()
	c := testCharacter()
	items := testItems()
	items[battlearena.CoinCodename] = &enterworld.ItemRef{RefObjID: arenaCoinRefID, Codename: battlearena.CoinCodename,
		TypeIDs: [4]int64{3, 3, 5, 1}, NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": arenaCoinMaxStack})}
	rt, _ := newTestRuntime(c, items)
	spawn := simulation.SeedWorldState(c).Spawn
	rt.NpcSpawn.Enabled = true
	rt.NpcRoster = []simulation.NpcDef{{ObjectID: 17, RefObjID: 100, TalkFlags: simulation.NpcTalkFlagShop, AuthoredSpawn: true,
		Spawn: spawn, NpcTalkStoreGroups: []simulation.NpcTalkStoreGroup{{StoreGroupID: 100, Tabs: []simulation.NpcTalkStoreTab{{TabID: 1}}}}}}
	rt.Selected.Set(testDivision, c.Name, 17)
	rt.Selected.OpenFunction(testDivision, c.Name, 17)
	rt.Commerce = &commerce.Catalog{Tabs: map[int32][]commerce.Offer{1: {{Slot: 2, Ref: items["ITEM_ETC_HP_POTION_01"], Price: 60, Stack: 50}}}}
	offer := rt.Commerce.Tabs[1][0]
	offer.Price, offer.Currency, offer.ArenaCoinPrice, offer.Stack = arenaTestGold, commerce.PaymentGold, arenaTestCoins, 1
	rt.Commerce.Tabs[1][0] = offer
	gold := int64(1000)
	c.Gold = &gold
	c.MissionInventory = nil
	for slot, count := range stacks {
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: slot, RefObjID: arenaCoinRefID,
			Codename: battlearena.CoinCodename, TypeFlags: wire.PackTypeFlags(3, 3, 5, 1), StackCount: count})
	}
	return rt, c
}

/*
================
arenaBagCoins
================
*/
func arenaBagCoins(c *enterworld.Character) map[int64]int64 {
	coins := map[int64]int64{}
	for _, row := range c.MissionInventory {
		if row.Codename == battlearena.CoinCodename {
			coins[row.Slot] = row.StackCount
		}
	}
	return coins
}

/*
================
arenaBuy
================
*/
func arenaBuy() wire.ItemMoveRequest {
	return wire.ItemMoveRequest{MovementType: wire.MoveTypeShopBuy, NpcGID: 17, ShopTab: 0, ShopSlot: 2, Quantity: 1}
}

/*
================
TestArenaCoinsShortRefusesWithTheNativeCode
================
*/
func TestArenaCoinsShortRefusesWithTheNativeCode(t *testing.T) {
	rt, c := arenaStoreFixture(t, map[int64]int64{14: 50, 15: 41})
	res := trade(t, rt, c, arenaBuy())
	if len(res.Frames) != 1 || len(res.Frames[0].Payload) != 2 || res.Frames[0].Payload[0] != 2 ||
		res.Frames[0].Payload[1] != wire.ErrCodeNotEnoughArenaCoin {
		t.Fatalf("91 coins for a 92-coin package: %+v, want the 0x4D refusal", res.Frames)
	}
	coins := arenaBagCoins(c)
	if goldOf(c) != 1000 || len(c.MissionInventory) != 2 || coins[14] != 50 || coins[15] != 41 {
		t.Fatalf("a refused buy moved state: gold=%d bag=%v", goldOf(c), coins)
	}
}

/*
================
TestArenaCoinsPayWithTheGoldLowestStackFirst
================
*/
func TestArenaCoinsPayWithTheGoldLowestStackFirst(t *testing.T) {
	rt, c := arenaStoreFixture(t, map[int64]int64{30: 60, 14: 40})
	res := trade(t, rt, c, arenaBuy())
	coins := arenaBagCoins(c)
	if goldOf(c) != 1000-arenaTestGold {
		t.Fatalf("gold %d, want %d (both rows are charged)", goldOf(c), 1000-arenaTestGold)
	}
	if _, held := coins[14]; held || coins[30] != 8 {
		t.Fatalf("coins after the buy %v, want slot 14 spent and 8 left at 30", coins)
	}
	if len(c.MissionInventory) != 2 {
		t.Fatalf("bag rows %d, want the package and the coin remainder", len(c.MissionInventory))
	}
	var removed []uint8
	for _, frame := range res.Frames {
		if frame.Opcode != opShopInventory {
			continue
		}
		var p struct {
			Removed []uint8 `json:"removed"`
		}
		if err := json.Unmarshal(frame.Payload, &p); err != nil {
			t.Fatal(err)
		}
		removed = p.Removed
	}
	if len(removed) != 1 || removed[0] != 14 {
		t.Fatalf("shop inventory removed %v, want [14]", removed)
	}
}

/*
================
TestArenaCoinsPayAPriceAboveOneStack

A price past one stack's 200 (the degree 10 Sun ring's 335) is taken
from several stacks, lowest slot first; owning more than a stack holds
is fine.
================
*/
func TestArenaCoinsPayAPriceAboveOneStack(t *testing.T) {
	const price = 335
	rt, c := arenaStoreFixture(t, map[int64]int64{14: arenaCoinMaxStack, 15: arenaCoinMaxStack, 16: 50})
	rt.Commerce.Tabs[1][0].ArenaCoinPrice = price
	trade(t, rt, c, arenaBuy())
	coins := arenaBagCoins(c)
	if goldOf(c) != 1000-arenaTestGold {
		t.Fatalf("gold %d, want %d", goldOf(c), 1000-arenaTestGold)
	}
	if _, held := coins[14]; held || coins[15] != 2*arenaCoinMaxStack-price || coins[16] != 50 {
		t.Fatalf("coins after a %d-coin buy %v, want slot 14 spent, %d at 15 and 50 at 16", price, coins,
			2*arenaCoinMaxStack-price)
	}
}

/*
================
TestArenaCoinsAreNotSpentWhenTheBagIsFull

The goods take their slots before the coins leave: a bag with no room
refuses even though the price would empty a coin stack.
================
*/
func TestArenaCoinsAreNotSpentWhenTheBagIsFull(t *testing.T) {
	stacks := map[int64]int64{}
	for slot := int64(13); slot < int64(domain.DefaultInventorySize); slot++ {
		stacks[slot] = 1
	}
	stacks[13] = arenaTestCoins
	rt, c := arenaStoreFixture(t, stacks)
	trade(t, rt, c, arenaBuy())
	if goldOf(c) != 1000 || arenaBagCoins(c)[13] != arenaTestCoins {
		t.Fatalf("a full bag paid: gold=%d coins at 13=%d", goldOf(c), arenaBagCoins(c)[13])
	}
}

/*
================
TestArenaOffersTravelApartFromTheStock
================
*/
func TestArenaOffersTravelApartFromTheStock(t *testing.T) {
	rt, c := arenaStoreFixture(t, nil)
	plain := rt.Commerce.Tabs[1][0]
	plain.Slot, plain.ArenaCoinPrice = 3, 0
	rt.Commerce.Tabs[1] = append(rt.Commerce.Tabs[1], plain)
	var p shopProjection
	if err := json.Unmarshal(rt.shopCatalog(testDivision, c, 17).Payload, &p); err != nil {
		t.Fatal(err)
	}
	if len(p.Offers) != 1 || p.Offers[0].Slot != 3 || len(p.Offers[0].Prices) != 0 {
		t.Fatalf("offers = %+v, want the gold offer alone", p.Offers)
	}
	if len(p.ArenaOffers) != 1 || p.ArenaOffers[0].Slot != 2 {
		t.Fatalf("arenaOffers = %+v, want the coin offer alone", p.ArenaOffers)
	}
	prices := p.ArenaOffers[0].Prices
	if len(prices) != 2 || prices[0].Currency != commerce.PaymentGold || prices[0].Amount != "60" ||
		prices[1].Currency != commerce.PaymentArenaCoin || prices[1].Amount != "92" {
		t.Fatalf("arena prices = %+v, want gold 60 then coins 92", prices)
	}
}
