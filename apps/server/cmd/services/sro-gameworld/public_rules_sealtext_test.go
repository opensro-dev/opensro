/*
===========================================================================

public_rules_sealtext_test.go - the Magic Pop seal rule reads its setting

The rules page names the chances the knob sets (owner 2026-12-06: Star 50,
Moon 5, Sun 2.5), so changing the setting changes the page.

===========================================================================
*/
package main

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/action"
)

/*
================
TestMagicPopSealRuleNowNamesTheSetting
================
*/
func TestMagicPopSealRuleNowNamesTheSetting(t *testing.T) {
	t.Setenv(action.EnvMagicPopSealChances, "star=50,moon=5,sun=2.5")
	text := magicPopSealRuleNow()
	for _, want := range []string{"Star wins 50%", "Moon 5%", "Sun 2.5%"} {
		if !strings.Contains(text, want) {
			t.Fatalf("rule text %q lacks %q", text, want)
		}
	}
	t.Setenv(action.EnvMagicPopSealChances, "")
	if text := magicPopSealRuleNow(); strings.Contains(text, "%") {
		t.Fatalf("unset names chances: %q", text)
	}
}
