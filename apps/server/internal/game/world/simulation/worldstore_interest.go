/*
===========================================================================

worldstore_interest.go - the players' spatial broad phase

An area strike used to walk every player of the division and pay a
presence check, a record lookup, a read door and a pet resolution for
each before any distance test (#4587, live capture 2026-12-04: 220
players, 12 ms of every tick). The reference server never does: its
around-target selection asks the world for the objects in the cells a
radius of at most 320 covers, and judges only those.

This index is that broad phase for the live-position plane. It keeps
each kept actor under every outdoor cell its live position can occupy
until its next movement commit: the settled goal, the segment's origin
and the ground walk's current pose, the same conservative rectangle the
monster index keeps (mover_interest_index.go). A direction walk has no
goal that bounds it, so its actor stays in a small set every query
returns. The store's own commits (state, noteMovementLocked, Forget)
keep the index; nothing else writes a position, so it cannot go stale.

Membership is a broad phase only: a caller still reads the live
position and applies its own plane and distance tests, so the set a
query admits is exactly the one a full walk admitted.

===========================================================================
*/
package simulation

import (
	"math"

	worldgeom "opensro.online/server/internal/game/world"
)

const (
	// playerInterestCellsPerRegion splits an outdoor region's side into
	// the index's cells: 240 units, so an area's reach plus the body pad
	// (at most a few hundred units) covers a 3x3 window, and a crowded
	// town region does not hand a strike every head in it.
	playerInterestCellsPerRegion = 8
	// playerInterestCellSize is one cell's side in grid units.
	playerInterestCellSize = worldgeom.OutdoorRegionSize / playerInterestCellsPerRegion
	// maxPlayerInterestCells caps the cells one actor or one query spans;
	// past it the actor is filed unbounded and the query visits every key.
	maxPlayerInterestCells = 256
	// standWithinSlack widens canStandWithin past the rounding between it
	// and the exact distance: a unit, where doubles lose far less.
	standWithinSlack = 1.0
)

/*
================
worldInterestEntry

Where one actor is indexed: its region rectangle, or unbounded while a
direction walk carries it.
================
*/
type worldInterestEntry struct {
	bounds    moverInterestBounds
	unbounded bool
}

/*
================
worldInterest

The index: per region, the keys indexed there and whether each spans
more than one region (only those can reach one query twice).
================
*/
type worldInterest struct {
	buckets   map[moverInterestRegion]map[string]bool
	entries   map[string]worldInterestEntry
	unbounded map[string]struct{}
}

/*
================
worldInterestEntryFor

The regions w's live position can occupy until its next commit. A
segment interpolates between its origin and the goal; a straight
ground walk steps from its origin toward the goal and may stop short;
a direction walk is bounded by neither. Every dungeon region is one
plane and a dungeon query visits every dungeon bucket, so a dungeon
actor needs only its goal's bucket; one whose positions mix a dungeon
and the open world (never one segment) is filed unbounded.
================
*/
func worldInterestEntryFor(w *WorldState) worldInterestEntry {
	if w.MoveSegment != nil && w.MoveSegment.GroundAngular && w.groundActive() {
		return worldInterestEntry{unbounded: true}
	}
	pose := playerInterestCellAt(w.Spawn)
	bounds := moverInterestBounds{pose: pose, low: pose, high: pose}
	var reached [2]Spawn
	count := 0
	if w.MoveSegment != nil {
		reached[count], count = w.MoveSegment.From, count+1
	}
	if w.groundActive() {
		reached[count], count = w.Ground.Pose, count+1
	}
	for _, at := range reached[:count] {
		region := playerInterestCellAt(at)
		if (region.dungeon != 0) != (pose.dungeon != 0) {
			return worldInterestEntry{unbounded: true}
		}
		if pose.dungeon == 0 {
			bounds = bounds.include(region)
		}
	}
	if (bounds.high.x-bounds.low.x+1)*(bounds.high.z-bounds.low.z+1) > maxPlayerInterestCells {
		return worldInterestEntry{unbounded: true}
	}
	return worldInterestEntry{bounds: bounds}
}

