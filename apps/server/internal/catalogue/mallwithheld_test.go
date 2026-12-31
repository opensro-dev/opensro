/*
===========================================================================

mallwithheld_test.go - only the switches that are on publish their goods,
less the goods the mall sells for honor

===========================================================================
*/
package catalogue

import (
	"testing"

	"opensro.online/server/internal/game/item/commerce"
)

func TestMallWithheldFollowsTheSwitches(t *testing.T) {
	known := map[string]uint32{commerce.P2WScrollItems[0]: 7, commerce.P2WScrollItems[1]: 8}
	itemID := func(codename string) uint32 { return known[codename] }

	t.Setenv(commerce.EnvMallPowerItemsOff, "off")
	t.Setenv(commerce.EnvHonorEarnGoods, "off")
	t.Setenv(commerce.EnvMallP2WScrollsOff, "on")
	got := BuildMallWithheld(itemID, nil)
	if len(got) != 1 || got[0].Flag != commerce.EnvMallP2WScrollsOff {
		t.Fatalf("withheld = %+v, want only the scroll switch", got)
	}
	if ids := got[0].ItemIDs; len(ids) != 2 || ids[0] != 7 || ids[1] != 8 {
		t.Fatalf("ids = %v, want the two the data holds, in order", ids)
	}

	t.Setenv(commerce.EnvMallP2WScrollsOff, "off")
	if got := BuildMallWithheld(itemID, nil); got != nil {
		t.Fatalf("withheld = %+v with every switch off, want nil", got)
	}

	// The Honor Shop's utility goods leave the mall with its switch.
	known[commerce.HonorUtilityItems()[0]] = 9
	t.Setenv(commerce.EnvHonorEarnGoods, "on")
	got = BuildMallWithheld(itemID, nil)
	if len(got) != 1 || got[0].Flag != commerce.EnvHonorEarnGoods || len(got[0].ItemIDs) != 1 || got[0].ItemIDs[0] != 9 {
		t.Fatalf("withheld = %+v, want the utility goods under %s", got, commerce.EnvHonorEarnGoods)
	}

	// A good the mall sells again for honor is not listed as kept out
	// of it (#6254).
	sold := map[string]bool{commerce.HonorUtilityItems()[0]: true}
	got = BuildMallWithheld(itemID, sold)
	if len(got) != 1 || len(got[0].ItemIDs) != 0 {
		t.Fatalf("withheld = %+v, want the switch with the sold good left out", got)
	}
}
