/*
===========================================================================

arenastore.go - the Battle Arena coin store's goods

Port-only, not native to v1.150 (#3910), on with SRO_BATTLE_ARENA; off
ships the v1.150 stock exactly. The v1.150 client has no Battle Arena,
no arena coin and no arena store; the later client authors all three,
and the v1.188 server sells the store at the arena exchanger.

The goods are the v1.696 client's refshopgoods rows on
STORE_BATTLE_ARENA_CH_TAB1 / _EU_TAB1 (refshopgoods_150.txt): thirty
degree 9-11 rings, earrings and necklaces per race, each a one-item
package (refscrapofpackageitem) sold at its authored slot. Every
package carries two refpricepolicyofitem rows, gold (device 1) and the
arena coin (device 1024), and the original charges both: the v1.188
server's quote collects a price for every device bit the package
authors, and its payment check then requires each one (gold
short 0x180F, coin short 0x184D). So each good is the gold price with
the coin price as its second row, the shape the guild and honor
stores already use.

The two tabs are not in the shipped tables: registerArenaStoreTabs
gives them ids above every authored tab (battlearena.StoreTabs'
offsets), the ids the roster gives the exchanger's store groups.

===========================================================================
*/
package commerce

import (
	"fmt"

	"opensro.online/server/internal/game/world/battlearena"
)

/*
================
arenaStoreGood

One store row: its tab, the package's item, and its gold and coin
prices. Rows of a tab stand in its authored slot order (refshopgoods'
slot column, 0-29).
================
*/
type arenaStoreGood struct {
	tab   string
	item  string
	gold  uint64
	coins uint64
}

const (
	chineseTab  = battlearena.ChineseTabName
	europeanTab = battlearena.EuropeanTabName
)

// arenaStoreListing is the one owner of what the arena store lists. It
// ships empty: the rewards the store sells are the project owner's to
// decide (#3910), so the exchanger keeps its talk rows and both tabs,
// which list nothing. Filling it from arenaStoreLaterStock (or any
// other rows) stocks the store and changes nothing else. One caution
// for that fill: the reference stock's degree 10 and 11 rows stand
// outside the goods switch (SRO_ABOVE_DEGREE9_GOODS_OFF) that keeps
// degree 10+ goods off every other shelf while the cap is 90, so a
// fill under that posture must leave those rows out, as the shops do.
var arenaStoreListing []arenaStoreGood

