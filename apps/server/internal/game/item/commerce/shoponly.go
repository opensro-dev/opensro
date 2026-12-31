/*
===========================================================================

shoponly.go - the shop-only drop rule, as this shop's stock decides it

The beta shop-only rule (progression.ShopOnlyDegree9) takes the top
alchemy degree out of the drops because Jangan sells it. Whether degree
10 joins depends on whether the shop sells degree 10, which this package
owns (SRO_ABOVE_DEGREE9_GOODS_OFF), so the full rule is built here.

===========================================================================
*/

package commerce

import "opensro.online/server/internal/game/progression"

/*
================
ShopOnlyFromEnv

The shop-only drop rule with degree 10 joined while the shop sells it.
A malformed goods switch fails the shop's own boot; here it keeps
degree 10 dropping.
================
*/
func ShopOnlyFromEnv() progression.ShopOnlyDegree9 {
	goodsOff, err := AboveDegree9GoodsOffFromEnv()
	return progression.BetaShopOnlyDegree9FromEnv().WithDegree10(err == nil && !goodsOff)
}
