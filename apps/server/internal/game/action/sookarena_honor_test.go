/*
===========================================================================

sookarena_honor_test.go - the Activity Honor a Survival Arena run pays

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/sookarena"
)

/*
================
TestSookArenaHonorPaysTheLevelSplitOnce

Owner 2026-12-16: a finished run with a kill pays 10 below level 80 and
20 at 80 or above; a run without a kill pays nothing, and a second end
of the same run pays nothing more.
================
*/
func TestSookArenaHonorPaysTheLevelSplitOnce(t *testing.T) {
	cases := []struct {
		level int64
		kills int
		want  int64
	}{
		{level: 79, kills: 5, want: SookArenaHonorLow},
		{level: 80, kills: 1, want: SookArenaHonorHigh},
		{level: 95, kills: 0, want: 0},
	}
	for _, tc := range cases {
		awards := &fakeHonorAwards{}
		rt := &Runtime{HonorAwards: awards}
		level := tc.level
		c := &enterworld.Character{ID: 7, Name: "Runner", Level: &level}
		run := &sookArenaRun{division: testDivision, program: sookarena.Run{Kills: tc.kills, Started: 1000}}
		rt.paySookArenaHonor(run, c)
		rt.paySookArenaHonor(run, c)
		got, count := honorPaid(awards, c.ID, honor.SourceSurvivalArena)
		if got != tc.want || (tc.want > 0 && count != 1) {
			t.Fatalf("level %d, %d kills: earned %d in %d awards, want %d once", tc.level, tc.kills, got, count, tc.want)
		}
	}
}
