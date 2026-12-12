/*
===========================================================================

mover_interest_index.go - conservative live mover candidates for interest

Storage commits index the settled pose and every region crossed by the active
segment bounds. Viewer queries inspect local buckets without expanding dormant
movers. The population owner holds its mutex throughout updates and iteration.

Two grids hold the same movers. The sector grid (one 192 m outdoor region a
bucket) serves the viewer scans. The reach grid cuts each sector into
moverReachCellsPerSector cells a side and serves the combat reach query
(livePosesWithinOutdoorReach): an area skill reaching a few metres used to
visit every monster of the sectors it touched. On the live shard that walk
was 3.7 of the 5.0 s area skills spent in a 30 s capture, 26 ms a tick
(2026-12-12), almost all of it map lookups for monsters far out of reach.

===========================================================================
*/

package simulation

import (
	"iter"
	"math"

	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// maxOutdoorReachSectorBuckets caps the sector window a reach query
	// walks before it falls back to the whole table.
	maxOutdoorReachSectorBuckets = 64

	// moverReachCellsPerSector cuts a sector into this many reach cells a
	// side: 24 m cells, so a 30 m reach walks 9 to 16 cells of a few
	// monsters each instead of one to four whole sectors.
	moverReachCellsPerSector = 8

	// moverReachCellSize is a reach cell's side in grid units.
	moverReachCellSize = worldgeom.OutdoorRegionSize / moverReachCellsPerSector

	// maxOutdoorReachCellBuckets caps the reach-cell window; a longer
	// reach walks the sector window instead.
	maxOutdoorReachCellBuckets = 64

	// moverReachSeenStack is how many spanning gids one query deduplicates
	// without allocating a set.
	moverReachSeenStack = 16
)

/*
================
moverInterestRegion

Continuous outdoor grid coordinates preserve original-frame local overflow.
The viewer grid retains dungeon region ids. Combat uses a separate plane
for dungeon cells, with the same sector offsets as worldgeom.Distance.
================
*/
type moverInterestRegion struct {
	dungeon uint16
	x, z    int
}

/*
================
moverInterestBounds

Pose remains indexed independently of the segment. The rectangle includes
interior crossings, and its conservative corners are filtered by LivePoseAt.
================
*/
type moverInterestBounds struct {
	pose, low, high moverInterestRegion
	dungeonCells    bool
}

/*
================
moverInterestIndex
================
*/
//
// Each entry records whether its mover is listed in more than one region
// (a segment that crosses a boundary): only those can reach a scan twice.
type moverInterestIndex map[moverInterestRegion]map[uint32]bool

/*
================
moverInterestRegionAt
================
*/
func moverInterestRegionAt(position worldgeom.RegionXZ) moverInterestRegion {
	return moverInterestCellAt(position, worldgeom.OutdoorRegionSize)
}

/*
================
moverInterestCellAt

The viewer grid keeps one bucket per dungeon region. On the finer grid,
ExpandGrid preserves the delta between any two dungeon positions, including
negative local coordinates. The plane bit keeps outdoor movers separate.
================
*/
func moverInterestCellAt(position worldgeom.RegionXZ, size float64) moverInterestRegion {
	var plane uint16
	if worldgeom.IsDungeonRegion(position.RegionID) {
		if size != moverReachCellSize {
			return moverInterestRegion{dungeon: position.RegionID}
		}
		plane = worldgeom.DungeonRegionBit
	}
	grid := worldgeom.ExpandGrid(position)
	return moverInterestRegion{
		dungeon: plane,
		x:       int(math.Floor(grid.X / size)),
		z:       int(math.Floor(grid.Z / size)),
	}
}

/*
================
moverInterestBoundsFor

Segment validity matches LivePoseAt, including elapsed segments whose To pose
remains authoritative until a later commit clears the movement channel.
================
*/
func moverInterestBoundsFor(row monster.MoverState) moverInterestBounds {
	return moverInterestBoundsSized(row, worldgeom.OutdoorRegionSize)
}

