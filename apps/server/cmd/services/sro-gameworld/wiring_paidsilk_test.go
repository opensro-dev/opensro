/*
===========================================================================

wiring_paidsilk_test.go - when SRO_PAID_SILK may start

===========================================================================
*/
package main

import (
	"errors"
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/item/commerce"
)

/*
================
TestPaidSilkNeedsBonusPrices

The check comes before the store, whose move cannot be undone.
================
*/
func TestPaidSilkNeedsBonusPrices(t *testing.T) {
	for _, prices := range []commerce.MallOverrides{nil, {"A": {Silk: 5}}} {
		if err := usePaidSilk(true, prices, &store.Store{}); !errors.Is(err, errNoBonusPrices) {
			t.Fatalf("%v: %v", prices, err)
		}
	}
	// With prices it reaches the store, which here has no database.
	if err := usePaidSilk(true, commerce.MallOverrides{"A": {BonusSilk: 5}}, &store.Store{}); err == nil || errors.Is(err, errNoBonusPrices) {
		t.Fatalf("priced: %v", err)
	}
}
