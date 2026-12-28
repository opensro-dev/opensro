/*
===========================================================================

public_rules_strint_test.go - where the rules page says the STR and INT uniques are

The setting has two live values: copies for events only, or in the field as
well. The page must not send players to look for a copy in the field while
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
================
*/
func TestStrIntUniquesRuleNamesWhereTheyAppear(t *testing.T) {
	const field = "on the species' own spawn points"
	for _, tc := range []struct {
		value         string
		on, inTheWild bool
	}{
		{"off", false, false},
		{"events", true, false},
		{"on", true, true},
	} {
		t.Setenv(monster.EnvStrIntUniques, tc.value)
		rule := strIntUniquesPublicRule()
		if rule.On != tc.on || strings.Contains(rule.Now, field) != tc.inTheWild {
			t.Errorf("%s=%q: on %v, text %q", monster.EnvStrIntUniques, tc.value, rule.On, rule.Now)
		}
	}
}

/*
================
TestShippedStrIntUniquesAreForEvents

The shard loads the copies for events and keeps the field's uniques native.
================
*/
func TestShippedStrIntUniquesAreForEvents(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "config", "shard-settings.json"))
	if err != nil {
		t.Fatal(err)
	}
	var settings map[string]string
	if err := json.Unmarshal(data, &settings); err != nil {
		t.Fatal(err)
	}
	t.Setenv(monster.EnvStrIntUniques, settings[monster.EnvStrIntUniques])
	if got := monster.StrIntUniquesFromEnv(); got != monster.StrIntEvents {
		t.Fatalf("the shard's %s is %q", monster.EnvStrIntUniques, settings[monster.EnvStrIntUniques])
	}
}
