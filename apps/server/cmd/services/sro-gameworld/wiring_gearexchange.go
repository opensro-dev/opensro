/*
===========================================================================

wiring_gearexchange.go - the gear exchange and its gold reading

Port-only, custom (SRO_GEAR_EXCHANGE): with the flag on, the protector
traders swap clothing and jewelry for gold (action/gearexchange.go) at a price
that follows the economy service's snapshots (game/gearexchange). Off (the
default) the traders offer nothing. A malformed SRO_GEAR_EXCHANGE_PRICE
stops the boot while the flag is on.

===========================================================================
*/
package main

import (
	"os"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/gearexchange"
	"opensro.online/server/internal/platform/economy"
)

/*
================
wireGearExchange

A nil economy (SRO_ECONOMY_SNAPSHOT_HOURS=0) leaves the fixed base price:
there is no reading of the shard's gold to follow. With snapshots on, the
traders offer nothing until the first one is taken.
================
*/
func wireGearExchange(items *action.Runtime, readings *economy.Service) error {
	if !gearexchange.Enabled(os.Getenv(gearexchange.Env)) {
		return nil
	}
	pricing, err := gearexchange.ParsePricing(os.Getenv(gearexchange.EnvPrice))
	if err != nil {
		return err
	}
	items.GearExchange, items.GearExchangePricing = true, pricing
	log.Infof("gear exchange ON (%s, port-only, not native): Star fee %d gold until %d accounts are active, then %d%% of their median gold within %d..%d; no seal %d%%, jewelry %d%%",
		gearexchange.Env, pricing.Base, pricing.Accounts, pricing.SharePercent, pricing.Min, pricing.Max, pricing.NormalPercent, pricing.JewelryPercent)
	if readings == nil {
		log.Warnf("gear exchange: the economy snapshots are off (%s=0); the fee stays at its base", economy.EnvSnapshotHours)
		return nil
	}
	items.GearExchangeHoldings = func() (gearexchange.Holdings, bool) {
		median, accounts, taken := readings.ActiveGold()
		return gearexchange.Holdings{Accounts: accounts, MedianGold: median}, taken
	}
	return nil
}
