/*
===========================================================================

cooldown_test.go - the port-only re-entry cooldown setting

===========================================================================
*/
package temple

import "testing"

/*
================
TestEntryCooldownFollowsTheSetting

Unset and out-of-range values keep the native 300 minutes; a whole number
of minutes in range replaces it.
================
*/
func TestEntryCooldownFollowsTheSetting(t *testing.T) {
	cases := []struct {
		value string
		want  int64
	}{
		{"", CooldownMs},
		{"30", 30 * 60 * 1000},
		{" 45 ", 45 * 60 * 1000},
		{"300", CooldownMs},
		{"0", CooldownMs},
		{"301", CooldownMs},
		{"thirty", CooldownMs},
		{"1.5", CooldownMs},
	}
	for _, tc := range cases {
		t.Setenv(EnvCooldownMinutes, tc.value)
		if got := EntryCooldownMs(); got != tc.want {
			t.Errorf("%q: cooldown %d, want %d", tc.value, got, tc.want)
		}
	}
}
