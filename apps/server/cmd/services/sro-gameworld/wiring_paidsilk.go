/*
===========================================================================

wiring_paidsilk.go - free and paid Silk apart at the start (port-only, custom)

===========================================================================
*/
package main

import (
	"fmt"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/item/commerce"
)

// errNoBonusPrices is SRO_PAID_SILK without a mall file that prices goods in
// Bonus Silk.
var errNoBonusPrices = fmt.Errorf("%s needs %s to price goods in bonusSilk", commerce.EnvPaidSilk, commerce.EnvMallOverrides)

/*
================
usePaidSilk

Sets the wallets to SRO_PAID_SILK before anybody can enter. A store that
cannot follow it stops the start: free Silk would buy what must be paid for.
So does a mall that takes no Bonus Silk: what players hold would buy nothing.
================
*/
func usePaidSilk(on bool, prices commerce.MallOverrides, authority *store.Store) error {
	if on && !prices.TakeBonusSilk() {
		return errNoBonusPrices
	}
	wallets, moved, err := authority.UsePaidSilk(on)
	if err != nil {
		return err
	}
	if on {
		log.Infof("mall: paid Silk stands apart (%s=on, port-only); moved %d free Silk to Bonus Silk in %d wallet(s)", commerce.EnvPaidSilk, moved, wallets)
	}
	return nil
}
