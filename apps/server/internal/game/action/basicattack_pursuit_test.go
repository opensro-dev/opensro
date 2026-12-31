/*
===========================================================================

basicattack_pursuit_test.go - the range entry's walk finish (#6419)

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

const (
	// A 100-unit run east from x 0 to x 100, one unit a millisecond.
	leadWalkStartMs   int64  = 1000
	leadWalkArrivesMs int64  = 1100
	leadRegion        uint16 = 0x62a8
)

/*
================
leadWalk

A world on a ground walk from x 0 to x 100, arriving at leadWalkArrivesMs.
================
*/
func leadWalk(ground bool) simulation.WorldState {
	from := simulation.Spawn{RegionID: leadRegion, X: 0, Z: 0}
	return simulation.WorldState{
		Spawn:       simulation.Spawn{RegionID: leadRegion, X: 100, Z: 0},
		MoveSegment: &simulation.MoveSegment{Ground: ground, From: from, StartedAtMs: leadWalkStartMs, ArrivesAtMs: leadWalkArrivesMs},
	}
}

/*
================
TestRangeEntryFinishesTheClientsLastMomentOfWalk
================
*/
func TestRangeEntryFinishesTheClientsLastMomentOfWalk(t *testing.T) {
	ahead := simulation.Spawn{RegionID: leadRegion, X: 130, Z: 0}
	behind := simulation.Spawn{RegionID: leadRegion, X: 10, Z: 0}
	cases := []struct {
		name   string
		on     bool
		ground bool
		target simulation.Spawn
		nowMs  int64
		want   int64
	}{
		{"off is native: stop where the caster is", false, true, ahead, 1070, 1070},
		{"on: the last 30 ms of walk finish at the goal", true, true, ahead, 1070, leadWalkArrivesMs},
		{"on: a cast pressed mid-walk keeps the stop", true, true, ahead, leadWalkArrivesMs - castFinishWalkMaxMs - 1, leadWalkArrivesMs - castFinishWalkMaxMs - 1},
		{"on: a goal past the target never leaves reach", true, true, behind, 1070, 1070},
		{"on: a non-ground segment keeps the stop", true, false, ahead, 1070, 1070},
	}
	for _, c := range cases {
		rt := &Runtime{CastFinishesWalk: c.on}
		if got := rt.rangeEntrySettleMs(leadWalk(c.ground), c.target, c.nowMs); got != c.want {
			t.Errorf("%s: settle at %d, want %d", c.name, got, c.want)
		}
	}
}
