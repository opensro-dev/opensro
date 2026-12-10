/*
===========================================================================

public_rules_honor_test.go - the Activity Honor sources row

===========================================================================
*/
package main

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/honor"
)

/*
================
TestHonorSourcesRowNamesThePricesAndCaps

The row reads the shard's prices and caps: a priced activity is named
with its points, an unpriced one is left out, the caps follow; with no
price the row is empty.
================
*/
func TestHonorSourcesRowNamesThePricesAndCaps(t *testing.T) {
	config := honor.Config{Enabled: true,
		Rewards: map[string]int64{"styria-win": 6, "styria-loss": 3, "ctf": 5,
			"achievement-1": 5, "achievement-2": 10, "achievement-3": 15, "achievement-4": 25},
		Caps: map[string]int64{"styria": 18, "total": 40}}
	now := honorSourcesNow(config)
	for _, want := range []string{"Styria Clash pays 6 for a win, 3 for a loss", "Capture the Flag pays 5 a match",
		"an achievement, once, by its tier pays 5, 10, 15, 25 (the last rung", "Styria Clash 18, 40 in all"} {
		if !strings.Contains(now, want) {
			t.Fatalf("row %q lacks %q", now, want)
		}
	}
	if strings.Contains(now, "Battle Arena pays") || strings.Contains(now, "draw") {
		t.Fatalf("row %q names an unpriced activity", now)
	}
	if got := honorSourcesNow(honor.Config{Enabled: true}); got != "" {
		t.Fatalf("no prices gave the row %q, want none", got)
	}
}
