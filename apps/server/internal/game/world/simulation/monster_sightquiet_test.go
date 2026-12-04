/*
===========================================================================

monster_sightquiet_test.go - an empty scan sleeps until a target could
be in sight, and a jumping target wakes every quiet monster

===========================================================================
*/

package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

const (
	// quietTestRegion is any outdoor region; monster and targets share it.
	quietTestRegion = 0x6060
	quietTestSight  = 100.0
	quietTestNow    = int64(500000)
	quietTestGid    = uint32(77)
)

/*
================
quietTestTarget

A target standing dx units east of x 500.
================
*/
func quietTestTarget(gid uint32, dx float64) playerPose {
	return playerPose{Gid: gid, Pose: Spawn{RegionID: quietTestRegion, X: 500 + dx, Z: 500}}
}

/*
================
TestSightQuietUntilFollowsTheNearestTarget
================
*/
func TestSightQuietUntilFollowsTheNearestTarget(t *testing.T) {
	from := monster.Pose{RegionID: quietTestRegion, X: 500, Z: 500}
	// 300 units past sight at the top speed.
	gapMs := int64(300 / sightQuietTopSpeed * msPerSecond)
	cases := []struct {
		name    string
		players []playerPose
		want    int64
	}{
		{"in sight keeps the native cadence", []playerPose{quietTestTarget(1, quietTestSight/2)}, 0},
		{"the gap at top speed", []playerPose{quietTestTarget(1, quietTestSight+300)}, quietTestNow + gapMs},
		{"the nearest of two decides", []playerPose{quietTestTarget(1, 5000), quietTestTarget(2, quietTestSight+300)}, quietTestNow + gapMs},
		{"far away is capped", []playerPose{quietTestTarget(1, 50000)}, quietTestNow + sightQuietMaxMs},
		{"nobody is capped", nil, quietTestNow + sightQuietMaxMs},
		{"a companion is no target", []playerPose{{Gid: 3, OwnerGid: 1, Pose: Spawn{RegionID: quietTestRegion, X: 505, Z: 500}}}, quietTestNow + sightQuietMaxMs},
	}
	for _, c := range cases {
		if got := sightQuietUntil(from, c.players, quietTestSight, quietTestNow); got != c.want {
			t.Fatalf("%s: quiet until %d, want %d", c.name, got, c.want)
		}
	}
}

/*
================
TestSightQuietPushesTheDueAndExpires
================
*/
func TestSightQuietPushesTheDueAndExpires(t *testing.T) {
	state := &divisionMonsterState{sightQuiet: map[uint32]int64{quietTestGid: quietTestNow + 1000}}
	if got := state.sightQuietDue(quietTestGid, quietTestNow+200, quietTestNow); got != quietTestNow+1000 {
		t.Fatalf("due %d, want the quiet's end", got)
	}
	if got := state.sightQuietDue(quietTestGid, quietTestNow+1500, quietTestNow); got != quietTestNow+1500 {
		t.Fatalf("a due past the quiet moved to %d", got)
	}
	if got := state.sightQuietDue(quietTestGid, quietTestNow+1200, quietTestNow+1000); got != quietTestNow+1200 {
		t.Fatalf("an expired quiet still held the due at %d", got)
	}
	if _, held := state.sightQuiet[quietTestGid]; held {
		t.Fatal("an expired quiet was kept")
	}
}

/*
================
TestSightQuietWatchCatchesJumps

A target walking within the speed bound leaves the quiet; one that
appears or covers more ground than the bound allows is a jump.
================
*/
func TestSightQuietWatchCatchesJumps(t *testing.T) {
	const stepMs = 100
	walk := sightQuietTopSpeed * stepMs / msPerSecond
	state := &divisionMonsterState{sightQuietSeen: map[uint32]sightQuietWatch{
		1: {pose: quietTestTarget(1, 0).Pose, atMs: quietTestNow},
	}}
	later := quietTestNow + stepMs
	if state.sightQuietJumped([]playerPose{quietTestTarget(1, walk)}, later) {
		t.Fatal("a target within the speed bound counted as a jump")
	}
	if !state.sightQuietJumped([]playerPose{quietTestTarget(1, 10*walk)}, later) {
		t.Fatal("a teleport did not count as a jump")
	}
	if !state.sightQuietJumped([]playerPose{quietTestTarget(1, 0), quietTestTarget(2, 0)}, later) {
		t.Fatal("a target new to the watch did not count as a jump")
	}
}
