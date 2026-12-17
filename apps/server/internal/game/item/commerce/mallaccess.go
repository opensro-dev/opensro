/*
===========================================================================

mallaccess.go - farming supplies and winter wardrobe prices

===========================================================================
*/
package commerce

import (
	"strings"

	"opensro.online/server/internal/game/wardrobe"
)

// Changing the package identity rejects a confirmation left open across
// a currency change. The native package numbers occupy the low bits.
const accessPackageMask uint32 = 1 << 30

/*
================
PriceAccessGoods
================
*/
func (c *MallCatalog) PriceAccessGoods() {
	// The beta collection keeps its prices when the smith is reopened.
	winterCollection := wardrobe.Cosmetic() || StyleShopEnabled()
	for i := range c.Offers {
		p := &c.Offers[i]
		if !singleKind(*p) || p.RentDays != 0 {
			continue
		}
		code := p.Contents[0].Ref.Codename
		switch code {
		case "ITEM_MALL_PREMIUM_GLOBAL_SILVERTIME", "ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME",
			"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS", "ITEM_MALL_EXPERT_PACKAGE_SERVICE_GLOBAL":
			p.PremiumFamily = true
		}
		if returnScroll(code) {
			// Keep the native Silk package. Reject old Honor confirmations.
			p.PackageID ^= accessPackageMask
			p.Travel = true
			continue
		}
		if price := winterPrice(code, winterCollection); price != 0 && p.Count == 0 {
			p.Prestige = true
			p.HonorPrice, p.GoldPrice = price, 0
			p.Silk, p.GiftSilk, p.CurrencyMask, p.AllowsPoints = 0, 0, 0, false
			p.PurchaseLimit = 1
		} else if p.HonorPrice == 0 {
			continue
		} else if price, days, count := timedSilkPrice(code); price != 0 && p.Count == count {
			p.StarterSilk = code == freePickup
			p.Silk, p.EarnedDays, p.CurrencyMask, p.PurchaseLimit = price, days, 2, 1
			p.HonorPrice, p.GoldPrice = 0, 0
		} else if p.GoldPrice > 0 && farmingSupply(code, p.Count) {
			if code == "ITEM_MALL_WAREHOUSE_ADDITION" {
				p.SecondHonor = p.HonorPrice
			}
			p.AccountSupply = p.AccountSupplyEligible()
			p.HonorPrice = 0
		} else {
			continue
		}
		p.PackageID ^= accessPackageMask
	}
}

/*
================
timedSilkPrice
================
*/
func timedSilkPrice(code string) (uint32, uint8, uint16) {
	switch code {
	case freePickup:
		return 100, 28, 0
	case "ITEM_COS_P_EXTENSION":
		return 50, 28, 0
	}
	return 0, 0, 0
}

/*
================
farmingSupply
================
*/
func farmingSupply(code string, count uint16) bool {
	if code == "ITEM_MALL_INVENTORY_ADDITION" || code == "ITEM_MALL_WAREHOUSE_ADDITION" {
		return count == 0
	}
	return AccountSupplyPack(code, count)
}

/*
================
AccountSupplyPack

Port-only, custom. The only packs eligible for gold-paid account use.
================
*/
func AccountSupplyPack(code string, count uint16) bool {
	return count > 0 && count == AccountSupplySize(code)
}

/*
================
AccountSupplySize
================
*/
func AccountSupplySize(code string) uint16 {
	switch code {
	case "ITEM_MALL_BOLT", "ITEM_MALL_QUIVER":
		return 10000
	case "ITEM_MALL_REPAIR_HAMMER":
		return 11

	case "ITEM_MALL_HP_SUPERSET_2_BAG", "ITEM_MALL_HP_SUPERSET_3_BAG", "ITEM_MALL_HP_SUPERSET_4_BAG", "ITEM_MALL_HP_SUPERSET_5_BAG",
		"ITEM_MALL_MP_SUPERSET_2_BAG", "ITEM_MALL_MP_SUPERSET_3_BAG", "ITEM_MALL_MP_SUPERSET_4_BAG", "ITEM_MALL_MP_SUPERSET_5_BAG":
		return 1000
	}
	return 0
}

/*
================
winterPrice
================
*/
func winterPrice(code string, winterCollection bool) uint64 {
	if code == "ITEM_COS_P_WINTER_SNOWMAN_SCROLL" {
		return 60
	}
	if !winterCollection {
		return 0
	}
	switch strings.Replace(code, "_AVATAR_W_", "_AVATAR_M_", 1) {
	case "ITEM_ORIGIN_AVATAR_M_WINTERWRAITH_HAT":
		return 60
	case "ITEM_ORIGIN_AVATAR_M_WINTERWRAITH_ATTACH":
		return 120
	case "ITEM_ORIGIN_AVATAR_M_WINTERWRAITH":
		return 200
	}
	return 0
}

/*
================
returnScroll
================
*/
func returnScroll(code string) bool {
	return code == "ITEM_MALL_RETURN_SCROLL_HIGH_SPEED" || code == "ITEM_MALL_REVERSE_RETURN_SCROLL"
}

/*
================
AccountSupplyEligible

The same grant can have multiple rows of one item. Reject mixed bundles.
================
*/
func (p MallPackage) AccountSupplyEligible() bool {
	return p.RentDays == 0 && p.GoldPrice > 0 && singleKind(p) && AccountSupplyPack(p.Contents[0].Ref.Codename, p.Count)
}
