/*
===========================================================================

monster_dormancy_census.go - why each due actor stayed awake

Every reschedule asks dormancyVerdict whether the actor may sleep and
counts the answer here, per division, under the state lock the
verdict already holds. The leg drains the counts into its census at
its end, so /transport/metrics and sro-tickbudget name the refusal
that keeps each polled actor in the behaviour queue (#4587): a tick
cost that is a population the server keeps awake shows up as the
rule that keeps it, not as a guess from a stack.

===========================================================================
*/

package simulation

// dormancyTacticsRedirect is the nest tactics mask that keeps an actor
// awake: the vehicle redirect (0x4) and the job redirect (0x80).
const dormancyTacticsRedirect = 0x84

/*
================
dormancyRefusal

A due actor's dormancy verdict: dormancySlept, or the first refusal
that kept it awake.
================
*/
type dormancyRefusal uint8

const (
	dormancySlept dormancyRefusal = iota
	dormancyOff
	dormancyNotPending
	dormancyNoFeature
	dormancyNoCell
	dormancyKeptAwake
	dormancyFloorAwake
	dormancyNotCompact
	dormancyGone
	dormancyUnique
	dormancySummoned
	dormancyDetached
	dormancyTactics
	dormancyHurt
	dormancyMoving
	dormancyContributions
	dormancySummons

	dormancyRefusalCount
)

// dormancyRefusalNames names each verdict for the metrics keys.
var dormancyRefusalNames = [dormancyRefusalCount]string{
	dormancySlept:         "slept",
	dormancyOff:           "off",
	dormancyNotPending:    "not_pending",
	dormancyNoFeature:     "no_feature",
	dormancyNoCell:        "no_cell",
	dormancyKeptAwake:     "kept_awake",
	dormancyFloorAwake:    "floor_awake",
	dormancyNotCompact:    "not_compact",
	dormancyGone:          "gone",
	dormancyUnique:        "unique",
	dormancySummoned:      "summoned",
	dormancyDetached:      "detached",
	dormancyTactics:       "tactics",
	dormancyHurt:          "hurt",
	dormancyMoving:        "moving",
	dormancyContributions: "contributions",
	dormancySummons:       "summons",
}

/*
================
MonsterState.drainSleepCensus

Adds the division's verdict counts since the last drain to into and
zeroes them, across every population of the division.
================
*/
func (s *MonsterState) drainSleepCensus(division string, into *[dormancyRefusalCount]int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, key := range s.populationKeys() {
		if key.division != division {
			continue
		}
		state := s.populationForLease(key.division, key.lease)
		if state == nil {
			continue
		}
		for verdict, count := range state.sleepCensus {
			into[verdict] += int(count)
		}
		state.sleepCensus = [dormancyRefusalCount]uint64{}
	}
}