// arenaStoreLaterStock is the v1.696 client's stock exactly, every
// refshopgoods row of both tabs with its refpricepolicyofitem prices
// (device 1 gold, device 1024 coins), the degree-9 Seal of Sun goods
// included (WithholdGoods leaves this store's tabs alone): the
// reference a listing is filled from, and the stock the store's
// payment and tab rules are tested with.
var arenaStoreLaterStock = []arenaStoreGood{
	{chineseTab, "ITEM_CH_RING_09_A_RARE", 4800000, 92},
	{chineseTab, "ITEM_CH_RING_09_B_RARE", 5700000, 137},
	{chineseTab, "ITEM_CH_RING_09_C_RARE", 6600000, 186},
	{chineseTab, "ITEM_CH_RING_10_A_RARE", 7500000, 216},
	{chineseTab, "ITEM_CH_RING_10_B_RARE", 8400000, 273},
	{chineseTab, "ITEM_CH_RING_10_C_RARE", 10200000, 335},
	{chineseTab, "ITEM_CH_RING_11_SET_A", 11100000, 345},
	{chineseTab, "ITEM_CH_RING_11_SET_B", 12300000, 391},
	{chineseTab, "ITEM_CH_RING_11_SET_A_RARE", 20100000, 531},
	{chineseTab, "ITEM_CH_RING_11_SET_B_RARE", 21900000, 761},
	{chineseTab, "ITEM_CH_EARRING_09_A_RARE", 5400000, 103},
	{chineseTab, "ITEM_CH_EARRING_09_B_RARE", 6300000, 152},
	{chineseTab, "ITEM_CH_EARRING_09_C_RARE", 7200000, 207},
	{chineseTab, "ITEM_CH_EARRING_10_A_RARE", 8100000, 238},
	{chineseTab, "ITEM_CH_EARRING_10_B_RARE", 9300000, 300},
	{chineseTab, "ITEM_CH_EARRING_10_C_RARE", 11100000, 368},
	{chineseTab, "ITEM_CH_EARRING_11_SET_A", 12300000, 379},
	{chineseTab, "ITEM_CH_EARRING_11_SET_B", 13500000, 429},
	{chineseTab, "ITEM_CH_EARRING_11_SET_A_RARE", 21900000, 583},
	{chineseTab, "ITEM_CH_EARRING_11_SET_B_RARE", 24000000, 835},
	{chineseTab, "ITEM_CH_NECKLACE_09_A_RARE", 6600000, 122},
	{chineseTab, "ITEM_CH_NECKLACE_09_B_RARE", 7500000, 181},
	{chineseTab, "ITEM_CH_NECKLACE_09_C_RARE", 8700000, 245},
	{chineseTab, "ITEM_CH_NECKLACE_10_A_RARE", 9600000, 278},
	{chineseTab, "ITEM_CH_NECKLACE_10_B_RARE", 10800000, 352},
	{chineseTab, "ITEM_CH_NECKLACE_10_C_RARE", 12900000, 430},
	{chineseTab, "ITEM_CH_NECKLACE_11_SET_A", 15600000, 444},
	{chineseTab, "ITEM_CH_NECKLACE_11_SET_B", 17100000, 503},
	{chineseTab, "ITEM_CH_NECKLACE_11_SET_A_RARE", 28200000, 683},
	{chineseTab, "ITEM_CH_NECKLACE_11_SET_B_RARE", 30900000, 977},
	{europeanTab, "ITEM_EU_RING_09_A_RARE", 4800000, 92},
	{europeanTab, "ITEM_EU_RING_09_B_RARE", 5700000, 137},
	{europeanTab, "ITEM_EU_RING_09_C_RARE", 6600000, 186},
	{europeanTab, "ITEM_EU_RING_10_A_RARE", 7500000, 216},
	{europeanTab, "ITEM_EU_RING_10_B_RARE", 8400000, 273},
	{europeanTab, "ITEM_EU_RING_10_C_RARE", 10200000, 335},
	{europeanTab, "ITEM_EU_RING_11_SET_A", 11100000, 345},
	{europeanTab, "ITEM_EU_RING_11_SET_B", 12300000, 391},
	{europeanTab, "ITEM_EU_RING_11_SET_A_RARE", 20100000, 531},
	{europeanTab, "ITEM_EU_RING_11_SET_B_RARE", 21900000, 761},
	{europeanTab, "ITEM_EU_EARRING_09_A_RARE", 5400000, 103},
	{europeanTab, "ITEM_EU_EARRING_09_B_RARE", 6300000, 152},
	{europeanTab, "ITEM_EU_EARRING_09_C_RARE", 7200000, 207},
	{europeanTab, "ITEM_EU_EARRING_10_A_RARE", 8100000, 238},
	{europeanTab, "ITEM_EU_EARRING_10_B_RARE", 9300000, 300},
	{europeanTab, "ITEM_EU_EARRING_10_C_RARE", 11100000, 368},
	{europeanTab, "ITEM_EU_EARRING_11_SET_A", 12300000, 379},
	{europeanTab, "ITEM_EU_EARRING_11_SET_B", 13500000, 429},
	{europeanTab, "ITEM_EU_EARRING_11_SET_A_RARE", 21900000, 583},
	{europeanTab, "ITEM_EU_EARRING_11_SET_B_RARE", 24000000, 835},
	{europeanTab, "ITEM_EU_NECKLACE_09_A_RARE", 6600000, 122},
	{europeanTab, "ITEM_EU_NECKLACE_09_B_RARE", 7500000, 181},
	{europeanTab, "ITEM_EU_NECKLACE_09_C_RARE", 8700000, 245},
	{europeanTab, "ITEM_EU_NECKLACE_10_A_RARE", 9600000, 278},
	{europeanTab, "ITEM_EU_NECKLACE_10_B_RARE", 10800000, 352},
	{europeanTab, "ITEM_EU_NECKLACE_10_C_RARE", 12900000, 430},
	{europeanTab, "ITEM_EU_NECKLACE_11_SET_A", 15600000, 444},
	{europeanTab, "ITEM_EU_NECKLACE_11_SET_B", 17100000, 503},
	{europeanTab, "ITEM_EU_NECKLACE_11_SET_A_RARE", 28200000, 683},
	{europeanTab, "ITEM_EU_NECKLACE_11_SET_B_RARE", 30900000, 977},
}

