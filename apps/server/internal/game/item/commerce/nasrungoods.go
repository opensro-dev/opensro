/*
===========================================================================

nasrungoods.go - the Devil's Spirit goods, priced in Activity Honor

Port-only, not native. The goods were earned with a per-character token
balance and spent here (#3456 step 3b); the #5860 fold (owner
2026-12-07) removed that balance whole: unique kills now pay Activity
Honor (game/nasrun/tokens.go) and these goods price in PaymentHonor, the
one port-only reward currency. A new currency needs a recorded owner
decision on its issue.

v1.150 has no token item and no token shop. The closest native shape is
the Training Camp honor shop, so the goods are offers priced in
PaymentHonor on the second tab of every town's honor shop
(STORE_*_HONOR_TAB2) — the tab whose authored stock is a single package
(inferred placement; recorded on #3456).

The owner's prices (2026-11-16, #3456, unchanged by the fold): the
Spirit 60 honor, Sabakun's jewel 20, and the extension gear at the
awakening upkeep, "10 honor or 5,000,000 gold for 7 days": the gear is
listed twice, once in each. Only goods whose use is built are listed:
the jewel since Nasrun alchemy (step 3c, item/alchemy/nasrun.go), the
gear since its use (slice 4, action/spiritextend.go), so the shop never
sells an item that does nothing. The A grade Spirits are the plain,
yellow and blue rows; the _UNIQUE pair is the S grade and is not sold.

Wave 1 (spec "Character binding": every Honor Shop item is bound): the
Spirits and the jewel bought here are CharacterBound, so an alt cannot
buy them and trade them to a main; the copies uniques drop keep their
native tradability. The gear needs no mark: its row is not tradable.

The goods list while the Nasrun switches are on AND Activity Honor runs
(SRO_ACTIVITY_HONOR): an honor price nothing could pay would be a dead
shop, so the listing rides the currency's own switch.

===========================================================================
*/
package commerce

import (
	"os"

	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/nasrun"
)

// The owner's prices in Activity Honor: a Spirit and Sabakun's jewel.
const (
	nasrunSpiritHonorPrice = 60
	nasrunJewelHonorPrice  = 20

	// The awakening upkeep for seven days, the extension gear's price.
	nasrunGearHonorPrice = 10
	nasrunGearGoldPrice  = 5_000_000
)

// nasrunGear is the extension gear (scripts/content/nasrun_import.py).
const nasrunGear = "ITEM_MALL_NASRUN_EXTENSION"

// nasrunJewel is Sabakun's jewel (scripts/content/nasrun_import.py).
const nasrunJewel = "ITEM_ETC_NASRUN_ARCHEMY_UPGRADE_STONE"

// nasrunShopTabs are the honor shops' second tabs, one per town.
var nasrunShopTabs = []string{
	"STORE_CH_HONOR_TAB2",
	"STORE_WC_HONOR_TAB2",
	"STORE_KT_HONOR_TAB2",
	"STORE_EU_HONOR_TAB2",
	"STORE_CA_HONOR_TAB2",
}

// nasrunSpirits are the A grade Spirits (scripts/content/nasrun_import.py).
var nasrunSpirits = []string{
	"ITEM_MALL_AVATAR_M_NASRUN",
	"ITEM_MALL_AVATAR_W_NASRUN",
	"ITEM_MALL_AVATAR_M_NASRUN_YELLOW",
	"ITEM_MALL_AVATAR_W_NASRUN_YELLOW",
	"ITEM_MALL_AVATAR_M_NASRUN_BLUE",
	"ITEM_MALL_AVATAR_W_NASRUN_BLUE",
}

/*
================
NasrunGoods

The Devil's Spirit goods: every A grade Spirit, Sabakun's jewel and
the extension gear on every honor shop's second tab, priced in Activity
Honor, and the gear again for gold.
================
*/
func NasrunGoods() []ExtraGood {
	var goods []ExtraGood
	for _, tab := range nasrunShopTabs {
		for _, spirit := range nasrunSpirits {
			goods = append(goods, ExtraGood{Tab: tab, Codename: spirit, Price: nasrunSpiritHonorPrice, Currency: PaymentHonor,
				CharacterBound: true})
		}
		goods = append(goods, ExtraGood{Tab: tab, Codename: nasrunJewel, Price: nasrunJewelHonorPrice, Currency: PaymentHonor,
			CharacterBound: true},
			ExtraGood{Tab: tab, Codename: nasrunGear, Price: nasrunGearHonorPrice, Currency: PaymentHonor},
			ExtraGood{Tab: tab, Codename: nasrunGear, Price: nasrunGearGoldPrice, Currency: PaymentGold})
	}
	return goods
}

/*
================
NasrunGoodsFromEnv

NasrunGoods while the Nasrun switches are on and Activity Honor runs,
else nil (the native stock).
================
*/
func NasrunGoodsFromEnv() []ExtraGood {
	if !nasrun.UniqueDropsEnabled(os.Getenv) {
		return nil
	}
	if !honor.Enabled(os.Getenv(honor.EnvEnabled)) {
		return nil
	}
	return NasrunGoods()
}
