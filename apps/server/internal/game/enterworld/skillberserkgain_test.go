package enterworld

import "testing"

/*
================
TestWarlockPassiveProgram

The 1.150 row has only DTDR. Later rows require the rod and add hwir.
Reject an ambiguous program instead of installing part of it.
================
*/
func TestWarlockPassiveProgram(t *testing.T) {
	for _, tc := range []struct {
		name           string
		tail           []string
		duration, gain uint32
	}{
		{"original", []string{"60", "0", "0"}, 60, 0},
		{"later", []string{"80", "0", "1752656242", "275", "1919250793", "6", "10", "0"}, 80, 275},
		{"duplicate", []string{"80", "0", "1752656242", "275", "1752656242", "20", "0"}, 0, 0},
		{"zero", []string{"80", "0", "1752656242", "0", "0"}, 0, 0},
	} {
		f := passiveProgramFields(append([]string{"1936028790", "1146373202"}, tc.tail...)...)
		p := encodedPassiveParameters(f)
		want := tc.duration != 0
		if p.Pinned != want || p.Mask.Has(ParameterDotDuration) != want || p.Values[ParameterDotDuration] != tc.duration || p.BerserkGainPercent != tc.gain {
			t.Errorf("%s: pinned=%v duration=%d gain=%d", tc.name, p.Pinned, p.Values[ParameterDotDuration], p.BerserkGainPercent)
		}
	}
}
