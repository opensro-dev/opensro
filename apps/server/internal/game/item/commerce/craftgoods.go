/*
===========================================================================

craftgoods.go - the crafting goods at the accessory shops

Port-only, later-native (v1.696, #4575), with SRO_CRAFTING. Every recipe
needs the stone, and the later client's accessory shops in Jangan, Hotan and
Constantinople, whose keepers also teach the recipes, sell it for gold on
the tab that holds the alchemy goods.

With SRO_JOB_EQUIPMENT the same tabs sell the Stone of Dismantling, which
turns a hunter's or thief's piece back into Shining Stones, at the price its
own item row gives. The later client's Item Mall had it; here it costs gold
(port choice).

===========================================================================
*/
package commerce

import "opensro.online/server/internal/game/item/alchemy"

const (
	// The stone and its price in the later client's shop tables
	// (scripts/content/craft_recipes_import.py stages the item).
	craftStoneCodename = "ITEM_ETC_MK_MATERIAL_01"
	craftStonePrice    = 10_000

	// The Stone of Dismantling (scripts/content/job_equipment_import.py).
	dismantlerCodename = "ITEM_ETC_TRADE_MATERIAL_DESTROYSTONE"
	dismantlerPrice    = 3_000_000
)

// craftStoneTabs are the later client's tabs that sell the stone. Hotan's
// keeper has one tab for each people.
var craftStoneTabs = []string{
	"STORE_CH_ACCESSORY_TAB3",
	"STORE_EU_ACCESSORY_TAB3",
	"STORE_KT_ACCESSORY_TAB3",
	"STORE_KT_ACCESSORY_EU_TAB3",
}

/*
================
CraftGoodsFromEnv

Nil while both settings are off (the native stock).
================
*/
func CraftGoodsFromEnv() ([]ExtraGood, error) {
	recipes, err := alchemy.CraftSourcesFromEnv()
	if err != nil {
		return nil, err
	}
	var goods []ExtraGood
	if recipes.SocketStones {
		goods = append(goods, onCraftTabs(craftStoneCodename, craftStonePrice)...)
	}
	if recipes.JobEquipment {
		goods = append(goods, onCraftTabs(dismantlerCodename, dismantlerPrice)...)
	}
	return goods, nil
}

/*
================
onCraftTabs
================
*/
func onCraftTabs(codename string, price uint64) []ExtraGood {
	goods := make([]ExtraGood, 0, len(craftStoneTabs))
	for _, tab := range craftStoneTabs {
		goods = append(goods, ExtraGood{Tab: tab, Codename: codename, Price: price})
	}
	return goods
}
