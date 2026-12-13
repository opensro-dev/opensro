/*
===========================================================================

public_rules_elixir_test.go - the elixir row names the shop that sells them

A player read "the Jangan blacksmith sells them" on the rules page while
the regrouped Jangan alchemy shop had moved the elixirs to the grocer
(alchemyshop.go, #1850), and found no elixirs at the smith.

===========================================================================
*/
package main

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/progression"
)

/*
================
elixirDropsNow

The elixir drops row's words at the environment's settings.
================
*/
func elixirDropsNow(t *testing.T) string {
	t.Helper()
	for _, rule := range progressionRules(nil) {
		if rule.Flag == progression.EnvElixirDropsOff {
			return rule.Now
		}
	}
	t.Fatal("no elixir drops row")
	return ""
}

/*
================
TestPublicRulesNameTheElixirSeller

With the Jangan alchemy shop in force (its switch on, its default, and
the extra-goods default list on, as the shipped shard sets it) the row
names the grocer's shop; with the switch off the elixirs stay at the smith and the
row says so.
================
*/
func TestPublicRulesNameTheElixirSeller(t *testing.T) {
	t.Setenv(commerce.EnvShopExtraGoods, "on")
	t.Setenv(commerce.EnvJanganAlchemyShop, "on")
	if on, err := commerce.JanganAlchemyShopActiveFromEnv(); err != nil || !on {
		t.Fatalf("alchemy shop active = %v, %v; want on", on, err)
	}
	if now := elixirDropsNow(t); !strings.Contains(now, "OpenSRO Alchemy - Jangan") || strings.Contains(now, "blacksmith") {
		t.Fatalf("shop on: %q, want the grocer's shop", now)
	}

	t.Setenv(commerce.EnvJanganAlchemyShop, "off")
	if now := elixirDropsNow(t); !strings.Contains(now, "blacksmith") {
		t.Fatalf("shop off: %q, want the blacksmith", now)
	}
}
