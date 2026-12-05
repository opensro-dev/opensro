/*
===========================================================================

monsterstate_nestpark_test.go - a full nest arms no callback, and a
death re-arms it on its phase

A nest that cannot place anything is parked (scheduleNest): nothing of
it waits in the due heap. A death re-arms it with its once-a-second
phase caught up, so the respawn lands on the tick it lands on when
every idle second is visited.

===========================================================================
*/

package simulation

import "testing"

const (
	// parkIdleMs is how long the full nest stands before its monster dies.
	parkIdleMs = 60_000
	// parkRespawnMs is lifecycleNest's fixed respawn delay.
	parkRespawnMs = 10_000
)

/*
================
liveNestTicks

How many due-heap entries are still armed for nest index.
================
*/
func liveNestTicks(d *divisionMonsterState, index int) int {
	n := d.nests[index]
	armed := 0
	for _, tick := range d.due {
		if tick.group.hive == "" && tick.group.nest == index && n.scheduled != 0 && tick.dueMs == n.scheduled {
			armed++
		}
	}
	return armed
}

/*
================
TestFullNestParksAndDeathRearmsOnPhase
================
*/
func TestFullNestParksAndDeathRearmsOnPhase(t *testing.T) {
	w := newLifecycleWorld(t, lifecycleRef(1), lifecycleNest(100))
	first := w.expectLive(0, 1)[0]
	w.at(parkIdleMs)
	d := w.s.divs["division"]
	if n := d.nests[0]; !n.parked || liveNestTicks(d, 0) != 0 {
		t.Fatalf("full nest parked %v with %d armed callbacks, want parked with none", n.parked, liveNestTicks(d, 0))
	}
	w.kill(parkIdleMs, first.Gid)
	if n := d.nests[0]; n.parked || liveNestTicks(d, 0) != 1 {
		t.Fatalf("after a death parked %v with %d armed callbacks, want one armed", n.parked, liveNestTicks(d, 0))
	}
	w.expectLive(parkIdleMs+parkRespawnMs-1, 0)
	w.expectLive(parkIdleMs+parkRespawnMs, 1)
}

/*
================
TestCaughtUpPhaseKeepsWholePeriods
================
*/
func TestCaughtUpPhaseKeepsWholePeriods(t *testing.T) {
	for _, c := range []struct{ tick, now, want int64 }{
		{1000, 1500, 1000},
		{1000, 2000, 2000},
		{1000, 62_750, 62_000},
	} {
		if got := caughtUpPhase(c.tick, c.now); got != c.want {
			t.Fatalf("caughtUpPhase(%d, %d) = %d, want %d", c.tick, c.now, got, c.want)
		}
	}
}
