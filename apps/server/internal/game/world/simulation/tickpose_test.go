/*
===========================================================================

tickpose_test.go - keep the tick fast path aligned with the full movement read

===========================================================================
*/
package simulation

import "testing"

/*
================
TestTickPoseSeparatesWallAndSegmentTime

An explicit trajectory can cross into another region between the wall
sample and the tick. Reading the start twice would suppress the crossing.
================
*/
func TestTickPoseSeparatesWallAndSegmentTime(t *testing.T) {
	const wall, tick = 1000, 1200
	start := Spawn{RegionID: 0x5c5c, X: 1910, Z: 100}
	goal := Spawn{RegionID: start.RegionID + 1, X: 30, Z: start.Z}
	store := NewWorldStore()
	store.ConfigureGroundWalk(GroundWalkConfig{Now: func() int64 { return wall }})
	seed := func() WorldState { return DefaultWorldState(start) }
	key := WorldKey("test", "Crossing")
	if _, ok := store.LivePoseAt(key, tick); ok {
		t.Fatal("a missing world must fall through to the seeding path")
	}
	store.Update(key, seed, func(w *WorldState) {
		w.Spawn = goal
		w.MoveSegment = &MoveSegment{From: start, StartedAtMs: wall, ArrivesAtMs: tick + 200}
	})
	got, ok := store.LivePoseAt(key, tick)
	want := store.SnapshotAt(key, seed, tick).LiveSpawnAt(tick)
	if !ok || want.RegionID != goal.RegionID || got != want {
		t.Fatalf("tick pose %+v (%t), want crossing %+v", got, ok, want)
	}
}

/*
================
TestTickPoseGroundStepUsesEarlierClock

A future tick cannot push a ground walker past the wall clock. An older
tick cannot advance it to the later wall time. Neither read double-steps.
================
*/
func TestTickPoseGroundStepUsesEarlierClock(t *testing.T) {
	for _, wall := range []int64{1100, 1300} {
		const tick = 1200
		steps := 0
		store, now, seed, key := groundFixture(t, func(_ Spawn, owner NavOwner, to Spawn) (Spawn, NavOwner, bool) {
			steps++
			return to, owner, false
		})
		*now = wall
		got, ok := store.LivePoseAt(key, tick)
		want := store.SnapshotAt(key, seed, tick).LiveSpawnAt(tick)
		wantX := 10 + float64(min(tick, wall)-1000)*50/1000
		if !ok || steps != 1 || got != want || got.X != wantX {
			t.Fatalf("wall %d: got %+v after %d steps, want %+v at x=%g", wall, got, steps, want, wantX)
		}
	}
}
