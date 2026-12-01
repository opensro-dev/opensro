package progression

import "testing"

/*
================
TestSunCurveFixFromEnv

Only an explicit on value turns the widening on; anything else is the
native rows.
================
*/
func TestSunCurveFixFromEnv(t *testing.T) {
	for _, tc := range []struct {
		value string
		want  bool
	}{
		{"on", true},
		{"1", true},
		{" TRUE ", true},
		{"", false},
		{"off", false},
		{"0", false},
		{"yes", false},
	} {
		t.Setenv(EnvSunCurveFix, tc.value)
		if got := SunCurveFixFromEnv(); got != tc.want {
			t.Errorf("SRO_SUN_CURVE_FIX=%q: got %v, want %v", tc.value, got, tc.want)
		}
	}
}
