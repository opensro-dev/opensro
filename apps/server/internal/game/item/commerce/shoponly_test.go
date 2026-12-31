/*
===========================================================================

shoponly_test.go - tests for shoponly.go

===========================================================================
*/

package commerce

import (
	"testing"

	"opensro.online/server/internal/game/progression"
)

/*
================
TestShopOnlyFromEnvFollowsTheDegree10Goods

Degree 10 joins the shop-only rule exactly while the shop sells it: the
goods switch off (the shipped value). On, or malformed, it keeps dropping.
================
*/
func TestShopOnlyFromEnvFollowsTheDegree10Goods(t *testing.T) {
	t.Setenv(progression.EnvBetaShopOnlyDegree9, "on")
	for value, want := range map[string]bool{"off": true, "": true, "on": false, "maybe": false} {
		t.Setenv(EnvAboveDegree9GoodsOff, value)
		if got := ShopOnlyFromEnv().Degree10(); got != want {
			t.Fatalf("goods off %q: degree 10 shop-only %v, want %v", value, got, want)
		}
	}
	t.Setenv(progression.EnvBetaShopOnlyDegree9, "off")
	t.Setenv(EnvAboveDegree9GoodsOff, "off")
	if ShopOnlyFromEnv().Degree10() {
		t.Fatal("degree 10 joined a rule that is off")
	}
}
