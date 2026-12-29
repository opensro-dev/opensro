/*
===========================================================================

craftgoods.go - the Artisan's Magic Stone at the shops that teach recipes

Port-only, later-native (v1.696, #4575), with SRO_CRAFTING. Every recipe
needs the stone, and the later client's accessory shops in Jangan, Hotan and
Constantinople, whose keepers also teach the recipes, sell it for gold on
the tab that holds the alchemy goods.

===========================================================================
*/
package commerce

import "opensro.online/server/internal/game/item/alchemy"

const (
	// The stone and its price in the later client's shop tables
	// (scripts/content/craft_recipes_import.py stages the item).
	craftStoneCodename = "ITEM_ETC_MK_MATERIAL_01"
	craftStonePrice    = 10_000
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

Nil while crafting is off (the native stock).
================
*/
func CraftGoodsFromEnv() ([]ExtraGood, error) {
	on, err := alchemy.CraftingFromEnv()
	if err != nil || !on {
		return nil, err
	}
	goods := make([]ExtraGood, 0, len(craftStoneTabs))
	for _, tab := range craftStoneTabs {
		goods = append(goods, ExtraGood{Tab: tab, Codename: craftStoneCodename, Price: craftStonePrice})
	}
	return goods, nil
}
