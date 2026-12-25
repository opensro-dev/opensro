/*
===========================================================================

paidsilk.go - free Silk kept apart from paid Silk (port-only, custom)

The port keeps three balances: Silk, Earned Silk from playing and Bonus Silk
from referrals. SRO_PAID_SILK=on makes them two. Everything players hold at
that moment becomes Bonus Silk, and so does all Silk given away later. Silk
starts at zero and only outside credits fill it (game/walletcredits), so a
good priced in Silk takes paid Silk alone. The mall file says what Bonus
Silk still buys (malloverrides.go). Off, the default, keeps the three.

===========================================================================
*/
package commerce

import (
	"os"
	"strings"
)

// EnvPaidSilk is the switch.
const EnvPaidSilk = "SRO_PAID_SILK"

/*
================
PaidSilkFromEnv
================
*/
func PaidSilkFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvPaidSilk))) {
	case "1", "on", "true":
		return true
	}
	return false
}

/*
================
OpenTimedGoods

Lets Silk pay for the timed goods only Earned Silk bought: nobody holds
Earned Silk any more.
================
*/
func (c *MallCatalog) OpenTimedGoods() {
	for i := range c.Offers {
		if c.Offers[i].EarnedDays > 0 {
			c.Offers[i].StarterSilk = true
		}
	}
}
