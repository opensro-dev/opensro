/*
===========================================================================

public_rules_store.go - the rules of a shard's own store

A shard that runs its own store announces it itself, so unlike the other
rules these stay off the page while they are off (docs/features/
SHARD_STORE.md).

===========================================================================
*/
package main

import (
	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/market"
)

/*
================
storeRules
================
*/
func storeRules() []publicstats.Rule {
	return []publicstats.Rule{
		{Flag: commerce.EnvMallOverrides, On: mallOverridden(), Native: "The Item Mall sells the goods and prices the original client lists.", Now: "This shard sets its own Item Mall selection and prices. The Item Mall (F10) shows them; they stand where another rule on this page names a mall price.", Why: "A shard can choose what its Silk buys."},
		{Flag: commerce.EnvPaidSilk, On: commerce.PaidSilkFromEnv(), Native: "Silk is bought for the account; Bonus Silk is given.", Now: "Silk is only bought. All Silk players held before, and any given away since, is Bonus Silk. Bonus Silk buys the goods the Item Mall prices in it. Goods bought with either are bound, and the Market trades for gold only.", Why: "Nobody loses the Silk they had."},
		{Flag: enterworld.EnvStarterGifts, On: enterworld.StarterGiftsEnabled(), Native: "A new character starts with its race's equipment only.", Now: "A new character also starts with a Monkey pickup pet and 11 Reverse Return Scrolls, both bound to it.", Why: "Give new players what they need first, without Silk."},
		{Flag: action.EnvPickupPetsPermanent, On: action.PickupPetsPermanentFromEnv(), Native: "A pickup pet expires after 28 days and is renewed with a Clock.", Now: "Pickup pets never expire, those players already have included.", Why: "A pet is bought or earned once."},
		{Flag: market.EnvGoldOnly, On: market.FromEnv() && market.GoldOnlyFromEnv(), Native: "The original game has no account Market.", Now: "The Market trades for gold only. A Silk listing from before can be taken back.", Why: "Keep Silk out of trades between players."},
	}
}

/*
================
publishedStoreRules

The store rules that are on.
================
*/
func publishedStoreRules() []publicstats.Rule {
	var on []publicstats.Rule
	for _, rule := range storeRules() {
		if rule.On {
			on = append(on, rule)
		}
	}
	return on
}
