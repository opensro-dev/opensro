/*
===========================================================================

fellowriding_test.go - tests for fellowriding.go

===========================================================================
*/
package action

import "testing"

/*
================
TestFellowRidingFromEnv
================
*/
func TestFellowRidingFromEnv(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "on": true, "1": true, "TRUE": true} {
		t.Setenv(EnvFellowRiding, value)
		if got := FellowRidingFromEnv(); got != want {
			t.Fatalf("%q: %v, want %v", value, got, want)
		}
	}
}

/*
================
TestIsFellowCodename
================
*/
func TestIsFellowCodename(t *testing.T) {
	for codename, want := range map[string]bool{
		"COS_PET2_ASS_BIRD_A":      true,
		"COS_PET2_ASS_BIRD_A_001":  true,
		"COS_PET2_ASS_EVOLUTION_A": true,
		"COS_P_WOLF_001":           false,
		"COS_C_HORSE1":             false,
		"COS_PET2":                 false,
		"":                         false,
	} {
		if got := isFellowCodename(codename); got != want {
			t.Fatalf("%q: %v, want %v", codename, got, want)
		}
	}
}
