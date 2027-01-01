/*
===========================================================================

townxlpotions.go - X-Large potions at every town herbalist that lacks them

Port-only, not native (owner, 2026-12-03; Jangan precedent #2771). Each
v1.150 town sells its own potion sizes: Jangan and Constantinople stock
the two smallest HP and MP potions, Donwhang and Samarkand the next pair,
and the X-Large pair sells only at Hotan's herbalist (STORE_KT_POTION_TAB1),
at 900 gold each (refpricepolicyofitem). While SRO_TOWN_XL_POTIONS is on -
the default - the same two rows join every other town's potion tab at
Hotan's price, as extra goods (extragoods.go), so quotes, the purchase
limit and selling back follow the authored path. Hotan's tab is left
alone (it already stocks the pair). Jangan's tab also gains the large
universal pill, which the other towns but Constantinople stock, at their
price of 150 gold. "off" restores the shipped v1.150
shops exactly. This setting replaces SRO_JANGAN_XL_POTIONS, which covered
Jangan alone.

===========================================================================
*/
package commerce

// EnvTownXLPotions names the switch: "on" (the default) or "off".
const EnvTownXLPotions = "SRO_TOWN_XL_POTIONS"

// townXLPotionTabs are the herbalist tabs that lack X-Large HP/MP potions
// in the shipped v1.150 stock. Hotan (STORE_KT_POTION_TAB1) is omitted.
var townXLPotionTabs = []string{
	"STORE_CH_POTION_TAB1", // Jangan
	"STORE_WC_POTION_TAB1", // Donwhang
	"STORE_EU_POTION_TAB1", // Constantinople
	"STORE_CA_POTION_TAB1", // Samarkand
}

// townXLPotionPrice is the X-Large potions' native price: Hotan's
// price-policy rows charge 900 for both packages.
const townXLPotionPrice = 900

// janganPillTab is Jangan's herbalist, whose native stock ends at the medium
// universal pill; largePillPrice is the large one's native price elsewhere.
const (
	janganPillTab  = "STORE_CH_POTION_TAB1"
	largePill      = "ITEM_ETC_CURE_ALL_03"
	largePillPrice = 150
)

/*
================
TownXLPotionsFromEnv

The switch alone: unset or on is the owner's default-on; anything else
but an off value is a boot error naming the setting.
================
*/
func TownXLPotionsFromEnv() (bool, error) {
	return switchFromEnv(EnvTownXLPotions, true)
}

/*
================
TownXLPotionGoodsFromEnv

The X-Large pair as extra goods on every herbalist tab that lacks them,
and Jangan's large pill, while the switch is on; nil while off (the native shops). Callers append
these to the extra-goods list wherever the shard's catalogue is loaded.
================
*/
func TownXLPotionGoodsFromEnv() ([]ExtraGood, error) {
	on, err := TownXLPotionsFromEnv()
	if err != nil || !on {
		return nil, err
	}
	goods := make([]ExtraGood, 0, len(townXLPotionTabs)*2+1)
	for _, tab := range townXLPotionTabs {
		goods = append(goods,
			ExtraGood{Tab: tab, Codename: "ITEM_ETC_HP_POTION_05", Price: townXLPotionPrice},
			ExtraGood{Tab: tab, Codename: "ITEM_ETC_MP_POTION_05", Price: townXLPotionPrice},
		)
	}
	return append(goods, ExtraGood{Tab: janganPillTab, Codename: largePill, Price: largePillPrice}), nil
}
