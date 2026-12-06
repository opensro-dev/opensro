/*
===========================================================================

uniquetuning_test.go - SRO_UNIQUE_LOOT_DEGREE and SRO_UNIQUE_SEAL_CHANCES

The owner's 2026-12-06 values parse, empty keeps the shipped rules, and
every malformed value stops the boot instead of paying a default.

===========================================================================
*/

package progression

import "testing"

/*
================
TestUniqueTuningFromEnvReadsTheOwnersValues
================
*/
func TestUniqueTuningFromEnvReadsTheOwnersValues(t *testing.T) {
	t.Setenv(EnvUniqueLootDegree, "10")
	t.Setenv(EnvUniqueSealChances, "moon=10,sun=5")
	degree, chances, err := UniqueTuningFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if want := (UniqueSealChances{Named: true, Moon: 10, Sun: 5}); degree != 10 || chances != want {
		t.Fatalf("got degree %d chances %+v, want 10 %+v", degree, chances, want)
	}
}

/*
================
TestUniqueTuningFromEnvEmptyKeepsTheShippedRules
================
*/
func TestUniqueTuningFromEnvEmptyKeepsTheShippedRules(t *testing.T) {
	t.Setenv(EnvUniqueLootDegree, "")
	t.Setenv(EnvUniqueSealChances, "")
	degree, chances, err := UniqueTuningFromEnv()
	if err != nil || degree != 0 || chances.Named {
		t.Fatalf("got %d %+v %v, want 0, not named, no error", degree, chances, err)
	}
}

/*
================
TestUniqueTuningFromEnvRefusesTypos
================
*/
func TestUniqueTuningFromEnvRefusesTypos(t *testing.T) {
	for _, tc := range []struct{ degree, chances string }{
		{"12", ""},
		{"ten", ""},
		{"", "moon=10"},
		{"", "moon=10,sun=5,star=1"},
		{"", "moon=10,moon=5"},
		{"", "moon=101,sun=5"},
		{"", "moon:10,sun=5"},
		// The unique knob stays whole percents.
		{"", "moon=10,sun=2.5"},
	} {
		t.Setenv(EnvUniqueLootDegree, tc.degree)
		t.Setenv(EnvUniqueSealChances, tc.chances)
		if _, _, err := UniqueTuningFromEnv(); err == nil {
			t.Fatalf("degree %q chances %q parsed, want an error", tc.degree, tc.chances)
		}
	}
}
