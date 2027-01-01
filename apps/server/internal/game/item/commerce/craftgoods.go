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

With SRO_FORTRESS_SIEGE_ENGINES (#4982) the shops of the fortress war sell
what the catapult and the battering ram take, at the later client's prices:
the official the two recipe scrolls, the guild shop the five materials. The
later client also takes 1,000 of a coin this game does not have for a
material; only the gold price is sold.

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

	// The siege goods' prices (scripts/content/siege_engine_recipes.py
	// stages the items).
	siegeRecipePrice   = 500_000
	siegeMaterialPrice = 20_000
)

// craftStoneTabs are the later client's tabs that sell the stone. Hotan's
// keeper has one tab for each people.
var craftStoneTabs = []string{
	"STORE_CH_ACCESSORY_TAB3",
	"STORE_EU_ACCESSORY_TAB3",
	"STORE_KT_ACCESSORY_TAB3",
	"STORE_KT_ACCESSORY_EU_TAB3",
}

// What the siege engines take, and the later client's tabs that sell it.
// Constantinople's official has no such tab here, and Hotan's comes with its
// fortress (SRO_FORT_HOTAN).
var (
	siegeRecipeTab      = []string{"STORE_CH_OFFICIAL_TAB1"}
	hotanSiegeRecipeTab = []string{"STORE_KT_OFFICIAL_TAB1"}
	siegeRecipeGoods    = []string{"ITEM_MK_RC_FORTRESS_CATAPULT", "ITEM_MK_RC_FORTRESS_BATTERING"}
	siegeMaterialTabs   = []string{"STORE_CH_GUILD_TAB3", "STORE_EU_GUILD_TAB3", "STORE_KT_GUILD_TAB3"}
	siegeMaterials      = []string{"ITEM_ETC_MK_MATERIAL_FIRESTONE", "ITEM_ETC_MK_MATERIAL_BLOCK",
		"ITEM_ETC_MK_MATERIAL_CHAIN", "ITEM_ETC_MK_MATERIAL_ROPE", "ITEM_ETC_MK_MATERIAL_HAMMER"}
)

/*
================
CraftGoodsFromEnv

Nil while the settings are off (the native stock).
================
*/
func CraftGoodsFromEnv() ([]ExtraGood, error) {
	recipes, err := alchemy.CraftSourcesFromEnv()
	if err != nil {
		return nil, err
	}
	var goods []ExtraGood
	if recipes.SocketStones {
		goods = append(goods, onTabs(craftStoneTabs, craftStoneCodename, craftStonePrice)...)
	}
	if recipes.JobEquipment {
		goods = append(goods, onTabs(craftStoneTabs, dismantlerCodename, dismantlerPrice)...)
	}
	if recipes.SiegeEngines {
		goods = append(goods, siegeGoods()...)
	}
	return goods, nil
}

/*
================
siegeGoods
================
*/
func siegeGoods() []ExtraGood {
	var goods []ExtraGood
	for _, codename := range siegeRecipeGoods {
		goods = append(goods, onTabs(siegeRecipeTab, codename, siegeRecipePrice)...)
		hotan := onTabs(hotanSiegeRecipeTab, codename, siegeRecipePrice)
		hotan[0].IfTab = true
		goods = append(goods, hotan...)
	}
	for _, codename := range siegeMaterials {
		goods = append(goods, onTabs(siegeMaterialTabs, codename, siegeMaterialPrice)...)
	}
	return goods
}

/*
================
onTabs
================
*/
func onTabs(tabs []string, codename string, price uint64) []ExtraGood {
	goods := make([]ExtraGood, 0, len(tabs))
	for _, tab := range tabs {
		goods = append(goods, ExtraGood{Tab: tab, Codename: codename, Price: price})
	}
	return goods
}
