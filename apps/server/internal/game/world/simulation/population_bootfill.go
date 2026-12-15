/*
===========================================================================

population_bootfill.go - the boot fill, run without waiting for the clock

A fresh world holds no monsters. The population passes place them: each
nest and hive is visited on its native one-second callback and places at
most one monster per visit once its timer has elapsed, so a nest fills
over several visits. The passes ran on the world's tick, one every
100 ms of real time, and the GameWorld's readiness waited for them. On
the live shard's restart of 2026-11-30 the server was listening 12.5 s
after it started and ready after 58.8 s: "population settled after
46.2s". Every release paid those 46 s as downtime.

Nothing in them needs real time. The passes read the time they are
given, and the whole shipped world's fill is 0.4 s of work (47,000
monsters in 241 passes, measured 2026-12-02 on the test world, which
places without the ground lookup; a live placement cost about 57 us on
2026-10-07).

RunBootFill runs the same passes, at the tick's cadence, against a clock
it drives itself: the span of world time that ends at the moment the
ticker starts. The world then begins as one that has been up for that
span, which is what the waiting produced, and the ticker's first pass
follows the last driven one with no gap to catch up on.

===========================================================================
*/
package simulation

import "time"

/*
================
MonsterState.RunBootFill

Runs one population pass per step over the span of world time that ends
at endMs, the last one at endMs itself, and returns how many it ran.
The caller is the world's composition, before its ticker starts: endMs
is the wall clock then, so no pass carries a time the first tick will
not have reached.

A population that has already had a pass is left alone (0): its clock
has been somewhere, and passes from before that would run it backwards.
A fill the span does not settle goes on under the ticker, as every fill
did before; PopulationSettled says which it was.
================
*/
func (s *MonsterState) RunBootFill(endMs int64, span, step time.Duration) int {
	stepMs := step.Milliseconds()
	if stepMs <= 0 || span < 0 || s.populationHasRun() {
		return 0
	}
	// This pass runs before listeners. Guard the marker with the same
	// lock as the spawn callback, including on an aborted boot.
	s.setBootFilling(true)
	defer s.setBootFilling(false)
	steps := span.Milliseconds() / stepMs
	for remaining := steps; remaining >= 0; remaining-- {
		s.AdvancePopulation(endMs - remaining*stepMs)
	}
	return int(steps) + 1
}

/*
================
MonsterState.populationHasRun

Whether any population of any division has had a pass.
================
*/
func (s *MonsterState) populationHasRun() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, key := range s.populationKeys() {
		state := s.populationForLease(key.division, key.lease)
		if state != nil && state.populationTicked {
			return true
		}
	}
	return false
}
