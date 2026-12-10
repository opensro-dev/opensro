/*
===========================================================================

honorsox.go - the honor shops' sealed (SoX) weapons leave with wave 1

Port-only, custom (wave 1 "Earn, Don't Buy"; owner 2026-12-11). The
v1.150 Training Camp honor shops sell 25 sealed weapons, the _RARE_HONOR
copies, at the Academy's honor prices: 1,000 to 6,000 points. Activity
Honor pays those prices once it runs, and at its 40 a day cap a Moon
weapon is 150 days of play, so the offers are dead. They are also
Chinese weapons only, with no European twin. They leave every shelf
while the earned goods list (SRO_HONOR_EARN_GOODS): sealed gear comes
from uniques, the hunt and Magic POP. Off keeps the native stock.

===========================================================================
*/
package commerce

import (
	"strings"

	"opensro.online/server/internal/game/enterworld"
)

// honorSoxSuffix ends the codename of every honor shop sealed copy
// (ITEM_CH_BLADE_09_B_RARE_HONOR).
const honorSoxSuffix = "_RARE_HONOR"

/*
================
HonorSoxGood

Whether an item is an honor shop sealed copy, for Catalog.WithholdGoods.
================
*/
func HonorSoxGood(ref *enterworld.ItemRef) bool {
	return ref != nil && strings.HasSuffix(ref.Codename, honorSoxSuffix)
}

/*
================
HonorSoxWithheldFromEnv

Whether the sealed copies leave: the earned goods' own switch.
================
*/
func HonorSoxWithheldFromEnv() (bool, error) {
	return switchFromEnv(EnvHonorEarnGoods, false)
}
