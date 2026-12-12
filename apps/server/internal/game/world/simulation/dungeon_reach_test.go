/*
===========================================================================

dungeon_reach_test.go - combat reach across dungeon cells and regions

===========================================================================
*/
package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
dungeonCrowd

Signed local coordinates on several cave floors, with a short moving
segment through the query and a settled target at the same grid position
in a different region.
================
*/
func dungeonCrowd() *moverStorage {
	rows := make(map[uint32]monster.MoverState)
	for i := range 8192 {
		p := monster.Pose{RegionID: 0x8001 + uint16(i%8), X: float64((i%128)-64) * 160, Z: float64((i/128)-32) * 160}
		rows[uint32(i+1)] = monster.PendingMover{Pose: p}.Expand()
	}
	rows[9001] = monster.MoverState{Pose: monster.Pose{RegionID: 0x8002}, From: monster.Pose{RegionID: 0x8002, X: 900}, To: monster.Pose{RegionID: 0x8002, X: -1500}, ArriveMs: 1000}
	rows[9002] = monster.PendingMover{Pose: monster.Pose{RegionID: 0x8001, X: 1620}}.Expand()
	return newMoverStorage(rows)
}

/*
================
TestDungeonReachMatchesFullScan
================
*/
func TestDungeonReachMatchesFullScan(t *testing.T) {
	s := dungeonCrowd()
	center := Spawn{RegionID: 0x8002, X: -300}
	for _, now := range []int64{0, 500, 1000} {
		for _, reach := range []float64{0, 300, 100000} {
			got := map[uint32]bool{}
			for gid := range s.livePosesWithinOutdoorReach(center, reach, now, nil) {
				if got[gid] {
					t.Fatalf("duplicate mover %d", gid)
				}
				got[gid] = true
			}
			for _, slot := range s.slots {
				pose := slot.rec.livePoseAt(now, nil)
				if WorldDistance2D(center, Spawn{RegionID: pose.RegionID, X: pose.X, Z: pose.Z}) <= reach && !got[slot.gid] {
					t.Fatalf("missed mover %d at %d with reach %v", slot.gid, now, reach)
				}
			}
			if reach == 300 && len(got) > 256 {
				t.Fatalf("short reach visited %d movers", len(got))
			}
		}
	}
}

/*
================
TestDungeonReachMovesAndRemovesExceptionalLeg
================
*/
func TestDungeonReachMovesAndRemovesExceptionalLeg(t *testing.T) {
	const gid = 42
	start := monster.Pose{RegionID: 0x8001, X: -18000}
	end := monster.Pose{RegionID: 0x8001, X: 18000}
	storage := newMoverStorage(map[uint32]monster.MoverState{})
	center := Spawn{RegionID: start.RegionID}
	check := func(want int) {
		t.Helper()
		count := 0
		for range storage.livePosesWithinOutdoorReach(center, 1, 500, nil) {
			count++
		}
		if count != want {
			t.Fatalf("visited %d movers, want %d", count, want)
		}
	}
	storage.set(gid, monster.MoverState{Pose: start, From: start, To: end, ArriveMs: 1000})
	if len(storage.reach) > 2 {
		t.Fatalf("long leg filled %d cells", len(storage.reach))
	}
	check(1)
	storage.set(gid, monster.PendingMover{Pose: end}.Expand())
	check(0)
	storage.set(gid, monster.PendingMover{Pose: monster.Pose{RegionID: start.RegionID}}.Expand())
	check(1)
	storage.remove(gid)
	check(0)
}

/*
================
BenchmarkDungeonReach
================
*/
func BenchmarkDungeonReach(b *testing.B) {
	s := dungeonCrowd()
	center := Spawn{RegionID: 0x8002, X: -300}
	b.ReportAllocs()
	for b.Loop() {
		count := 0
		for range s.livePosesWithinOutdoorReach(center, 300, 500, nil) {
			count++
		}
		if count < 2 {
			b.Fatal(count)
		}
	}
}