/*
================
WorldState.canStandWithin

False when no position of the current walk lies within reach of center. A
segment runs straight from its origin to the goal, so it stays out when both
ends lie past reach on the same side of one axis. A ground walk and a dungeon
have no such bound here: true leaves them to the caller's exact test.
================
*/
func (w *WorldState) canStandWithin(center Spawn, reach float64) bool {
	from := &w.Spawn
	if w.MoveSegment != nil {
		from = &w.MoveSegment.From
	}
	dungeon := worldgeom.IsDungeonRegion(center.RegionID)
	fromDungeon, goalDungeon := worldgeom.IsDungeonRegion(from.RegionID), worldgeom.IsDungeonRegion(w.Spawn.RegionID)
	if w.Ground != nil || fromDungeon != goalDungeon {
		return true
	}
	if dungeon || goalDungeon {
		return dungeon == goalDungeon
	}
	at := worldgeom.RegionXZ{RegionID: center.RegionID, X: center.X, Z: center.Z}
	fromX, fromZ := worldgeom.Delta(at, worldgeom.RegionXZ{RegionID: from.RegionID, X: from.X, Z: from.Z})
	goalX, goalZ := worldgeom.Delta(at, worldgeom.RegionXZ{RegionID: w.Spawn.RegionID, X: w.Spawn.X, Z: w.Spawn.Z})
	limit := reach + standWithinSlack
	return !pastOneSide(fromX, goalX, limit) && !pastOneSide(fromZ, goalZ, limit)
}

/*
================
pastOneSide

Whether both ends of a straight walk lie past limit on one side of zero.
================
*/
func pastOneSide(from, goal, limit float64) bool {
	return from > limit && goal > limit || from < -limit && goal < -limit
}

/*
================
playerInterestCellAt

The cell holding at: a dungeon's whole plane is one cell per dungeon
region, the open world is cut on the global grid (worldgeom.ExpandGrid).
================
*/
func playerInterestCellAt(at Spawn) moverInterestRegion {
	if worldgeom.IsDungeonRegion(at.RegionID) {
		return moverInterestRegion{dungeon: at.RegionID}
	}
	grid := worldgeom.ExpandGrid(worldgeom.RegionXZ{RegionID: at.RegionID, X: at.X, Z: at.Z})
	return moverInterestRegion{
		x: int(math.Floor(grid.X / playerInterestCellSize)),
		z: int(math.Floor(grid.Z / playerInterestCellSize)),
	}
}

/*
================
playerReachCellWindow

The cells a reach around center covers, or false when no outdoor window
applies (a dungeon centre, a non-finite reach, or more than
maxPlayerInterestCells cells).
================
*/
func playerReachCellWindow(center Spawn, reach float64) (lowX, highX, lowZ, highZ int, ok bool) {
	if worldgeom.IsDungeonRegion(center.RegionID) || reach < 0 || math.IsNaN(reach) || math.IsInf(reach, 0) {
		return 0, 0, 0, 0, false
	}
	grid := worldgeom.ExpandGrid(worldgeom.RegionXZ{RegionID: center.RegionID, X: center.X, Z: center.Z})
	pad := reach + 1.0
	if pad > maxPlayerInterestCells*playerInterestCellSize || math.IsNaN(grid.X) || math.IsNaN(grid.Z) {
		return 0, 0, 0, 0, false
	}
	lowX, highX = int(math.Floor((grid.X-pad)/playerInterestCellSize)), int(math.Floor((grid.X+pad)/playerInterestCellSize))
	lowZ, highZ = int(math.Floor((grid.Z-pad)/playerInterestCellSize)), int(math.Floor((grid.Z+pad)/playerInterestCellSize))
	if (highX-lowX+1)*(highZ-lowZ+1) > maxPlayerInterestCells {
		return 0, 0, 0, 0, false
	}
	return lowX, highX, lowZ, highZ, true
}

/*
================
moverInterestBounds.include

The bounds grown to cover one more outdoor position. Dungeon positions
never reach here: worldInterestEntryFor files them apart.
================
*/
func (bounds moverInterestBounds) include(region moverInterestRegion) moverInterestBounds {
	bounds.low.x, bounds.high.x = min(bounds.low.x, region.x), max(bounds.high.x, region.x)
	bounds.low.z, bounds.high.z = min(bounds.low.z, region.z), max(bounds.high.z, region.z)
	return bounds
}

