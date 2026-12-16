/*
===========================================================================

shoponly_test.go - tests for shoponly.go

===========================================================================
*/

package progression

import (
	"testing"

	"opensro.online/server/internal/game/item/commerce"
)

/*
================
TestShopOnlyDegree9
================
*/
func TestShopOnlyDegree9(t *testing.T) {
	luckyPowder, magicStone, attrStone, elixir := [4]int64{3, 3, 10, 2}, [4]int64{3, 3, 11, 1}, [4]int64{3, 3, 11, 2}, [4]int64{3, 3, 10, 1}
	specialStone, tablet := [4]int64{3, 3, 11, 7}, [4]int64{3, 3, 11, 3}
	for _, value := range []string{"", "off", "yes"} {
		t.Setenv(EnvBetaShopOnlyDegree9, value)
		if rule := BetaShopOnlyDegree9FromEnv(); rule.Enabled() || rule.Excludes(magicStone, 9) {
			t.Fatalf("%q excluded a drop", value)
		}
	}
	t.Setenv(EnvBetaShopOnlyDegree9, "on")
	t.Setenv(commerce.EnvAboveDegree9GoodsOff, "on")
	rule := BetaShopOnlyDegree9FromEnv()
	for _, tc := range []struct {
		typeIDs [4]int64
		class   int
		want    bool
	}{
		{luckyPowder, 9, true}, {magicStone, 9, true}, {attrStone, 9, true},
		{luckyPowder, 8, false}, {magicStone, 10, false}, {attrStone, 1, false},
		{specialStone, 9, true}, {specialStone, 8, false}, {tablet, 9, false},
		{elixir, 2, false}, {elixir, 9, false}, {[4]int64{3, 1, 6, 1}, 9, false},
	} {
		if rule.Excludes(tc.typeIDs, tc.class) != tc.want {
			t.Fatalf("%v class %d: excluded=%v", tc.typeIDs, tc.class, !tc.want)
		}
	}
}

/*
================
TestShopOnlyDegree10FollowsTheShop

Owner 2026-12-17: degree 10 keeps degree 9's rules. While the shop sells
degree 10 (SRO_ABOVE_DEGREE9_GOODS_OFF off, the shipped value) its
alchemy goods leave the drops; with the shop withholding them, or the
rule off, they keep dropping. Degree 11 always drops.
================
*/
func TestShopOnlyDegree10FollowsTheShop(t *testing.T) {
	magicStone, attrStone, luckyPowder := [4]int64{3, 3, 11, 1}, [4]int64{3, 3, 11, 2}, [4]int64{3, 3, 10, 2}
	tablet := [4]int64{3, 3, 11, 3}
	t.Setenv(EnvBetaShopOnlyDegree9, "on")
	t.Setenv(commerce.EnvAboveDegree9GoodsOff, "off")
	rule := BetaShopOnlyDegree9FromEnv()
	if !rule.Degree10() {
		t.Fatal("the shop sells degree 10 but the rule left it dropping")
	}
	for _, typeIDs := range [][4]int64{magicStone, attrStone, luckyPowder} {
		if !rule.Excludes(typeIDs, 10) || !rule.Excludes(typeIDs, 9) || rule.Excludes(typeIDs, 11) {
			t.Fatalf("%v: degree 9/10 shop-only, 11 dropping", typeIDs)
		}
	}
	if rule.Excludes(tablet, 10) {
		t.Fatal("a degree 10 tablet left the drops")
	}
	t.Setenv(commerce.EnvAboveDegree9GoodsOff, "on")
	if rule := BetaShopOnlyDegree9FromEnv(); rule.Degree10() || rule.Excludes(magicStone, 10) {
		t.Fatal("degree 10 left the drops while the shop withholds it")
	}
	t.Setenv(EnvBetaShopOnlyDegree9, "off")
	t.Setenv(commerce.EnvAboveDegree9GoodsOff, "off")
	if rule := BetaShopOnlyDegree9FromEnv(); rule.Degree10() || rule.Excludes(magicStone, 10) {
		t.Fatal("the rule off still kept degree 10 out")
	}
}
