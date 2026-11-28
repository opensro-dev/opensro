/*
===========================================================================

battlearena_test.go - the Battle Arena switch reads like the build's

===========================================================================
*/
package battlearena

import "testing"

/*
================
TestEnabledValueReadsTheBuildsOnSet
================
*/
func TestEnabledValueReadsTheBuildsOnSet(t *testing.T) {
	for _, value := range []string{"1", "on", "true", " ON ", "True"} {
		if !EnabledValue(value) {
			t.Errorf("%q: want on", value)
		}
	}
	for _, value := range []string{"", "0", "off", "false", "yes", "2"} {
		if EnabledValue(value) {
			t.Errorf("%q: want off (native)", value)
		}
	}
}

/*
================
TestEnabledFollowsTheEnvironment
================
*/
func TestEnabledFollowsTheEnvironment(t *testing.T) {
	t.Setenv(Env, "on")
	if !Enabled() {
		t.Fatal("SRO_BATTLE_ARENA=on: want enabled")
	}
	t.Setenv(Env, "")
	if Enabled() {
		t.Fatal("SRO_BATTLE_ARENA unset: want native (off)")
	}
}
