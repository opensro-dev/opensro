/*
===========================================================================

public_rules_mallprice.go - what a good the mall lists at silk costs here

Port-only, custom (owner 2026-12-12, commerce/mallhonorrule.go). With
SRO_HONOR_EARN_GOODS on the Item Mall sells for silk only the wardrobe,
the stall booths, cosmetic balloons, the global chat and, with
SRO_MALL_SILK_PETS on, pets and vehicles; every other good the wiring
lists at a silk price (the name-change, reset and equipment switch
scrolls) costs Activity Honor and gold at an ability pet's rate. A rules row that
quotes such a price asks here, so the guide never shows a silk price
the mall no longer takes.

===========================================================================
*/
package main

import (
	"fmt"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/item/commerce"
)

/*
================
mallPricing

The rate the mall converts silk goods at; the zero value converts
nothing (the switch off).
================
*/
type mallPricing struct {
	rate commerce.MallSilkRate
}

/*
================
mallPricingFromEnv

The mall's rate through the reader the catalogue uses
(action.MallRulesFromEnv): set only while the mall sells goods for
honor.
================
*/
func mallPricingFromEnv() mallPricing {
	rules, err := action.MallRulesFromEnv()
	if err != nil || len(rules.HonorPrices) == 0 {
		return mallPricing{}
	}
	return mallPricing{rate: rules.SilkRate}
}

/*
================
mallPricing.converts

Whether the mall moves its silk goods to honor and gold.
================
*/
func (p mallPricing) converts() bool {
	return p.rate.Hour > 0
}

/*
================
mallPricing.priceText

A good listed at silk, as the mall prices it: "690 silk", or its
Activity Honor and gold while the mall converts it.
================
*/
func (p mallPricing) priceText(silk uint32) string {
	honor, gold, ok := p.rate.Price(uint64(silk))
	if !ok {
		return fmt.Sprintf("%d silk", silk)
	}
	return fmt.Sprintf("%d Activity Honor and %s gold", honor, groupedGold(int64(gold)))
}

/*
================
silkPetsSold

Whether the mall lists silk copies of its pets: the switch, and the
honor and gold offers it copies (commerce/mallsilkpets.go).
================
*/
func silkPetsSold() bool {
	goods, err := commerce.HonorEarnGoodsFromEnv()
	return err == nil && len(goods) > 0 && commerce.SilkPetsEnabled()
}

/*
================
mallOverridden

Whether the operator's own prices are in force (commerce/malloverrides.go).
================
*/
func mallOverridden() bool {
	overrides, err := commerce.MallOverridesFromEnv()
	return err == nil && len(overrides) > 0
}