/*
================
moverInterestBoundsSized

moverInterestBoundsFor on a grid of size-unit cells.
================
*/
func moverInterestBoundsSized(row monster.MoverState, size float64) moverInterestBounds {
	pose := moverInterestCellAt(worldgeom.RegionXZ{RegionID: row.Pose.RegionID, X: row.Pose.X, Z: row.Pose.Z}, size)
	bounds := moverInterestBounds{pose: pose, low: pose, high: pose}
	if row.ArriveMs <= row.DepartMs {
		return bounds
	}
	from := moverInterestCellAt(worldgeom.RegionXZ{RegionID: row.From.RegionID, X: row.From.X, Z: row.From.Z}, size)
	to := moverInterestCellAt(worldgeom.RegionXZ{RegionID: row.To.RegionID, X: row.To.X, Z: row.To.Z}, size)
	bounds.low, bounds.high = from, to
	if size == moverReachCellSize && (from.dungeon != 0 || to.dungeon != 0) {
		// A cross-region segment can normalize across a sector seam. Keep
		// those and exceptionally long legs in the always-visited bucket.
		width := math.Abs(float64(from.x)-float64(to.x)) + 1
		depth := math.Abs(float64(from.z)-float64(to.z)) + 1
		if row.From.RegionID != row.To.RegionID || width*depth > maxOutdoorReachCellBuckets {
			// Keep an outdoor endpoint available to outdoor queries as well.
			if from.dungeon != 0 {
				bounds.low = dungeonOverflowCell()
			}
			if to.dungeon != 0 {
				bounds.high = dungeonOverflowCell()
			}
			return bounds
		}
		bounds.dungeonCells = true
	}
	if bounds.dungeonCells || from.dungeon == 0 && to.dungeon == 0 {
		bounds.low.x, bounds.high.x = min(from.x, to.x), max(from.x, to.x)
		bounds.low.z, bounds.high.z = min(from.z, to.z), max(from.z, to.z)
	}
	return bounds
}

/*
================
regions

Each region is yielded once, even when Pose overlaps the segment rectangle.
Dungeon transitions are admitted elsewhere; retain both endpoint regions.
================
*/
func (bounds moverInterestBounds) regions() iter.Seq[moverInterestRegion] {
	return func(yield func(moverInterestRegion) bool) {
		if !yield(bounds.pose) {
			return
		}
		if !bounds.dungeonCells && (bounds.low.dungeon != 0 || bounds.high.dungeon != 0) {
			if bounds.low != bounds.pose && !yield(bounds.low) {
				return
			}
			if bounds.high != bounds.pose && bounds.high != bounds.low {
				yield(bounds.high)
			}
			return
		}
		for x := bounds.low.x; x <= bounds.high.x; x++ {
			for z := bounds.low.z; z <= bounds.high.z; z++ {
				region := moverInterestRegion{dungeon: bounds.low.dungeon, x: x, z: z}
				if region != bounds.pose && !yield(region) {
					return
				}
			}
		}
	}
}

/*
================
add
================
*/
func (index *moverInterestIndex) add(gid uint32, bounds moverInterestBounds) {
	if *index == nil {
		*index = make(moverInterestIndex)
	}
	regions := 0
	for range bounds.regions() {
		regions++
	}
	for region := range bounds.regions() {
		if (*index)[region] == nil {
			(*index)[region] = make(map[uint32]bool)
		}
		(*index)[region][gid] = regions > 1
	}
}

/*
================
move

Re-file a mover whose bounds may have changed; a mover new to the index
(existed false) is only added.
================
*/
func (index *moverInterestIndex) move(gid uint32, before, after moverInterestBounds, existed bool) {
	if existed && before == after {
		return
	}
	if existed {
		index.remove(gid, before)
	}
	index.add(gid, after)
}

/*
================
remove
================
*/
func (index moverInterestIndex) remove(gid uint32, bounds moverInterestBounds) {
	for region := range bounds.regions() {
		delete(index[region], gid)
		if len(index[region]) == 0 {
			delete(index, region)
		}
	}
}

/*
================
moverCandidateRegions

The viewer's region and, outdoors, its eight neighbours: the regions whose
movers candidates and the population interest scan visit.
================
*/
func moverCandidateRegions(viewer worldgeom.RegionXZ) moverInterestBounds {
	region := moverInterestRegionAt(viewer)
	bounds := moverInterestBounds{pose: region, low: region, high: region}
	if region.dungeon == 0 {
		bounds.low.x--
		bounds.low.z--
		bounds.high.x++
		bounds.high.z++
	}
	return bounds
}

