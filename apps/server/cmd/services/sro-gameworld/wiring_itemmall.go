/*
===========================================================================

wiring_itemmall.go - the Item Mall's catalogue and its port-only goods

The mall lists the client's own packages (ConfigureMall reads them from
textdata) plus the port-only goods each switch adds: the authored extra
packages, the name change scroll, the stat and skill reset scrolls, the
equipment switch scrolls, and the Magic Cubes. This file gathers those
goods, picks the category layout and configures the mall once at boot;
newGameplayPlane calls it after the commerce catalogue.

===========================================================================
*/
package main

import (
	"fmt"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
)

/*
================
configureItemMall

The mall's goods and layout from the switches, then the catalogue. The
stat recall windows follow from what the mall lists.
================
*/
func configureItemMall(items *action.Runtime, textdataDir string, mallAuthority domain.MallAuthority, refs enterworld.ItemRefSource) error {
	// SRO_MALL_EXTRA_GOODS (port-only, not native): authored packages the
	// v1.150 mall does not list; "off" is the shipped mall (commerce/mallextra.go).
	mallExtra, err := commerce.MallExtraGoodsFromEnv()
	if err != nil {
		return err
	}
	if len(mallExtra) > 0 {
		log.Infof("mall: %d extra Item Mall goods from %s", len(mallExtra), commerce.EnvMallExtraGoods)
	}
	// SRO_NAME_CHANGE_SCROLL (port-only, not native, #1689): the mall
	// sells the name-change scroll and the action runtime serves its use.
	items.NameChangeScroll = action.NameChangeScrollFromEnv()
	if items.NameChangeScroll {
		mallExtra = append(mallExtra, commerce.MallExtraGood{
			Tab: action.NameChangeMallTab, Package: action.NameChangeMallPackage,
			Item: action.NameChangeScrollItem, Silk: action.NameChangePriceSilk,
		})
		log.Infof("mall: name change scroll listed at %d silk (%s, port-only, not native)", action.NameChangePriceSilk, action.EnvNameChangeScroll)
	}
	// The stat and skill reset scrolls (port-only, wiring_resetscrolls.go).
	mallExtra = append(mallExtra, applyResetScrolls(items, refs)...)
	// The equipment switch scrolls (port-only, wiring_equipswitch.go).
	mallExtra = append(mallExtra, applyEquipSwitchScrolls(items, refs)...)
	// The Magic Cubes (port-only, wiring_magiccube.go).
	mallExtra = append(mallExtra, applyMagicCubeMall(items, refs)...)
	// SRO_MALL_CATEGORIES (#3257, #3916): the later mall's categories,
	// HOT shop and goods badges are the v1.696 client's own layout and
	// stand unless the operator opts out with "off", which is the
	// shipped v1.150 mall (commerce/mallcategories.go).
	mallCategories, err := commerce.MallCategoriesFromEnv()
	if err != nil {
		return err
	}
	if !mallCategories {
		log.Infof("mall: shipped category layout (%s=off, operator opt-out)", commerce.EnvMallCategories)
	}
	// SRO_EARNED_SILK_TRADABLE (port-only, not native, #4133): the mall
	// purchase rule. On (the shipped default) a purchase paid wholly
	// from earned silk is tradable; off every mall purchase stays bound.
	items.MallEarnedTradable, err = action.EarnedSilkTradableFromEnv()
	if err != nil {
		return err
	}
	// SRO_PAID_SILK (port-only, custom): one balance (paidsilk.go).
	items.PaidSilk = commerce.PaidSilkFromEnv()
	if !items.MallEarnedTradable {
		log.Infof("mall: earned-silk purchases stay bound (%s=off, native)", action.EnvEarnedSilkTradable)
	}
	// SRO_MALL_P2W_SCROLLS_OFF (port-only, not native, owner 2026-11-28):
	// the damage and resurrection scrolls leave the mall
	// (commerce/mallp2wscrolls.go); off is the shipped mall.
	items.MallP2WScrollsOff, err = commerce.MallP2WScrollsOffFromEnv()
	if err != nil {
		return err
	}
	// SRO_MALL_POWER_ITEMS_OFF (port-only, custom, wave 1): the power and
	// growth goods leave the mall (commerce/mallpoweritems.go).
	items.MallPowerItemsOff, err = commerce.MallPowerItemsOffFromEnv()
	if err != nil {
		return err
	}
	// SRO_HONOR_EARN_GOODS (port-only, custom, wave 1): the ability pets,
	// rides and transports move to the Honor Shop (commerce/honorutility.go).
	items.HonorUtilityOffMall, err = commerce.HonorUtilityOffMallFromEnv()
	if err != nil {
		return err
	}
	// SRO_MALL_OVERRIDES (port-only, custom): the operator's own prices
	// (commerce/malloverrides.go).
	items.MallOverrides, err = commerce.MallOverridesFromEnv()
	if err != nil {
		return err
	}
	if err := items.ConfigureMall(textdataDir, mallAuthority, mallExtra, mallCategories); err != nil {
		return fmt.Errorf("mall catalogue: %w", err)
	}
	items.StatRecallWindows = commerce.StatRecallListed(mallExtra)
	return nil
}
