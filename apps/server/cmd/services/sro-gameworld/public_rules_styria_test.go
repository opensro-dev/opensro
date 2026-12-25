/*
===========================================================================

public_rules_styria_test.go - the Styria row promises what a match pays

The Gacha Card and the daily limit on paid wins run only with
SRO_GACHA_EARN_SOURCES (action/gacha_earned.go, earn_daily_caps.go), so
the row names them only then.

===========================================================================
*/
package main

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/world/styria"
)

/*
================
TestStyriaRuleFollowsTheEarnedRewards

The scrolls, their binding and the bag space stand in both settings; the
card, the daily limit and the card's bag slot only with the switch on.
================
*/
func TestStyriaRuleFollowsTheEarnedRewards(t *testing.T) {
	t.Setenv(styria.Env, "on")
	for _, test := range []struct {
		setting, slots string
		earned         bool
	}{
		{"off", "Keep 3 bag slots free", false},
		{"on", "Keep 4 bag slots free", true},
	} {
		t.Setenv(action.EnvGachaEarnSources, test.setting)
		now := styriaClashRule().Now
		if !strings.Contains(now, "2 character-bound 100% resurrection scrolls") || !strings.Contains(now, test.slots) {
			t.Errorf("earned rewards %s: the row lacks the scrolls or %q: %s", test.setting, test.slots, now)
		}
		for _, earned := range []string{"Gacha Card", "three times an honor day"} {
			if strings.Contains(now, earned) != test.earned {
				t.Errorf("earned rewards %s: naming %q should be %v: %s", test.setting, earned, test.earned, now)
			}
		}
		if strings.Contains(now, "%!") {
			t.Errorf("earned rewards %s: a value is missing: %s", test.setting, now)
		}
	}
}
