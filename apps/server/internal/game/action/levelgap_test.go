/*
===========================================================================

levelgap_test.go - the level-gap admission's published chances

LevelGapKeptChance is what the catalogue publishes; it must name the
thresholds admitMonsterDrop rolls against, float32 step included.

===========================================================================
*/
package action

import "testing"

/*
================
TestLevelGapKeptChanceRows

Six levels above keep everything; then ftol((1 - gap * 0.04f) * 100)
plus one over 101: 7 keeps 73, 10 keeps 61, 25 keeps 1 (the float32 step
leaves a hair above zero) and 26 keeps nothing.
================
*/
func TestLevelGapKeptChanceRows(t *testing.T) {
	want := map[int]float64{0: 1, LevelGapFreeLevels: 1, 7: 73.0 / 101, 10: 61.0 / 101, 20: 21.0 / 101, 25: 1.0 / 101, 26: 0, 40: 0}
	for gap, chance := range want {
		if got := LevelGapKeptChance(gap); got != chance {
			t.Errorf("gap %d kept %v, want %v", gap, got, chance)
		}
	}
}

/*
================
TestLevelGapThresholdQuadruplesGradeSeven

A grade-7 monster's threshold is four times the ordinary one, still
capped at a sure admission.
================
*/
func TestLevelGapThresholdQuadruplesGradeSeven(t *testing.T) {
	if got := levelGapThreshold(20, dropGradeSeven); got != 80 {
		t.Fatalf("grade 7 at gap 20: threshold %d, want 80", got)
	}
	if got := levelGapThreshold(10, dropGradeSeven); got != admissionScale {
		t.Fatalf("grade 7 at gap 10: threshold %d, want the cap", got)
	}
}
