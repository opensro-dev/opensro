/*
===========================================================================

public_rules_mallprice_test.go - the rules quote the mall's own prices

===========================================================================
*/
package main

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/commerce"
)

// mallPriceTestHour is the gold sink hour the shard prices at.
const mallPriceTestHour = "21000000"

/*
================
statResetNow

The stat reset row's words at the environment's settings.
================
*/
func statResetNow(t *testing.T) string {
	t.Helper()
	for _, rule := range progressionRules(nil) {
		if rule.Flag == commerce.EnvStatResetScroll {
			return rule.Now
		}
	}
	t.Fatal("no stat reset row")
	return ""
}

/*
================
TestPublicRulesQuoteTheMallsHonorPrice

While the mall sells goods for honor, a scroll the wiring lists at silk
is quoted at the honor and gold the mall converts it to (the same
MallSilkRate.Price), never at its silk price; with the switch off it is
quoted in silk.
================
*/
func TestPublicRulesQuoteTheMallsHonorPrice(t *testing.T) {
	scroll := commerce.ResetScrolls[commerce.StatReset]
	t.Setenv(scroll.Env, "on")
	t.Setenv(commerce.EnvHonorEarnGoods, "off")
	silk := statResetNow(t)
	if !strings.Contains(silk, mallPricing{}.priceText(scroll.Silk)) || strings.Contains(silk, "Activity Honor") {
		t.Fatalf("switch off: %q, want the silk price", silk)
	}
	t.Setenv(honor.EnvEnabled, "on")
	t.Setenv(commerce.EnvShopGoldSinks, mallPriceTestHour)
	t.Setenv(commerce.EnvHonorEarnGoods, "on")
	pricing := mallPricingFromEnv()
	if !pricing.converts() {
		t.Fatal("the mall converts nothing with the honor goods on")
	}
	honorPoints, gold, ok := pricing.rate.Price(uint64(scroll.Silk))
	if !ok || honorPoints == 0 || gold == 0 {
		t.Fatalf("rate price %d honor %d gold %t, want both", honorPoints, gold, ok)
	}
	converted := statResetNow(t)
	if !strings.Contains(converted, pricing.priceText(scroll.Silk)) || strings.Contains(converted, " silk") {
		t.Fatalf("switch on: %q, want %q and no silk", converted, pricing.priceText(scroll.Silk))
	}
}
