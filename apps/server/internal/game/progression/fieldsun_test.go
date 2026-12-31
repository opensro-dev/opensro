/*
===========================================================================

fieldsun_test.go - tests for fieldsun.go

===========================================================================
*/
package progression

import "testing"

/*
================
TestFieldSunKillsFromEnv
================
*/
func TestFieldSunKillsFromEnv(t *testing.T) {
	for _, tc := range []struct {
		value string
		want  uint32
		bad   bool
	}{
		{"", 0, false}, {"off", 0, false}, {" OFF ", 0, false}, {"0", 0, false},
		{"1300000", 1300000, false}, {"1073741824", 1 << 30, false},
		{"1073741825", 0, true}, {"on", 0, true}, {"-1", 0, true}, {"1.3m", 0, true},
	} {
		t.Setenv(EnvFieldSunKills, tc.value)
		got, err := FieldSunKillsFromEnv()
		if got != tc.want || (err != nil) != tc.bad {
			t.Errorf("%q: got %d, %v; want %d, error %t", tc.value, got, err, tc.want, tc.bad)
		}
	}
}
