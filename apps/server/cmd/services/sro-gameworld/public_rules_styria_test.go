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

The scrolls, their binding and the wait for bag room stand in both
settings; the card and the daily limit only with the switch on.
================
*/
func TestStyriaRuleFollowsTheEarnedRewards(t *testing.T) {
	t.Setenv(styria.Env, "on")
	for _, test := range []struct {
		setting string
		earned  bool
	}{
		{"off", false},
		{"on", true},
	} {
		t.Setenv(action.EnvGachaEarnSources, test.setting)
		now := styriaClashRule().Now
		for _, always := range []string{"2 character-bound 100% resurrection scrolls", "pays 1 to a player who fought", "up to 3 times a day", "wait and arrive once it does"} {
			if !strings.Contains(now, always) {
				t.Errorf("earned rewards %s: the row lacks %q: %s", test.setting, always, now)
			}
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