/*
================
ArenaStoreGoods

The listing's goods: each item for its gold price with the coin price
as the second row, in listing order.
================
*/
func ArenaStoreGoods() []ExtraGood {
	return arenaStoreGoodsOf(arenaStoreListing)
}

/*
================
ArenaStoreLaterGoods

The v1.696 client's stock as goods, in its slot order: tooling and
tests stock the store's tabs with it (the shipped listing is empty).
================
*/
func ArenaStoreLaterGoods() []ExtraGood {
	return arenaStoreGoodsOf(arenaStoreLaterStock)
}

/*
================
arenaStoreGoodsOf
================
*/
func arenaStoreGoodsOf(listing []arenaStoreGood) []ExtraGood {
	var goods []ExtraGood
	for _, good := range listing {
		goods = append(goods, ExtraGood{Tab: good.tab, Codename: good.item, Price: good.gold,
			Currency: PaymentGold, ArenaCoinPrice: good.coins})
	}
	return goods
}

/*
================
ArenaStoreGoodsFromEnv

ArenaStoreGoods while SRO_BATTLE_ARENA is on, else nil (the native
stock).
================
*/
func ArenaStoreGoodsFromEnv() []ExtraGood {
	if !battlearena.Enabled() {
		return nil
	}
	return ArenaStoreGoods()
}

/*
================
hasArenaStoreGoods

Whether goods name one of the store's tabs, so the catalogue must
register them before stocking.
================
*/
func hasArenaStoreGoods(goods []ExtraGood) bool {
	for _, good := range goods {
		for _, tab := range battlearena.StoreTabs {
			if good.Tab == tab.Name {
				return true
			}
		}
	}
	return false
}

/*
================
arenaStoreTabIDs

The ids the catalogue gave the arena store's tabs; none while the
store is not stocked.
================
*/
func (c *Catalog) arenaStoreTabIDs() map[int32]bool {
	ids := map[int32]bool{}
	for _, tab := range battlearena.StoreTabs {
		if id, known := c.tabIDs[tab.Name]; known {
			ids[id] = true
		}
	}
	return ids
}

/*
================
maxTabID

The largest tab id the catalogue knows.
================
*/
func (c *Catalog) maxTabID() int32 {
	var maxID int32
	for _, id := range c.tabIDs {
		if id > maxID {
			maxID = id
		}
	}
	return maxID
}

/*
================
registerArenaStoreTabs

Gives the catalogue the store's two tabs at authoredMax plus each
tab's offset (the roster derives the same ids). A tables tree that
already authors a tab by that name, or an id already taken, refuses:
the store would then sell beside goods it does not own.
================
*/
func (c *Catalog) registerArenaStoreTabs(authoredMax int32) error {
	taken := map[int32]string{}
	for name, id := range c.tabIDs {
		taken[id] = name
	}
	for _, tab := range battlearena.StoreTabs {
		if _, authored := c.tabIDs[tab.Name]; authored {
			return fmt.Errorf("%s: shop tab %s is already authored", battlearena.Env, tab.Name)
		}
		id := authoredMax + tab.Offset
		if owner, used := taken[id]; used {
			return fmt.Errorf("%s: shop tab id %d of %s is taken by %s", battlearena.Env, id, tab.Name, owner)
		}
		c.tabIDs[tab.Name] = id
		taken[id] = tab.Name
	}
	return nil
}
