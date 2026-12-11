/*
===========================================================================

objective_view_test.go - compare exported odds to the actual quest roll

===========================================================================
*/
package quest

import "testing"

/*
================
TestQuestDropProbabilityCensus

Enumerate one full modulo cycle and the remainder using the runtime roll
to cover the zero refusal, float32 boundary and weighted outcomes.
================
*/
func TestQuestDropProbabilityCensus(t *testing.T) {
	for _, chance := range []float32{0, 0.0001, 1.25, 5, 37.5, 100} {
		var wins int
		for sample := uint32(0); sample < questDropModulus; sample++ {
			if nativeQuestDropChance(chance, sample&questDropDrawMask, sample>>questDropDrawBits) {
				wins += questDropSamples / questDropModulus
				if sample < questDropSamples%questDropModulus {
					wins++
				}
			}
		}
		if want, got := float64(wins)/questDropSamples, QuestDropProbability(chance); want != got {
			t.Errorf("chance %g: roll census %g, published %g", chance, want, got)
		}
	}
}
