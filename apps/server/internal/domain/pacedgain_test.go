/*
===========================================================================

pacedgain_test.go - tests for pacedgain.go

===========================================================================
*/
package domain

import "testing"

/*
================
TestPacedGainTakesEachLevelsOwnPace

Level 1 pays tenfold and needs 100, level 2 pays double and needs 100, and
level 3 has no table row.
================
*/
func TestPacedGainTakesEachLevelsOwnPace(t *testing.T) {
	pace := func(level int64) float64 { return map[int64]float64{1: 10, 2: 2, 3: 1}[level] }
	required := func(level int64) (int64, bool) { return 100, level < 3 }
	for _, c := range []struct {
		name                    string
		level, held, gain, want int64
	}{
		{"inside its level", 1, 0, 9, 90},
		{"exactly one level", 1, 0, 10, 100},
		{"over the edge", 1, 0, 20, 100 + 10*2},
		{"held EXP counts", 1, 60, 14, 40 + 10*2},
		{"over two levels", 1, 0, 70, 100 + 100 + 10},
		{"held at the edge", 2, 100, 5, 5},
		{"no gain", 1, 0, 0, 0},
		{"a loss", 1, 50, -30, -30},
	} {
		if got := PacedGain(pace, required, c.level, c.held, c.gain); got != c.want {
			t.Errorf("%s: %d is worth %d, want %d", c.name, c.gain, got, c.want)
		}
	}
	even := func(int64) float64 { return 3 }
	if got := PacedGain(even, required, 1, 0, 50); got != 150 {
		t.Fatalf("an even pace priced 50 as %d, want 150", got)
	}
	if got := PacedGain(nil, required, 1, 0, 20); got != 20 {
		t.Fatalf("no pace priced 20 as %d", got)
	}
}
