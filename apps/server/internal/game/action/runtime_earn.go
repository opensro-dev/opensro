/*
===========================================================================

runtime_earn.go - the Runtime's wave 1 "Earn, Don't Buy" state

Port-only, custom. Split out of runtime.go (owner rule: a file over 800
lines splits by responsibility before it grows): the wave's switches the
composition root sets and the state they keep. Runtime embeds it, so
every field reads as the Runtime's own (rt.GachaEarnSources).

===========================================================================
*/
package action

import "opensro.online/server/internal/game/item/commerce"

/*
================
earnRules
================
*/
type earnRules struct {
	// GachaEarnSources pays bound Gacha Cards for a Styria win and a
	// flag capture (SRO_GACHA_EARN_SOURCES, gacha_earned.go).
	GachaEarnSources bool
	// EarnDropRows runs the wave's stone and rune drop rows
	// (SRO_EARN_DROP_ROWS, earn_drops.go).
	EarnDropRows bool
	// HonorSoxWithheld keeps the honor shops' sealed copies off every
	// shelf (commerce/honorsox.go). False is native.
	HonorSoxWithheld bool
	// HonorUtilityOffMall keeps the ability pets, rides and transports
	// the Honor Shop lists out of the mall (commerce/honorutility.go).
	// False is native.
	HonorUtilityOffMall bool
	// MallHonorPrices are the Honor Shop's prices of the earned goods
	// (commerce.MallHonorPrices): the mall lists the goods a switch
	// took off it again at these prices (mallhonor.go). Nil is native.
	MallHonorPrices map[string]commerce.MallHonorPrice
	// MallSilkRate prices the goods the mall still sells for silk that
	// the rule moves to honor and gold (commerce/mallhonorrule.go); the
	// zero value moves none.
	MallSilkRate commerce.MallSilkRate
	// earnCaps counts the matches' capped item grants per honor day
	// (earn_daily_caps.go); the zero value is ready.
	earnCaps earnDailyCaps

	// heldRewardsDueMs is the tick's next look for waiting match rewards
	// that fit (heldreward.go).
	heldRewardsDueMs int64
}