/*
================
candidates

Visit only the viewer region and its immediate neighbours. Membership is a
broad phase: the caller must check actor existence/liveness and InterestVisible
against LivePoseAt(nowMs), never assume the segment bounds imply visibility.
Iteration neither expands records nor performs archive I/O. Storage and its
index must not change until iteration completes.
================
*/
func (s *moverStorage) candidates(viewer worldgeom.RegionXZ) iter.Seq[uint32] {
	return func(yield func(uint32) bool) {
		if s == nil {
			return
		}
		seen := make(map[uint32]struct{})
		for candidateRegion := range moverCandidateRegions(viewer).regions() {
			for gid := range s.spatial[candidateRegion] {
				if gid == 0 {
					continue
				}
				if _, duplicate := seen[gid]; duplicate {
					continue
				}
				seen[gid] = struct{}{}
				if !yield(gid) {
					return
				}
			}
		}
	}
}

/*
================
moverReachWindow

The inclusive cell rectangle a reach query walks on one grid.
================
*/
type moverReachWindow struct {
	lowX, highX, lowZ, highZ int
	plane                    uint16
}

/*
================
moverWindowForReach

The cells of a size-unit grid that can hold a pose within reach of an
center, or false when no such grid exists, the reach is not a
finite distance, or the window holds more than maxBuckets cells.
================
*/
func moverWindowForReach(center Spawn, reach, size float64, maxBuckets int) (moverReachWindow, bool) {
	if worldgeom.IsDungeonRegion(center.RegionID) && size != moverReachCellSize {
		return moverReachWindow{}, false
	}
	if reach < 0 || math.IsNaN(reach) || math.IsInf(reach, 0) {
		return moverReachWindow{}, false
	}
	grid := worldgeom.ExpandGrid(worldgeom.RegionXZ{RegionID: center.RegionID, X: center.X, Z: center.Z})
	if math.IsNaN(grid.X) || math.IsInf(grid.X, 0) || math.IsNaN(grid.Z) || math.IsInf(grid.Z, 0) {
		return moverReachWindow{}, false
	}
	pad := reach + 1.0
	if pad > float64(maxBuckets)*size {
		return moverReachWindow{}, false
	}
	window := moverReachWindow{
		plane: center.RegionID & worldgeom.DungeonRegionBit,
		lowX:  int(math.Floor((grid.X - pad) / size)),
		highX: int(math.Floor((grid.X + pad) / size)),
		lowZ:  int(math.Floor((grid.Z - pad) / size)),
		highZ: int(math.Floor((grid.Z + pad) / size)),
	}
	spanX, spanZ := window.spanX(), window.highZ-window.lowZ+1
	if spanX <= 0 || spanZ <= 0 || spanX > maxBuckets || spanZ > maxBuckets || spanX*spanZ > maxBuckets {
		return moverReachWindow{}, false
	}
	return window, true
}

/*
================
moverReachWindow.spanX
================
*/
func (w moverReachWindow) spanX() int {
	return w.highX - w.lowX + 1
}

/*
================
moverReachWindow.cells
================
*/
func (w moverReachWindow) cells() int {
	return w.spanX() * (w.highZ - w.lowZ + 1)
}

/*
================
moverReachWindow.cell

The i-th cell, x fastest.
================
*/
func (w moverReachWindow) cell(i int) moverInterestRegion {
	return moverInterestRegion{dungeon: w.plane, x: w.lowX + i%w.spanX(), z: w.lowZ + i/w.spanX()}
}

/*
================
moverReachSeen

The spanning gids one query has yielded. A mover sits in one bucket per
cell its bounds cover, so only a spanning one in a window of more than one
cell can come twice. The first few live on the stack.
================
*/
type moverReachSeen struct {
	multi bool
	stack [moverReachSeenStack]uint32
	count int
	more  map[uint32]struct{}
}

/*
================
moverReachSeen.repeat

Whether the gid was yielded already; records it when not.
================
*/
func (seen *moverReachSeen) repeat(gid uint32, spans bool) bool {
	if !seen.multi || !spans {
		return false
	}
	for i := 0; i < seen.count; i++ {
		if seen.stack[i] == gid {
			return true
		}
	}
	if _, found := seen.more[gid]; found {
		return true
	}
	if seen.count < len(seen.stack) {
		seen.stack[seen.count] = gid
		seen.count++
		return false
	}
	if seen.more == nil {
		seen.more = make(map[uint32]struct{})
	}
	seen.more[gid] = struct{}{}
	return false
}

