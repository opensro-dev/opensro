/*
===========================================================================

alchemy_event_exp_test.go - a reward event's EXP and SP bonus on kills

===========================================================================
*/
package action

import "testing"

/*
================
fixedKillExp

A KillExpEvent answering one percent in one division.
================
*/
type fixedKillExp struct {
	division string
	percent  int
}

func (f fixedKillExp) KillExpBonus(division string, _ int64) int {
	if division != f.division {
		return 0
	}
	return f.percent
}

/*
================
TestKillExpEventBonus

+200% adds twice the kill's own base award to the EXP and SP it already
carries (a scroll's bonus is not multiplied); no event, another division
or a zero bonus leave the award as it is.
================
*/
func TestKillExpEventBonus(t *testing.T) {
	rt := &Runtime{}
	if exp, skill := rt.killExpEventBonus(testDivision, 100, 40, 150, 40, 0); exp != 150 || skill != 40 {
		t.Fatalf("no event: %d/%d", exp, skill)
	}
	rt.KillExpEvent = fixedKillExp{division: testDivision, percent: 200}
	if exp, skill := rt.killExpEventBonus(testDivision, 100, 40, 150, 40, 0); exp != 350 || skill != 120 {
		t.Fatalf("+200%%: %d/%d, want 350/120", exp, skill)
	}
	if exp, skill := rt.killExpEventBonus("other", 100, 40, 150, 40, 0); exp != 150 || skill != 40 {
		t.Fatalf("another division: %d/%d", exp, skill)
	}
	if exp, skill := rt.killExpEventBonus(testDivision, 0, -5, 0, -5, 0); exp != 0 || skill != -5 {
		t.Fatalf("no base award: %d/%d", exp, skill)
	}
	rt.KillExpEvent = fixedKillExp{division: testDivision}
	if exp, skill := rt.killExpEventBonus(testDivision, 100, 40, 150, 40, 0); exp != 150 || skill != 40 {
		t.Fatalf("zero bonus: %d/%d", exp, skill)
	}
}
