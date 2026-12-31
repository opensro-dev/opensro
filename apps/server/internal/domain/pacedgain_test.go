/*
===========================================================================

pacedgain_test.go - tests for pacedgain.go

===========================================================================
*/
package domain

import (
	"maps"
	"testing"
)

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
	// The two paces do not divide evenly: 1,215 of the gain's worth is left
	// after level 1, and is worth exactly 748 at level 2.
	uneven := func(level int64) float64 { return map[int64]float64{1: 1215, 2: 748, 3: 500}[level] }
	for _, c := range []struct{ need, gain, want int64 }{
		{748, 2, 1215 + 748},   // just fills level 2
		{749, 2, 1215 + 748},   // one short of it
		{2000, 3, 1215 + 1496}, // two whole gains
	} {
		rows := func(level int64) (int64, bool) {
			return map[int64]int64{1: 1215, 2: c.need, 3: 9_000}[level], level < 4
		}
		if got := PacedGain(uneven, rows, 1, 0, c.gain); got != c.want {
			t.Errorf("level 2 needs %d: %d is worth %d, want %d", c.need, c.gain, got, c.want)
		}
	}
	// A third of a gain over three levels adds up; two thirds never round up.
	thirds := func(level int64) float64 { return map[int64]float64{1: 3, 2: 7, 3: 9}[level] }
	unit := func(level int64) (int64, bool) { return map[int64]int64{1: 1, 2: 1, 3: 100}[level], level < 4 }
	if got := PacedGain(thirds, unit, 1, 0, 1); got != 1+1+4 { // (1 - 1/3 - 1/7) * 9 = 4.71
		t.Errorf("a fraction was priced as %d, want 6", got)
	}
	if got := PacedGain(nil, required, 1, 0, 20); got != 20 {
		t.Fatalf("no pace priced 20 as %d", got)
	}
}

/*
================
TestPacedSharesSplitTheWholeGain

The levels a gain reaches and what part of it each one took.
================
*/
func TestPacedSharesSplitTheWholeGain(t *testing.T) {
	pace := func(level int64) float64 { return map[int64]float64{1: 10, 2: 2, 3: 1}[level] }
	required := func(level int64) (int64, bool) { return 100, level < 3 }
	for _, c := range []struct {
		name        string
		level, gain int64
		want        map[int64]float64
	}{
		{"inside its level", 1, 9, map[int64]float64{1: 1}},
		{"over two edges", 1, 80, map[int64]float64{1: 0.125, 2: 0.625, 3: 0.25}},
		{"a loss", 2, -5, map[int64]float64{2: 1}},
	} {
		got := map[int64]float64{}
		PacedShares(pace, required, c.level, 0, c.gain, func(level int64, share float64) { got[level] += share })
		if !maps.Equal(got, c.want) {
			t.Errorf("%s: shares %v, want %v", c.name, got, c.want)
		}
	}
}
