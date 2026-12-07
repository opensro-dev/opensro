/*
===========================================================================

wiring_premium.go - the premium ticket upgrade rule for one division

Port-only, not native (SRO_PREMIUM_UPGRADE, #1624): with the flag on, a
premium ticket used while another runs replaces it at use time and
inherits its remaining time - across grades and families alike
(#3146) - instead of the native 0x1894 refusal. A weaker ticket never
cancels a stronger one: below the running grade the refusal stands
(owner 2026-12-07, #5962). Off is native. The grade order and
replacement semantics live with the tickets (premiumticket.go).

===========================================================================
*/
package main

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/action"
)

/*
================
wirePremiumUpgrade
================
*/
func (game *gameplayPlane) wirePremiumUpgrade() {
	game.items.PremiumUpgrade = action.PremiumUpgradeFromEnv()
	if game.items.PremiumUpgrade {
		log.Infof("items: a premium replaces the running one and inherits its remaining time, unless the new ticket is the weaker grade (%s, port-only, not native)", action.EnvPremiumUpgrade)
	}
}
