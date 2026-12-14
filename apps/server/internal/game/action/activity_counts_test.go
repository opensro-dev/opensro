/*
===========================================================================

activity_counts_test.go - calendar isolation and absent features

===========================================================================
*/
package action

import "testing"

/*
================
TestActivityCountsByDivision
================
*/
func TestActivityCountsByDivision(t *testing.T) {
	rt := &Runtime{styria: &styriaEvent{}, pvpDuel: &pvpDuelEvent{}}
	rt.flagWar.registrants = map[string]FlagWarRegistrant{"1": {Division: "a"}, "2": {Division: "b"}}
	counts := rt.ActivityCounts("a")
	if _, ok := counts["battle-arena"]; ok || counts["capture-the-flag"] != 1 || len(counts) != 4 {
		t.Fatal(counts)
	}
}
