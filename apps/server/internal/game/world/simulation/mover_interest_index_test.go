/*
===========================================================================

mover_interest_index_test.go - candidate coverage and storage lifecycle

Compare indexed candidates with the actual live-pose visibility relation,
including segment interiors, displaced pending actors and original frames.

===========================================================================
*/

package simulation

import (
	"math"
	"reflect"
	"slices"
	"testing"

	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestMoverInterestCandidatesMatchLivePose
================
*/
func TestMoverInterestCandidatesMatchLivePose(t *testing.T) {
	const home = uint16(0x6060)
	const duration = int64(10000)
	const edge = worldgeom.OutdoorRegionSize
	cases := []struct {
		name string
		row  monster.MoverState
	}{
		{"multiple regions", monster.MoverState{
			Pose:     monster.Pose{RegionID: home, X: 100, Z: 100},
			From:     monster.Pose{RegionID: home, X: 100, Z: 100},
			To:       monster.Pose{RegionID: home + 6, X: 100, Z: 100},
			ArriveMs: duration,
		}},
		{"diagonal reverse", monster.MoverState{
			Pose:     monster.Pose{RegionID: home, X: 100, Z: 100},
			From:     monster.Pose{RegionID: home + 0x0606, X: 100, Z: 100},
			To:       monster.Pose{RegionID: home, X: 100, Z: 100},
			ArriveMs: duration,
		}},
		{"original frame overflow", monster.MoverState{
			Pose:     monster.Pose{RegionID: home, X: 100, Z: 100},
			From:     monster.Pose{RegionID: home, X: -3*edge + 100, Z: -2*edge + 100},
			To:       monster.Pose{RegionID: home, X: 5*edge + 100, Z: 4*edge + 100},
			ArriveMs: duration,
		}},
		{"settled displaced pending", monster.PendingMover{
			Pose: monster.Pose{RegionID: home, X: 5*edge + 100, Z: -2*edge + 100},
		}.Expand()},
		{"dungeon unbounded locals", monster.MoverState{
			Pose:     monster.Pose{RegionID: home | worldgeom.DungeonRegionBit},
			From:     monster.Pose{RegionID: home | worldgeom.DungeonRegionBit, X: -5 * edge},
			To:       monster.Pose{RegionID: home | worldgeom.DungeonRegionBit, X: 5 * edge},
			ArriveMs: duration,
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			storage := newMoverStorage(map[uint32]monster.MoverState{1: tc.row})
			storage.set(2, monster.PendingMover{Pose: monster.Pose{RegionID: 0x2020}}.Expand())
			for _, now := range []int64{-1, 0, 1000, 2500, 5000, 7500, duration, duration + 1} {
				actualLivePose := tc.row.LivePoseAt(now, nil)
				for _, offset := range []float64{-edge, -worldgeom.InterestBlockSize, 0, worldgeom.InterestBlockSize, edge} {
					viewer := worldgeom.RegionXZ{RegionID: actualLivePose.RegionID, X: actualLivePose.X + offset, Z: actualLivePose.Z}
					assertMoverInterestMatchesLivePose(t, storage, viewer, now)
				}
				viewer := worldgeom.RegionXZ{RegionID: actualLivePose.RegionID, X: actualLivePose.X, Z: actualLivePose.Z}
				if got := filteredMoverInterest(storage, viewer, now); !slices.Contains(got, uint32(1)) {
					t.Fatalf("at %d actual live pose %+v missing from candidates %v", now, actualLivePose, got)
				}
			}
		})
	}
}

/*
================
TestMoverInterestBoundsFalsePositivesAndDeduplication
================
*/
func TestMoverInterestBoundsFalsePositivesAndDeduplication(t *testing.T) {
	row := monster.MoverState{
		Pose:     monster.Pose{RegionID: 0x6060, X: 100, Z: 100},
		From:     monster.Pose{RegionID: 0x6060, X: 100, Z: 100},
		To:       monster.Pose{RegionID: 0x6666, X: 100, Z: 100},
		ArriveMs: 10000,
	}
	storage := newMoverStorage(map[uint32]monster.MoverState{1: row})
	corner := worldgeom.RegionXZ{RegionID: 0x6066, X: 100, Z: 100}
	if got := slices.Collect(storage.candidates(corner)); !reflect.DeepEqual(got, []uint32{1}) {
		t.Fatalf("bounds must include conservative corner once: %v", got)
	}
	if got := filteredMoverInterest(storage, corner, 5000); len(got) != 0 {
		t.Fatalf("actual live-pose filter admitted false positive: %v", got)
	}
	midpoint := worldgeom.RegionXZ{RegionID: 0x6363, X: 100, Z: 100}
	if got := slices.Collect(storage.candidates(midpoint)); !reflect.DeepEqual(got, []uint32{1}) {
		t.Fatalf("overlapping candidate buckets yielded duplicates: %v", got)
	}
	assertMoverInterestMatchesLivePose(t, storage, midpoint, 5000)
}

/*
================
TestDungeonReachYieldsSpanningMoverOnce

A dungeon query walks every dungeon bucket, and a mover whose segment
crosses dungeon regions sits in one bucket per endpoint: without the
dedupe an area skill would hit it once per bucket (#2139). A mover
standing outdoors is never in those buckets.
================
*/
func TestDungeonReachYieldsSpanningMoverOnce(t *testing.T) {
	spanning := monster.MoverState{
		Pose:     monster.Pose{RegionID: 0x8003, X: 10, Z: 10},
		From:     monster.Pose{RegionID: 0x8001, X: 10, Z: 10},
		To:       monster.Pose{RegionID: 0x8002, X: 10, Z: 10},
		ArriveMs: 10000,
	}
	settled := monster.PendingMover{Pose: monster.Pose{RegionID: 0x8001, X: 20, Z: 20}}.Expand()
	outdoor := monster.PendingMover{Pose: monster.Pose{RegionID: 0x6060, X: 20, Z: 20}}.Expand()
	storage := newMoverStorage(map[uint32]monster.MoverState{1: spanning, 2: settled, 3: outdoor})
	center := Spawn{RegionID: 0x8001, X: 10, Z: 10}
	var got []uint32
	for gid := range storage.livePosesWithinOutdoorReach(center, 100, 5000, nil) {
		got = append(got, gid)
	}
	slices.Sort(got)
	if !reflect.DeepEqual(got, []uint32{1, 2}) {
		t.Fatalf("dungeon walk yielded %v, want each dungeon mover once and no outdoor mover", got)
	}
}

/*
================
TestMoverInterestUpdateRemoveAndPendingStorage
================
*/
func TestMoverInterestUpdateRemoveAndPendingStorage(t *testing.T) {
	const gid = uint32(7)
	original := monster.PendingMover{Pose: monster.Pose{RegionID: 0x6060, X: 10, Z: 20}, Channel: 2}.Expand()
	storage := newMoverStorage(map[uint32]monster.MoverState{gid: original})
	if !storage.compact(gid) || storage.get(gid) != original {
		t.Fatal("index changed compact pending storage semantics")
	}
	near := worldgeom.RegionXZ{RegionID: 0x6060, X: 10, Z: 20}
	if got := slices.Collect(storage.candidates(near)); !reflect.DeepEqual(got, []uint32{gid}) {
		t.Fatalf("pending candidate missing: %v", got)
	}
	moving := original
	moving.From, moving.To = original.Pose, monster.Pose{RegionID: 0x6068, X: 10, Z: 20}
	moving.ArriveMs = 10000
	storage.set(gid, moving)
	if storage.compact(gid) || storage.get(gid) != moving {
		t.Fatal("pending to live transition lost state")
	}
	settled := monster.PendingMover{Pose: moving.To, Channel: 3}.Expand()
	storage.set(gid, settled)
	if !storage.compact(gid) || storage.get(gid) != settled {
		t.Fatal("live to displaced pending transition lost state")
	}
	if got := slices.Collect(storage.candidates(near)); len(got) != 0 {
		t.Fatalf("old pose/segment memberships survived replacement: %v", got)
	}
	far := worldgeom.RegionXZ{RegionID: settled.Pose.RegionID, X: settled.Pose.X, Z: settled.Pose.Z}
	storage.set(gid, settled)
	if got := slices.Collect(storage.candidates(far)); !reflect.DeepEqual(got, []uint32{gid}) {
		t.Fatalf("unchanged bounds update lost candidate: %v", got)
	}
	storage.remove(gid)
	storage.remove(gid)
	if _, exists := storage.lookup(gid); exists || storage.len() != 0 || len(storage.spatial) != 0 {
		t.Fatal("removal retained row or empty spatial buckets")
	}
	if got := slices.Collect(storage.candidates(far)); len(got) != 0 {
		t.Fatalf("removed identity survived: %v", got)
	}
	storage.set(gid, moving)
	storage.remove(gid)
	if len(storage.spatial) != 0 {
		t.Fatal("removal retained segment interior buckets")
	}
}

/*
================
TestMoverInterestLocalCandidatesAndNilStorage
================
*/
func TestMoverInterestLocalCandidatesAndNilStorage(t *testing.T) {
	var storage *moverStorage
	viewer := worldgeom.RegionXZ{RegionID: 0x6060}
	if storage.len() != 0 || len(slices.Collect(storage.candidates(viewer))) != 0 || storage.get(1) != (monster.MoverState{}) {
		t.Fatal("nil storage changed empty-map semantics")
	}
	storage.remove(1)
	for range storage.values() {
		t.Fatal("nil values yielded a row")
	}
	storage = newMoverStorage(nil)
	for gid := uint32(1); gid <= 4096; gid++ {
		storage.set(gid, monster.PendingMover{Pose: monster.Pose{RegionID: 0x2020}}.Expand())
	}
	storage.set(5000, monster.PendingMover{Pose: monster.Pose{RegionID: viewer.RegionID}}.Expand())
	storage.set(0, monster.PendingMover{Pose: monster.Pose{RegionID: viewer.RegionID}}.Expand())
	if got := slices.Collect(storage.candidates(viewer)); !reflect.DeepEqual(got, []uint32{5000}) {
		t.Fatalf("local candidates included remote dormant movers or zero identity: %v", got)
	}
	storage.set(5001, monster.PendingMover{Pose: monster.Pose{RegionID: viewer.RegionID}}.Expand())
	count := 0
	for range storage.candidates(viewer) {
		count++
		break
	}
	if count != 1 {
		t.Fatalf("candidate iterator did not stop: %d", count)
	}
	for _, dungeon := range []uint16{0xe060, 0xe061} {
		storage.set(uint32(dungeon), monster.PendingMover{Pose: monster.Pose{RegionID: dungeon}}.Expand())
	}
	if got := slices.Collect(storage.candidates(worldgeom.RegionXZ{RegionID: 0xe060, X: -10000})); !reflect.DeepEqual(got, []uint32{0xe060}) {
		t.Fatalf("dungeon candidates crossed region or outdoor plane: %v", got)
	}
}

/*
================
TestMoverBlockIndexMembershipAcrossSwapRemove

The block index keys membership by slot (#2133): a remove swaps
the last row into the hole, and membership - the member sets, the
per-slot entries and the segment sweep - must still answer exactly
the live poses afterwards: the departed gid nowhere, the swapped
row in its own block, and a segment carrier re-placed by the sweep
as time carries it into its destination block.
================
*/
func TestMoverBlockIndexMembershipAcrossSwapRemove(t *testing.T) {
	settled := func(region uint16, x, z float64) monster.MoverState {
		return monster.PendingMover{Pose: monster.Pose{RegionID: region, X: x, Z: z}}.Expand()
	}
	carrier := monster.MoverState{
		Pose:     monster.Pose{RegionID: 0x6860, X: 10, Z: 10},
		From:     monster.Pose{RegionID: 0x6860, X: 10, Z: 10},
		To:       monster.Pose{RegionID: 0x7868, X: 10, Z: 10},
		ArriveMs: 10000,
	}
	storage := newMoverStorage(map[uint32]monster.MoverState{
		1: settled(0x6060, 10, 10),
		2: settled(0x6068, 10, 10),
		3: carrier,
		4: settled(0x7070, 10, 10),
		5: settled(0x6060, 20, 20),
	})
	assertMembership := func(now int64) {
		t.Helper()
		want := map[worldgeom.InterestBlock]map[uint32]bool{}
		for gid, row := range storage.values() {
			pose := row.LivePoseAt(now, nil)
			block := worldgeom.InterestBlockAt(worldgeom.RegionXZ{RegionID: pose.RegionID, X: pose.X, Z: pose.Z})
			if want[block] == nil {
				want[block] = map[uint32]bool{}
			}
			want[block][gid] = true
		}
		placed, wanted := 0, 0
		for _, set := range want {
			wanted += len(set)
		}
		for at, stored := range storage.blocks.keys {
			if stored == 0 || storage.blocks.lists[at] < 0 {
				continue
			}
			block := storage.blocks.blocks[at]
			for _, gid := range storage.blocks.blockLists[storage.blocks.lists[at]] {
				if !want[block][gid] {
					t.Fatalf("at %d: gid %d indexed in %+v, live poses say %+v", now, gid, block, want)
				}
				placed++
			}
		}
		for block, set := range want {
			for gid := range set {
				found := false
				if at := storage.blocks.find(block); at >= 0 && storage.blocks.lists[at] >= 0 {
					found = slices.Contains(storage.blocks.blockLists[storage.blocks.lists[at]], gid)
				}
				if !found {
					t.Fatalf("at %d: gid %d missing from its live block %+v", now, gid, block)
				}
			}
		}
		if placed != wanted {
			t.Fatalf("at %d: %d memberships for %d live rows", now, placed, wanted)
		}
		for i := range storage.slots {
			slot := uint32(i)
			gid := storage.slots[i].gid
			if !storage.blocks.inBlockBySlot[slot] {
				t.Fatalf("at %d: slot %d (gid %d) carries no block entry", now, slot, gid)
			}
			pose := storage.get(gid).LivePoseAt(now, nil)
			block := worldgeom.InterestBlockAt(worldgeom.RegionXZ{RegionID: pose.RegionID, X: pose.X, Z: pose.Z})
			if storage.blocks.blockBySlot[slot] != block {
				t.Fatalf("at %d: slot %d (gid %d) entry %+v, live block %+v", now, slot, gid, storage.blocks.blockBySlot[slot], block)
			}
		}
	}

	storage.reconcileBlocks(0)
	assertMembership(0)

	// Seeded ascending, gid 2 sits mid-slice: removing it swaps
	// gid 5's row into its slot.
	storage.remove(2)
	storage.reconcileBlocks(0)
	assertMembership(0)
	for at, stored := range storage.blocks.keys {
		if stored == 0 || storage.blocks.lists[at] < 0 {
			continue
		}
		if slices.Contains(storage.blocks.blockLists[storage.blocks.lists[at]], 2) {
			t.Fatalf("departed gid 2 still indexed in %+v", storage.blocks.blocks[at])
		}
	}

	// Time carries the segment row into its destination block on
	// the sweep alone (no row write in between).
	storage.reconcileBlocks(10000)
	assertMembership(10000)

	// A dirty note still re-places after the swap: gid 4 settles
	// somewhere else entirely.
	storage.set(4, settled(0x7878, 10, 10))
	storage.reconcileBlocks(10000)
	assertMembership(10000)
}

/*
================
filteredMoverInterest
================
*/
func filteredMoverInterest(storage *moverStorage, viewer worldgeom.RegionXZ, now int64) []uint32 {
	var out []uint32
	for gid := range storage.candidates(viewer) {
		row, exists := storage.lookup(gid)
		if !exists {
			continue
		}
		actualLivePose := row.LivePoseAt(now, nil)
		position := worldgeom.RegionXZ{RegionID: actualLivePose.RegionID, X: actualLivePose.X, Z: actualLivePose.Z}
		if worldgeom.InterestVisible(viewer, position) {
			out = append(out, gid)
		}
	}
	slices.Sort(out)
	return out
}

/*
================
assertMoverInterestMatchesLivePose
================
*/
func assertMoverInterestMatchesLivePose(t *testing.T, storage *moverStorage, viewer worldgeom.RegionXZ, now int64) {
	t.Helper()
	var want []uint32
	for gid, row := range storage.values() {
		actualLivePose := row.LivePoseAt(now, nil)
		position := worldgeom.RegionXZ{RegionID: actualLivePose.RegionID, X: actualLivePose.X, Z: actualLivePose.Z}
		if worldgeom.InterestVisible(viewer, position) {
			want = append(want, gid)
		}
	}
	slices.Sort(want)
	if got := filteredMoverInterest(storage, viewer, now); !reflect.DeepEqual(got, want) {
		t.Fatalf("at %d viewer %+v indexed %v, actual live-pose scan %v", now, viewer, got, want)
	}
}

/*
================
BenchmarkMoverStorageWalkCommit

A walking monster's commit: each one starts a new 10 m segment, the
cost every movement commit pays to keep both grids filed.
================
*/
func BenchmarkMoverStorageWalkCommit(b *testing.B) {
	row := monster.MoverState{Pose: monster.Pose{RegionID: 0x62a8, X: 960, Z: 960}}
	s := newMoverStorage(map[uint32]monster.MoverState{1: row})
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		angle := float64(i) * 0.25
		row.From = row.Pose
		row.To = row.Pose
		row.To.X = 960 + 400*math.Cos(angle)
		row.To.Z = 960 + 400*math.Sin(angle)
		row.Pose = row.To
		row.DepartMs, row.ArriveMs = int64(i), int64(i)+1000
		s.set(1, row)
	}
}

// BenchmarkPopulationIndexRebuild exercises a login after a long empty shard.
func BenchmarkPopulationIndexRebuild(b *testing.B) {
	const population = 22000
	storage := newMoverStorage(nil)
	for i := range population {
		pose := monster.Pose{RegionID: uint16(0x5050 + (i % 48) + ((i/48)%48)*256), X: 10, Z: 10}
		storage.set(uint32(i+1), monster.PendingMover{Pose: pose}.Expand())
	}
	storage.reconcileBlocks(0)
	b.ReportAllocs()
	b.ResetTimer()
	for i := range b.N {
		storage.blocks.built = false
		storage.reconcileBlocks(int64(i))
	}
}
