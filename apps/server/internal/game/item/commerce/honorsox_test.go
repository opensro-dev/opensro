/*
===========================================================================

honorsox_test.go - the honor shops' sealed weapons leave with wave 1

===========================================================================
*/
package commerce

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestHonorSoxGoodNamesOnlyTheHonorCopies

The honor shops' sealed copies match; the same weapon's field copy and
other honor goods do not.
================
*/
func TestHonorSoxGoodNamesOnlyTheHonorCopies(t *testing.T) {
	for codename, want := range map[string]bool{
		"ITEM_CH_BLADE_09_B_RARE_HONOR":         true,
		"ITEM_CH_BOW_08_C_RARE_HONOR":           true,
		"ITEM_CH_BLADE_09_B_RARE":               false,
		"ITEM_ETC_ARCHEMY_MAGICSTONE_REPAIR_09": false,
	} {
		if got := HonorSoxGood(&enterworld.ItemRef{Codename: codename}); got != want {
			t.Errorf("%s: %t, want %t", codename, got, want)
		}
	}
	if HonorSoxGood(nil) {
		t.Error("a nil reference matched")
	}
}

/*
================
TestHonorSoxLeaveWithTheEarnedGoods

The copies leave exactly while the earned goods list.
================
*/
func TestHonorSoxLeaveWithTheEarnedGoods(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "on": true} {
		t.Setenv(EnvHonorEarnGoods, value)
		if got, err := HonorSoxWithheldFromEnv(); err != nil || got != want {
			t.Errorf("%s=%q: %t, %v; want %t", EnvHonorEarnGoods, value, got, err, want)
		}
	}
}