/*
================
livePosesWithinOutdoorReach

Visits movers whose live pose at nowMs can lie within reach of a
center. A short reach walks the reach grid, a longer one the sector grid,
and one past maxOutdoorReachSectorBuckets the full table. A long dungeon query
falls back to the dungeon buckets (#2139). A short dungeon query also checks
exceptional legs that cannot be filed under a bounded cell rectangle.
================
*/
func (s *moverStorage) livePosesWithinOutdoorReach(center Spawn, reach float64, nowMs int64, ground monster.GroundResolver) iter.Seq2[uint32, monster.Pose] {
	return func(yield func(uint32, monster.Pose) bool) {
		if s == nil {
			return
		}
		if window, ok := moverWindowForReach(center, reach, moverReachCellSize, maxOutdoorReachCellBuckets); ok {
			s.yieldReachWindow(s.reach, window, nowMs, ground, yield)
			return
		}
		if window, ok := moverWindowForReach(center, reach, worldgeom.OutdoorRegionSize, maxOutdoorReachSectorBuckets); ok {
			s.yieldReachWindow(s.spatial, window, nowMs, ground, yield)
			return
		}
		if worldgeom.IsDungeonRegion(center.RegionID) {
			s.yieldDungeonPoses(nowMs, ground, yield)
			return
		}
		for _, slot := range s.slots {
			if !yield(slot.gid, slot.rec.livePoseAt(nowMs, ground)) {
				return
			}
		}
	}
}

/*
================
dungeonOverflowCell

The fine grid only uses zero and the plane bit as cell tags, leaving
this tag free for legs that cannot be bounded by a local rectangle.
================
*/
func dungeonOverflowCell() moverInterestRegion {
	return moverInterestRegion{dungeon: worldgeom.DungeonRegionBit | 1}
}

/*
================
yieldReachWindow

Every mover filed in the window's buckets of one grid, once each.
================
*/
func (s *moverStorage) yieldReachWindow(index moverInterestIndex, window moverReachWindow, nowMs int64, ground monster.GroundResolver, yield func(uint32, monster.Pose) bool) {
	seen := moverReachSeen{multi: window.cells() > 1 || window.plane != 0}
	if window.plane != 0 && !s.yieldReachBucket(index[dungeonOverflowCell()], &seen, nowMs, ground, yield) {
		return
	}
	for i := 0; i < window.cells(); i++ {
		if !s.yieldReachBucket(index[window.cell(i)], &seen, nowMs, ground, yield) {
			return
		}
	}
}

/*
================
yieldDungeonPoses

Every dungeon region is one plane in a single local frame
(worldgeom.SamePlane), so a candidate may stand in any of them; but storage
indexes movers by their settled pose region and both segment endpoints, so
the dungeon buckets hold them all. The query touches the dungeon regions,
not the whole table (#2139). Consumers still apply their plane and distance
filters to every pose yielded, so the candidate set is the one the full
scan produced.
================
*/
func (s *moverStorage) yieldDungeonPoses(nowMs int64, ground monster.GroundResolver, yield func(uint32, monster.Pose) bool) {
	seen := moverReachSeen{multi: true}
	for region, bucket := range s.spatial {
		if region.dungeon == 0 {
			continue
		}
		if !s.yieldReachBucket(bucket, &seen, nowMs, ground, yield) {
			return
		}
	}
}

/*
================
yieldReachBucket

One bucket's movers that the query has not yielded yet; false when the
consumer stopped.
================
*/
func (s *moverStorage) yieldReachBucket(bucket map[uint32]bool, seen *moverReachSeen, nowMs int64, ground monster.GroundResolver, yield func(uint32, monster.Pose) bool) bool {
	for gid, spans := range bucket {
		if gid == 0 || seen.repeat(gid, spans) {
			continue
		}
		slot, exists := s.slotOf(gid)
		if !exists {
			continue
		}
		if !yield(gid, s.slots[slot].rec.livePoseAt(nowMs, ground)) {
			return false
		}
	}
	return true
}
