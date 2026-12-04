/*
===========================================================================

monster_statics_test.go - a roster change drops only its own region's
static row

===========================================================================
*/

package simulation

import (
	"slices"
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

const (
	// staticsNearGid and staticsFarGid are static in their regions;
	// staticsSpawnGid gains a mover in the far region.
	staticsNearGid  = 1
	staticsFarGid   = 2
	staticsSpawnGid = 3
)

/*
================
newStaticsState
================
*/
func newStaticsState() (*divisionMonsterState, uint16, uint16) {
	state := &divisionMonsterState{instances: newMonsterStorage(nil), movers: newMoverStorage(nil),
		byRegion: map[uint16][]uint32{}}
	near := uint16(interestScanRegion)
	far := uint16(interestScanRegion + 0x400)
	state.listRegionGid(near, staticsNearGid)
	state.listRegionGid(far, staticsFarGid)
	state.listRegionGid(far, staticsSpawnGid)
	return state, near, far
}

/*
================
TestRosterChangeDropsOnlyItsRegion
================
*/
func TestRosterChangeDropsOnlyItsRegion(t *testing.T) {
	state, near, far := newStaticsState()
	state.regionStatics(near)
	state.regionStatics(far)
	before := state.interestStaticsNow()

	state.movers.set(staticsSpawnGid, monster.MoverState{Pose: monster.Pose{RegionID: far}})
	after := state.interestStaticsNow()
	if after == before {
		t.Fatal("a mover arriving for a listed gid left the statics stamp unchanged")
	}
	if _, built := state.interestStatics[near]; !built {
		t.Fatal("a roster change in the far region dropped the near row")
	}
	if got := state.regionStatics(far); !slices.Equal(got, []uint32{staticsFarGid}) {
		t.Fatalf("far statics = %v, want [%d]", got, staticsFarGid)
	}
	if got := state.regionStatics(near); !slices.Equal(got, []uint32{staticsNearGid}) {
		t.Fatalf("near statics = %v, want [%d]", got, staticsNearGid)
	}
}

/*
================
TestOverflowedRosterJournalStillAnswers
================
*/
func TestOverflowedRosterJournalStillAnswers(t *testing.T) {
	state, near, far := newStaticsState()
	state.regionStatics(near)
	for gid := uint32(100); gid < 100+maxRosterJournal+1; gid++ {
		state.movers.set(gid, monster.MoverState{})
	}
	state.movers.set(staticsSpawnGid, monster.MoverState{})
	if got := state.regionStatics(far); !slices.Equal(got, []uint32{staticsFarGid}) {
		t.Fatalf("far statics after overflow = %v, want [%d]", got, staticsFarGid)
	}
	if got := state.regionStatics(near); !slices.Equal(got, []uint32{staticsNearGid}) {
		t.Fatalf("near statics after overflow = %v, want [%d]", got, staticsNearGid)
	}
}

/*
================
TestDespawnDropsItsRegionAndForgetsTheGid
================
*/
func TestDespawnDropsItsRegionAndForgetsTheGid(t *testing.T) {
	state, near, far := newStaticsState()
	state.regionStatics(near)
	state.regionStatics(far)
	state.removeRegionGid(far, staticsFarGid)
	if _, listed := state.listedRegion[staticsFarGid]; listed {
		t.Fatal("an unlisted gid is still remembered")
	}
	if _, built := state.interestStatics[near]; !built {
		t.Fatal("a despawn in the far region dropped the near row")
	}
	if got := state.regionStatics(far); !slices.Equal(got, []uint32{staticsSpawnGid}) {
		t.Fatalf("far statics = %v, want [%d]", got, staticsSpawnGid)
	}
}
