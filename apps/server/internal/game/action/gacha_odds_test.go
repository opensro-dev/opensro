/*
===========================================================================

gacha_odds_test.go - census of the machine's win probabilities

===========================================================================
*/

package action

import "testing"

/*
================
TestGachaWinChanceMatchesTheRollCensus

Enumerate the random source at zero, around the modulo remainder, at
representative configured chances, and at a guaranteed win.
================
*/
func TestGachaWinChanceMatchesTheRollCensus(t *testing.T) {
	for _, threshold := range []uint32{0, 1, 250, 500, 2767, 2768, 2769, 5000, 9999, 10000} {
		var wins uint32
		for sample := uint32(0); sample < gachaRollSamples; sample++ {
			if gachaWins(gachaRollSample(sample), threshold) {
				wins++
			}
		}
		if want, got := float64(wins)/float64(gachaRollSamples), GachaWinChance(threshold); got != want {
			t.Errorf("threshold %d: published %g, roll census %g", threshold, got, want)
		}
	}
}
