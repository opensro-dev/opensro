/*
===========================================================================

wiring_gearexchange_test.go - the gear exchange switch at boot

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/gearexchange"
	"opensro.online/server/internal/platform/economy"
)

/*
================
TestWireGearExchange

Off installs nothing, whatever the price says; on installs the price, and
the gold reading only with an economy service; a malformed price stops
the boot.
================
*/
func TestWireGearExchange(t *testing.T) {
	for _, test := range []struct {
		name, flag, price string
		readings          *economy.Service
		on, reads, fails  bool
	}{
		{name: "native", price: "share=nonsense"},
		{name: "on without economy", flag: "on", on: true},
		{name: "on with economy", flag: "on", price: "share=5", readings: &economy.Service{}, on: true, reads: true},
		{name: "malformed price", flag: "on", price: "share=nonsense", fails: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Setenv(gearexchange.Env, test.flag)
			t.Setenv(gearexchange.EnvPrice, test.price)
			items := &action.Runtime{}
			if err := wireGearExchange(items, test.readings); (err != nil) != test.fails {
				t.Fatalf("error %v", err)
			}
			if items.GearExchange != test.on || (items.GearExchangeHoldings != nil) != test.reads {
				t.Fatalf("on %v, reads %v", items.GearExchange, items.GearExchangeHoldings != nil)
			}
			if !test.reads {
				return
			}
			if held, taken := items.GearExchangeHoldings(); taken || held != (gearexchange.Holdings{}) || items.GearExchangePricing.SharePercent != 5 {
				t.Fatalf("pricing %+v, holdings %+v, taken %v before a snapshot", items.GearExchangePricing, held, taken)
			}
		})
	}
}
