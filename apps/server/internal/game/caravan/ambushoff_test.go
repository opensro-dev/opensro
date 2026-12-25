/*
===========================================================================

ambushoff_test.go - the caravan ambush suppression switch

Checks the switch's accepted values and that every value other than the
explicit on values stays native.

===========================================================================
*/
package caravan

import "testing"

/*
================
TestAmbushOffFromEnv
================
*/
func TestAmbushOffFromEnv(t *testing.T) {
	cases := []struct {
		value string
		want  bool
	}{
		{"", false},
		{"off", false},
		{"0", false},
		{"on", true},
		{"1", true},
		{"true", true},
		{" TRUE ", true},
		{"unexpected", false},
	}
	for _, tc := range cases {
		t.Setenv(EnvAmbushOff, tc.value)
		if got := AmbushOffFromEnv(); got != tc.want {
			t.Errorf("%s=%q: got %v, want %v", EnvAmbushOff, tc.value, got, tc.want)
		}
	}
}
