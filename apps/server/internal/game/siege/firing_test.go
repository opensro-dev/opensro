package siege

import (
	"slices"
	"testing"
	"time"
)

/*
================
TestEachScheduleEdgeLeavesOneFiring

A boot inside the war: the tax period opens late, the war and its
remaining alerts are skipped, its end too. The next week's notice and
war are applied. A tick between edges reports nothing.
================
*/
func TestEachScheduleEdgeLeavesOneFiring(t *testing.T) {
	lane, _, loc := laneFixture(t)
	at := func(day, hour, minute int) int64 {
		return time.Date(2026, 10, day, hour, minute, 0, 0, loc).UnixMilli()
	}
	var got []Firing
	lane.Observe(func(firing Firing) { got = append(got, firing) })
	lane.Tick(at(7, 21, 0))
	lane.Tick(at(7, 21, 1))
	lane.Tick(at(7, 22, 1))
	row := func(schedule, edge, outcome string) Firing { return Firing{"d", schedule, edge, outcome} }
	if len(got) < 3 || got[0] != row("AllowSiegeTaxJob", EdgeStart, FiringLate) ||
		got[1] != row("SiegeProgressing", EdgeStart, FiringSkipped) ||
		!slices.Contains(got, row("SiegeProgressing", EdgeEnd, FiringSkipped)) {
		t.Fatalf("the boot's firings: %+v", got)
	}
	lane.Tick(at(14, 19, 0))
	got = nil
	lane.Tick(at(14, 19, 30))
	lane.Tick(at(14, 19, 30) + 1000)
	lane.Tick(at(14, 20, 0))
	if !slices.Contains(got, row("AlertSiegeStartAfter30Min", EdgeStart, FiringApplied)) ||
		!slices.Contains(got, row("SiegeProgressing", EdgeStart, FiringApplied)) {
		t.Fatalf("the next war's firings: %+v", got)
	}
	seen := map[Firing]int{}
	for _, firing := range got {
		if seen[firing]++; seen[firing] > 1 {
			t.Fatalf("%+v fired twice", firing)
		}
	}
}
