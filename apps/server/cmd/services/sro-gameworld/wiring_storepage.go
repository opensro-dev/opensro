/*
===========================================================================

wiring_storepage.go - a shard's own store page, and the program behind it

Port-only, custom (SRO_STORE_PAGE and SRO_STORE_URL, off by default;
game/storecall).

===========================================================================
*/
package main

import (
	"fmt"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/storecall"
)

/*
================
composeStorePage

The page shows Silk and Bonus Silk, so it needs them kept apart; the program
only answers what a page asks, so it needs one.
================
*/
func composeStorePage(deps *enterworld.Deps, items *action.Runtime) error {
	page, err := storecall.PageFromEnv()
	if err != nil {
		return err
	}
	if page != "" && !items.PaidSilk {
		return fmt.Errorf("%s needs %s=on", storecall.EnvPage, commerce.EnvPaidSilk)
	}
	program, err := storecall.FromEnv()
	if err != nil {
		return err
	}
	if program != nil && page == "" {
		return fmt.Errorf("%s needs %s", storecall.EnvURL, storecall.EnvPage)
	}
	deps.StorePage = page
	if program != nil {
		items.StoreCaller = program
	}
	if page != "" {
		log.Infof("store page ON (%s)", storecall.EnvPage)
	}
	return nil
}
