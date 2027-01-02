/*
===========================================================================

public_rules_strint_test.go - where the rules page says the STR and INT uniques are

The setting has three live values: copies for events only, in place of some
field spawns, or beside all of them. The page must not send players to look for a copy in the field while
only events spawn one.

===========================================================================
*/
package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestStrIntUniquesRuleNamesWhereTheyAppear

With pairs the page must not tell how the copies spawn.
================
*/
func TestStrIntUniquesRuleNamesWhereTheyAppear(t *testing.T) {
	const field, pairs = "on the species' own spawn points", "can also appear as an STR or an INT copy"
	for _, tc := range []struct {
		value                 string
		on, inTheWild, paired bool
	}{
		{"off", false, false, false},
		{"events", true, false, false},
		{"pairs", true, false, true},
		{"on", true, true, false},
	} {
		t.Setenv(monster.EnvStrIntUniques, tc.value)
		rule := strIntUniquesPublicRule()
		if rule.On != tc.on || strings.Contains(rule.Now, field) != tc.inTheWild || strings.Contains(rule.Now, pairs) != tc.paired {
			t.Errorf("%s=%q: on %v, text %q", monster.EnvStrIntUniques, tc.value, rule.On, rule.Now)
		}
		if text := rule.Now + rule.Why; tc.paired && (strings.Contains(text, "pair") || strings.Contains(text, "instead")) {
			t.Errorf("%s=%q tells how the copies spawn: %q", monster.EnvStrIntUniques, tc.value, text)
		}
	}
}

/*
================
TestShippedStrIntUniquesComeInPairs

The shard spawns a field unique as the normal one or as its two copies, and
keeps the hive setting a pair depends on: without it a stuck copy gives its
place back and a third unique can spawn.
================
*/
func TestShippedStrIntUniquesComeInPairs(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "config", "shard-settings.json"))
	if err != nil {
		t.Fatal(err)
	}
	var settings map[string]string
	if err := json.Unmarshal(data, &settings); err != nil {
		t.Fatal(err)
	}
	t.Setenv(monster.EnvStrIntUniques, settings[monster.EnvStrIntUniques])
	if got := monster.StrIntUniquesFromEnv(); got != monster.StrIntPairs {
		t.Fatalf("the shard's %s is %q", monster.EnvStrIntUniques, settings[monster.EnvStrIntUniques])
	}
	if got := settings["SRO_UNIQUE_HOLDS_NEST"]; got != "on" {
		t.Fatalf("pairs without SRO_UNIQUE_HOLDS_NEST=on, it is %q", got)
	}
}