/*
================
worldInterest.set

Index key at entry, replacing where it was. An unchanged entry costs
one comparison.
================
*/
func (index *worldInterest) set(key string, entry worldInterestEntry) {
	if index.entries == nil {
		index.buckets = make(map[moverInterestRegion]map[string]bool)
		index.entries = make(map[string]worldInterestEntry)
		index.unbounded = make(map[string]struct{})
	}
	if previous, ok := index.entries[key]; ok {
		if previous == entry {
			return
		}
		index.remove(key)
	}
	index.entries[key] = entry
	if entry.unbounded {
		index.unbounded[key] = struct{}{}
		return
	}
	regions := 0
	for range entry.bounds.regions() {
		regions++
	}
	for region := range entry.bounds.regions() {
		if index.buckets[region] == nil {
			index.buckets[region] = make(map[string]bool)
		}
		index.buckets[region][key] = regions > 1
	}
}

/*
================
worldInterest.remove
================
*/
func (index *worldInterest) remove(key string) {
	entry, ok := index.entries[key]
	if !ok {
		return
	}
	delete(index.entries, key)
	if entry.unbounded {
		delete(index.unbounded, key)
		return
	}
	for region := range entry.bounds.regions() {
		delete(index.buckets[region], key)
		if len(index.buckets[region]) == 0 {
			delete(index.buckets, region)
		}
	}
}

/*
================
inDivision

Whether key belongs to division (keys are "division:name", namekey.Key),
without composing the prefix.
================
*/
func inDivision(key, division string) bool {
	return len(key) > len(division) && key[len(division)] == ':' && key[:len(division)] == division
}

/*
================
holds

Whether keys holds key. Only a key indexed in more than one region can
repeat within a query, and a query holds few, so a scan beats a set.
================
*/
func holds(keys []string, key string) bool {
	for _, held := range keys {
		if held == key {
			return true
		}
	}
	return false
}

/*
================
WorldStore.AppendKeysNear

Append to dst the keys of division whose live position can lie within
reach of center: the outdoor cells the reach window covers (every
dungeon region for a dungeon center, every key when the window exceeds
maxPlayerInterestCells) and every actor on a direction walk or a
segment too long to file. A
key appears once. dst is the caller's to reuse, so a steady query
allocates nothing.
================
*/
func (st *WorldStore) AppendKeysNear(dst []string, division string, center Spawn, reach float64) []string {
	st.mu.Lock()
	defer st.mu.Unlock()

	start := len(dst)
	for key := range st.interest.unbounded {
		if inDivision(key, division) {
			dst = append(dst, key)
		}
	}
	lowX, highX, lowZ, highZ, ok := playerReachCellWindow(center, reach)
	if !ok {
		return st.appendKeysWithoutWindow(dst, start, division, center)
	}
	for x := lowX; x <= highX; x++ {
		for z := lowZ; z <= highZ; z++ {
			dst = st.appendBucket(dst, start, division, moverInterestRegion{x: x, z: z})
		}
	}
	return dst
}

/*
================
WorldStore.appendBucket

One region's keys of division, deduplicated against dst[start:].
Caller holds st.mu.
================
*/
func (st *WorldStore) appendBucket(dst []string, start int, division string, region moverInterestRegion) []string {
	for key, spans := range st.interest.buckets[region] {
		if !inDivision(key, division) || spans && holds(dst[start:], key) {
			continue
		}
		dst = append(dst, key)
	}
	return dst
}

/*
================
WorldStore.appendKeysWithoutWindow

The fallback when no outdoor window applies: a dungeon center visits
every dungeon bucket (every dungeon region is one plane,
worldgeom.SamePlane); an oversized outdoor reach visits every key.
Caller holds st.mu.
================
*/
func (st *WorldStore) appendKeysWithoutWindow(dst []string, start int, division string, center Spawn) []string {
	if worldgeom.IsDungeonRegion(center.RegionID) {
		for region := range st.interest.buckets {
			if region.dungeon != 0 {
				dst = st.appendBucket(dst, start, division, region)
			}
		}
		return dst
	}
	for key, entry := range st.interest.entries {
		if !entry.unbounded && inDivision(key, division) {
			dst = append(dst, key)
		}
	}
	return dst
}
