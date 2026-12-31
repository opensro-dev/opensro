/*
===========================================================================

public_rules_fieldsun_test.go - tests for public_rules_fieldsun.go

===========================================================================
*/
package main

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/progression"
)

/*
================
TestFieldSunRuleTellsOnlyWhatDrops

Off, or with the drops above degree 9 off, the row reads as the original;
on, it names the shard's own number.
================
*/
func TestFieldSunRuleTellsOnlyWhatDrops(t *testing.T) {
	for _, tc := range []struct {
		kills, degree9Only string
		on                 bool
	}{{"", "", false}, {"off", "", false}, {"0", "", false}, {"1300000", "on", false}, {"1300000", "", true}} {
		t.Setenv(progression.EnvFieldSunKills, tc.kills)
		t.Setenv(progression.EnvAboveDegree9DropsOff, tc.degree9Only)
		rule := fieldSunPublicRule()
		if rule.On != tc.on || (rule.Now == rule.Native) == tc.on {
			t.Errorf("kills %q, degree 9 only %q: %+v", tc.kills, tc.degree9Only, rule)
		}
		if strings.Contains(rule.Now, "1,300,000 eligible kills") != tc.on {
			t.Errorf("kills %q, degree 9 only %q: %s", tc.kills, tc.degree9Only, rule.Now)
		}
	}
}
