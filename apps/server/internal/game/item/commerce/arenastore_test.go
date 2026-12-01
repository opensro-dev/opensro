/*
===========================================================================

arenastore_test.go - the Battle Arena coin store's goods and tabs

===========================================================================
*/
package commerce

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// arenaStoreGoodsPerTab is thirty packages per race (refshopgoods_150).
const arenaStoreGoodsPerTab = 30

/*
================
arenaStoreCatalog

The tree's catalogue with goods applied. The degree 10-11 goods' items
exist only in a tree built with the arena's item import, so without it
the test skips.
================
*/
func arenaStoreCatalog(t *testing.T, goods []ExtraGood) *Catalog {
	t.Helper()
	clientdata.RequireGameDataImport(t, "battle-arena-items")
	dir := gamedatatest.TextdataDir(t)
	c, err := LoadWithExtraGoods(dir, enterworld.NewTextdataItems(dir), goods)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

/*
================
TestArenaStoreGoodsAreTheLaterStoreAtGoldPlusCoins
================
*/
func TestArenaStoreGoodsAreTheLaterStoreAtGoldPlusCoins(t *testing.T) {
	goods := ArenaStoreLaterGoods()
	if len(goods) != 2*arenaStoreGoodsPerTab {
		t.Fatalf("%d goods, want %d", len(goods), 2*arenaStoreGoodsPerTab)
	}
	perTab := map[string]int{}
	for _, good := range goods {
		perTab[good.Tab]++
		if good.Currency != PaymentGold || good.Price == 0 || good.ArenaCoinPrice == 0 {
			t.Fatalf("%+v is not a gold-plus-coin offer", good)
		}
	}
	for _, tab := range battlearena.StoreTabs {
		if perTab[tab.Name] != arenaStoreGoodsPerTab {
			t.Fatalf("tab %s lists %d goods, want %d", tab.Name, perTab[tab.Name], arenaStoreGoodsPerTab)
		}
	}
	// The v1.696 price rows: slot 0 is the degree 9 ring (92 coins), the
	// dearest is the rare degree 11 B set necklace (977 coins).
	if goods[0].Codename != "ITEM_CH_RING_09_A_RARE" || goods[0].Price != 4800000 || goods[0].ArenaCoinPrice != 92 {
		t.Fatalf("slot 0 is %+v", goods[0])
	}
	last := goods[arenaStoreGoodsPerTab-1]
	if last.Codename != "ITEM_CH_NECKLACE_11_SET_B_RARE" || last.Price != 30900000 || last.ArenaCoinPrice != 977 {
		t.Fatalf("slot 29 is %+v", last)
	}
}

/*
================
TestArenaStoreFollowsTheSwitch
================
*/
func TestArenaStoreFollowsTheSwitch(t *testing.T) {
	t.Setenv(battlearena.Env, "")
	if goods := ArenaStoreGoodsFromEnv(); goods != nil {
		t.Fatalf("off: %d goods, want the native stock (none)", len(goods))
	}
	t.Setenv(battlearena.Env, "on")
	if goods := ArenaStoreGoodsFromEnv(); len(goods) != len(arenaStoreListing) {
		t.Fatalf("on: %d goods, want the listing's %d", len(goods), len(arenaStoreListing))
	}
}

/*
================
TestArenaStoreShipsEmpty

The rewards are the owner's to decide (#3910): the shipped listing
sells nothing, while the later client's stock stays the reference.
================
*/
func TestArenaStoreShipsEmpty(t *testing.T) {
	t.Setenv(battlearena.Env, "on")
	if goods := ArenaStoreGoodsFromEnv(); len(goods) != 0 {
		t.Fatalf("the shipped arena store lists %d goods, want none", len(goods))
	}
	if goods := ArenaStoreLaterGoods(); len(goods) != 2*arenaStoreGoodsPerTab {
		t.Fatalf("the later stock holds %d goods, want %d", len(goods), 2*arenaStoreGoodsPerTab)
	}
}

/*
================
TestArenaStoreTabsStandAboveTheAuthoredTabsInSlotOrder
================
*/
func TestArenaStoreTabsStandAboveTheAuthoredTabsInSlotOrder(t *testing.T) {
	native := arenaStoreCatalog(t, nil)
	authoredMax := native.maxTabID()
	c := arenaStoreCatalog(t, ArenaStoreLaterGoods())
	for index, tab := range battlearena.StoreTabs {
		id, known := c.tabIDs[tab.Name]
		if !known || id != authoredMax+tab.Offset {
			t.Fatalf("tab %s has id %d (known %t), want %d", tab.Name, id, known, authoredMax+tab.Offset)
		}
		offers := c.Tabs[id]
		if len(offers) != arenaStoreGoodsPerTab {
			t.Fatalf("tab %s stocks %d offers", tab.Name, len(offers))
		}
		for slot, offer := range offers {
			if int(offer.Slot) != slot || offer.ArenaCoinPrice == 0 || offer.Currency != PaymentGold {
				t.Fatalf("tab %d slot %d: %+v", index, slot, offer)
			}
		}
	}
	// Off, the shipped catalogue knows neither tab.
	for _, tab := range battlearena.StoreTabs {
		if _, known := native.tabIDs[tab.Name]; known {
			t.Fatalf("the shipped catalogue authors %s", tab.Name)
		}
	}
}

/*
================
TestArenaStoreTabsLeaveTheJanganTabsWhereTheRosterPutsThem
================
*/
func TestArenaStoreTabsLeaveTheJanganTabsWhereTheRosterPutsThem(t *testing.T) {
	jangan := janganAlchemyTabGoods(false)
	if len(jangan) == 0 {
		t.Skip("no Jangan alchemy goods")
	}
	native := arenaStoreCatalog(t, nil)
	authoredMax := native.maxTabID()
	c := arenaStoreCatalog(t, append(append([]ExtraGood(nil), jangan...), ArenaStoreLaterGoods()...))
	if id := c.tabIDs[janganElixirsTab]; id != authoredMax+1 {
		t.Fatalf("with the arena store on, the Jangan elixirs tab is %d, want %d", id, authoredMax+1)
	}
	for _, tab := range battlearena.StoreTabs {
		if id := c.tabIDs[tab.Name]; id != authoredMax+tab.Offset {
			t.Fatalf("with the Jangan tabs on, %s is %d, want %d", tab.Name, id, authoredMax+tab.Offset)
		}
	}
}

/*
================
TestArenaStoreRefusesAnAuthoredTab
================
*/
func TestArenaStoreRefusesAnAuthoredTab(t *testing.T) {
	c := &Catalog{Tabs: map[int32][]Offer{}, tabIDs: map[string]int32{battlearena.StoreTabs[0].Name: 7}}
	if err := c.registerArenaStoreTabs(10); err == nil {
		t.Fatal("an authored arena tab was overwritten")
	}
	c = &Catalog{Tabs: map[int32][]Offer{}, tabIDs: map[string]int32{"STORE_OTHER": 10 + battlearena.StoreTabs[0].Offset}}
	if err := c.registerArenaStoreTabs(10); err == nil {
		t.Fatal("a taken tab id was reused")
	}
}

/*
================
TestAnEmptiedArenaListingStocksNothing

The listing is the store's one owner: emptied, the catalogue loads
exactly the shipped stock and neither store tab sells.
================
*/
func TestAnEmptiedArenaListingStocksNothing(t *testing.T) {
	if goods := arenaStoreGoodsOf(nil); len(goods) != 0 {
		t.Fatalf("an empty listing made %d goods", len(goods))
	}
	native := arenaStoreCatalog(t, nil)
	c := arenaStoreCatalog(t, arenaStoreGoodsOf(nil))
	if len(c.Tabs) != len(native.Tabs) {
		t.Fatalf("an empty listing changed the catalogue: %d tabs, want %d", len(c.Tabs), len(native.Tabs))
	}
	for _, tab := range battlearena.StoreTabs {
		if offers := c.TabOffers(tab.Name); len(offers) != 0 {
			t.Fatalf("tab %s sells %d offers from an empty listing", tab.Name, len(offers))
		}
	}
}
