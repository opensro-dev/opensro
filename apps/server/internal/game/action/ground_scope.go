/*
===========================================================================

ground_scope.go - which ground drops a viewer is shown

Native publishes a ground item like every other world object: to viewers
whose 320-unit message block neighbours its own (worldgeom.InterestVisible).
The bootstrap, game-ready and a per-tick pass share groundScope, so a drop
enters a scene when its viewer comes into range and leaves it when the
viewer walks away (#617). Before, the bootstrap shipped every drop of the
population and a drop made out of sight never appeared on approach.

A drop's own creation and removal still route through the observers of its
actor (register.go); this owner only settles what those routes miss.

===========================================================================
*/
package action

import (
	"cmp"
	"maps"
	"slices"
	"sort"
	"sync"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

// The ground-scope hook's steps (tick zones step:ground-scope/<name>). The
// hook spiked alone to 165 and 252 ms in single live ticks (#4587, the
// 2026-12-13 spike journal) against a 1.6 ms/tick mean; with the pass split
// into its waits and its work, the next spike names its step.
const (
	// Waiting for the division's publication gate.
	groundScopeGateStep = "groundScopeGate"
	// Rebuilding the division's drop cache after a registry revision.
	groundScopeSnapshotStep = "groundScopeSnapshot"
	// Settling and publishing each viewer's scope.
	groundScopeSessionsStep = "groundScopeSessions"
	// Dropping the marks of sessions that left.
	groundScopePruneStep = "groundScopePrune"
)

/*
================
placedDrop

A drop with its message block, computed when the drop enters the
division's cache and shared by every viewer of its population. item
points into the slice the drop was placed from (the registry's copy or
its delta), so a bucket row is a pointer and a block, not a copy of the
item (#2031). Readers never mutate either.
================
*/
type placedDrop struct {
	item  *grounditem.Item
	block worldgeom.InterestBlock
}

/*
================
dropBlock
================
*/
func dropBlock(item *grounditem.Item) worldgeom.InterestBlock {
	return worldgeom.InterestBlockAt(worldgeom.RegionXZ{
		RegionID: item.Position.RegionID, X: float64(item.Position.X), Z: float64(item.Position.Z),
	})
}

/*
================
placeDrops
================
*/
func placeDrops(items []grounditem.Item) []placedDrop {
	out := make([]placedDrop, len(items))
	for i := range items {
		out[i] = placedDrop{item: &items[i], block: dropBlock(&items[i])}
	}
	return out
}

/*
================
groundDivisionDrops

One division's drops as of one registry revision, by population and
message block. It is immutable once published and shared by every
viewer of the division; a new revision is a new value, so its identity
pins the drop set (groundScopeMark relies on that).

A view derived from the one before also names what set them apart: the
revision it came from and the places whose rows it changed. A viewer
settled on that revision, with none of those places in range, is settled
on this view too (unchangedFor).
================
*/
type groundDivisionDrops struct {
	revision uint64
	buckets  map[grounditem.Population]map[worldgeom.InterestBlock][]placedDrop
	derived  bool
	from     uint64
	changed  map[dropPlace]bool
}

/*
================
groundDivisionDrops.unchangedFor

Whether this view shows a viewer in block exactly the drops settled did:
it is settled, or was derived from it without a change in the viewer's
range. Any drop landing or picked up anywhere is a new view, so without
this every viewer of the shard rescanned its nine blocks for each one
(#4587).
================
*/
func (d *groundDivisionDrops) unchangedFor(settled *groundDivisionDrops, population grounditem.Population, block worldgeom.InterestBlock) bool {
	if d == settled {
		return true
	}
	if d == nil || settled == nil || !d.derived || d.from != settled.revision {
		return false
	}
	for place := range d.changed {
		if place.population == population && block.Adjacent(place.block) {
			return false
		}
	}
	return true
}

// dropPlace is where a cached drop lies: its population and block.
type dropPlace struct {
	population grounditem.Population
	block      worldgeom.InterestBlock
}

/*
================
groundDivisionState, groundDropCache

The cache's own record of one division: the published view and, per
gid, the place its row lies in. The index is the cache's working
state, read and written only under groundDropCache.mu; readers get
the view.

The registry deep-copies on every read, so the per-tick pass paid
that copy per population per tick (#1943), then once per revision of
its own division (#2030). A revision is one drop landing or one
pickup, and the copy was still of every drop: 6% of the live shard's
allocation (#3164). The cache now asks the registry what changed
since its revision (grounditem division_delta.go) and derives the
next view from the last: the touched blocks' rows are copied, every
other block's rows and every unchanged item are shared with the view
before. When the registry cannot say - the first read, a reader
further behind than its log, a Restore - the view is built whole,
as before.

Each read takes the revision and the content it belongs to under one
registry lock, so a view is never stamped newer than its content.
================
*/
type groundDivisionState struct {
	view  *groundDivisionDrops
	index map[uint32]dropPlace
}

type groundDropCache struct {
	mu        sync.Mutex
	divisions map[string]*groundDivisionState
}

/*
================
groundDivisionLocked

The division's current view: the cached one while the registry's
revision stands, the next one derived from it when the registry can
name what changed, a whole rebuild otherwise. A division with no
drops retains no state, so a closed instance division leaves the
cache with its last drop; its empty view is cheap to rebuild on
demand. The caller holds groundDrops.mu.
================
*/
func (rt *Runtime) groundDivisionLocked(division string) *groundDivisionDrops {
	state := rt.groundDrops.divisions[division]
	if state != nil {
		if delta, ok := rt.Ground.DivisionChangesSince(division, state.view.revision); ok {
			if delta.Revision == state.view.revision {
				return state.view
			}
			state.apply(delta)
			if len(state.index) == 0 {
				delete(rt.groundDrops.divisions, division)
			}
			return state.view
		}
	}
	items, revision := rt.Ground.DivisionSnapshot(division)
	state = newGroundDivisionState(items, revision)
	if len(items) == 0 {
		delete(rt.groundDrops.divisions, division)
		return state.view
	}
	if rt.groundDrops.divisions == nil {
		rt.groundDrops.divisions = make(map[string]*groundDivisionState)
	}
	rt.groundDrops.divisions[division] = state
	return state.view
}

/*
================
newGroundDivisionState

A division's state built whole from the registry's copy: every
population bucketed, every gid indexed.
================
*/
func newGroundDivisionState(items []grounditem.Item, revision uint64) *groundDivisionState {
	state := &groundDivisionState{
		view:  &groundDivisionDrops{revision: revision},
		index: make(map[uint32]dropPlace, len(items)),
	}
	populations := make(map[grounditem.Population]struct{})
	for i := range items {
		item := &items[i]
		state.index[item.Gid] = dropPlace{population: item.Population, block: dropBlock(item)}
		populations[item.Population] = struct{}{}
	}
	if len(populations) == 0 {
		return state
	}
	state.view.buckets = make(map[grounditem.Population]map[worldgeom.InterestBlock][]placedDrop, len(populations))
	for population := range populations {
		state.view.buckets[population] = bucketDrops(items, func(item *grounditem.Item) bool {
			return item.Population == population
		})
	}
	return state
}

/*
================
groundDivisionState.apply

Derive the next view from the current one and the registry's delta.
The outer maps and the rows of each touched block are copied once
(copy on write); everything else is shared with the view before,
which stays exactly as its readers hold it. Rows keep gid order
within a block, as a whole build lays them.
================
*/
func (state *groundDivisionState) apply(delta grounditem.DivisionDelta) {
	build := groundDeltaBuild{
		buckets: maps.Clone(state.view.buckets),
		blocks:  make(map[grounditem.Population]bool),
		rows:    make(map[dropPlace]bool),
	}
	if build.buckets == nil {
		build.buckets = make(map[grounditem.Population]map[worldgeom.InterestBlock][]placedDrop)
	}
	for _, gid := range delta.Removed {
		if place, held := state.index[gid]; held {
			build.remove(place, gid)
			delete(state.index, gid)
		}
	}
	for i := range delta.Changed {
		item := &delta.Changed[i]
		if place, held := state.index[item.Gid]; held {
			build.remove(place, item.Gid)
		}
		place := dropPlace{population: item.Population, block: dropBlock(item)}
		build.insert(place, item)
		state.index[item.Gid] = place
	}
	state.view = &groundDivisionDrops{
		revision: delta.Revision, buckets: build.buckets,
		derived: true, from: state.view.revision, changed: build.rows,
	}
}

/*
================
groundDeltaBuild

The next view's buckets while a delta is applied. blocks and rows
say which block maps and which row slices this build already owns;
anything else still belongs to the view before and is copied before
its first write.
================
*/
type groundDeltaBuild struct {
	buckets map[grounditem.Population]map[worldgeom.InterestBlock][]placedDrop
	blocks  map[grounditem.Population]bool
	rows    map[dropPlace]bool
}

/*
================
groundDeltaBuild.own

The place's rows, owned by this build: the population's block map and
the block's rows are copied on their first write.
================
*/
func (b *groundDeltaBuild) own(place dropPlace) []placedDrop {
	blocks := b.buckets[place.population]
	if blocks == nil || !b.blocks[place.population] {
		blocks = maps.Clone(blocks)
		if blocks == nil {
			blocks = make(map[worldgeom.InterestBlock][]placedDrop)
		}
		b.buckets[place.population] = blocks
		b.blocks[place.population] = true
	}
	rows := blocks[place.block]
	if !b.rows[place] {
		rows = slices.Clone(rows)
		b.rows[place] = true
	}
	return rows
}

/*
================
groundDeltaBuild.put

Store the place's rows; a block left empty leaves its map, and a
population left empty leaves the view.
================
*/
func (b *groundDeltaBuild) put(place dropPlace, rows []placedDrop) {
	blocks := b.buckets[place.population]
	if len(rows) != 0 {
		blocks[place.block] = rows
		return
	}
	delete(blocks, place.block)
	if len(blocks) == 0 {
		delete(b.buckets, place.population)
	}
}

/*
================
groundDeltaBuild.remove, insert
================
*/
func (b *groundDeltaBuild) remove(place dropPlace, gid uint32) {
	rows := b.own(place)
	at, found := slices.BinarySearchFunc(rows, gid, func(row placedDrop, gid uint32) int {
		return cmp.Compare(row.item.Gid, gid)
	})
	if found {
		rows = slices.Delete(rows, at, at+1)
	}
	b.put(place, rows)
}

func (b *groundDeltaBuild) insert(place dropPlace, item *grounditem.Item) {
	rows := b.own(place)
	at, _ := slices.BinarySearchFunc(rows, item.Gid, func(row placedDrop, gid uint32) int {
		return cmp.Compare(row.item.Gid, gid)
	})
	b.put(place, slices.Insert(rows, at, placedDrop{item: item, block: place.block}))
}

/*
================
groundDivisionSnapshot

The division's current view. It is shared; callers read it and never
mutate it.
================
*/
func (rt *Runtime) groundDivisionSnapshot(division string) *groundDivisionDrops {
	rt.groundDrops.mu.Lock()
	defer rt.groundDrops.mu.Unlock()
	return rt.groundDivisionLocked(division)
}

/*
================
bucketDrops

The kept drops grouped by message block, so a viewer scans only its
own block, its eight neighbours and its region's block-less drops
instead of the whole population. keep nil keeps every drop.

Counted first, then laid into one backing array: each bucket is a
window of it, so the rows cost one allocation, not an append growth
per bucket, and keep filters in place of a filtered copy (#2031).
Within a bucket the rows keep items' order.
================
*/
func bucketDrops(items []grounditem.Item, keep func(*grounditem.Item) bool) map[worldgeom.InterestBlock][]placedDrop {
	counts := make(map[worldgeom.InterestBlock]int)
	total := 0
	for i := range items {
		if keep == nil || keep(&items[i]) {
			counts[dropBlock(&items[i])]++
			total++
		}
	}
	rows := make([]placedDrop, total)
	buckets := make(map[worldgeom.InterestBlock][]placedDrop, len(counts))
	next := 0
	for block, n := range counts {
		buckets[block] = rows[next : next : next+n]
		next += n
	}
	for i := range items {
		if keep == nil || keep(&items[i]) {
			block := dropBlock(&items[i])
			buckets[block] = append(buckets[block], placedDrop{item: &items[i], block: block})
		}
	}
	return buckets
}

/*
================
groundDropBuckets

The population's drops by message block, from the division's current
view: shared by every viewer of the population, read-only.
================
*/
func (rt *Runtime) groundDropBuckets(division string, population grounditem.Population) map[worldgeom.InterestBlock][]placedDrop {
	rt.groundDrops.mu.Lock()
	defer rt.groundDrops.mu.Unlock()
	return rt.groundDivisionLocked(division).buckets[population]
}

/*
================
groundScope

The drops a viewer in block viewer should be shown but is not, and the
published drops it should no longer be shown: out of range, or gone from
the population.

buckets are the population's shared cache rows, read-only here. shown
is the caller's scratch set, cleared on entry, so one map serves every
viewer of a pass. Spawn keeps the old flat walk's order - gid ascending,
as the registry reads - so the bucket visit order never reaches the
wire.
================
*/
/*
================
groundScopeScratch
================
*/
type groundScopeScratch struct {
	pubGround []uint32
	inRange   []*grounditem.Item
	spawn     []grounditem.Item
	despawn   []uint32
}

var groundScopeScratchPool = sync.Pool{
	New: func() any { return &groundScopeScratch{} },
}

func groundScope(buckets map[worldgeom.InterestBlock][]placedDrop, viewer worldgeom.InterestBlock, published []uint32,
	_ map[uint32]struct{},
) ([]grounditem.Item, []uint32) {
	var scratch groundScopeScratch
	groundScopeInto(&scratch, buckets, viewer, published)
	return scratch.spawn, scratch.despawn
}

/*
================
groundScopeInto

Computes spawn and despawn via a sorted two-pointer merge over the viewer's
published ground GIDs and the nine-block drop candidates, avoiding per-viewer
map hashing and post-map reflection sorts.
================
*/
func groundScopeInto(scratch *groundScopeScratch, buckets map[worldgeom.InterestBlock][]placedDrop,
	viewer worldgeom.InterestBlock, published []uint32,
) ([]grounditem.Item, []uint32) {
	pub := extractPublishedGroundGIDs(scratch.pubGround, published)
	scratch.pubGround = pub

	inRange := scratch.inRange[:0]
	collect := func(drops []placedDrop) {
		for i := range drops {
			inRange = append(inRange, drops[i].item)
		}
	}
	if len(buckets) > 0 {
		if viewer.Whole {
			// A block-less dungeon viewer neighbours every block of its region.
			for block, drops := range buckets {
				if block.Dungeon == viewer.Dungeon {
					collect(drops)
				}
			}
		} else {
			for dx := -1; dx <= 1; dx++ {
				for dz := -1; dz <= 1; dz++ {
					collect(buckets[worldgeom.InterestBlock{Dungeon: viewer.Dungeon, X: viewer.X + dx, Z: viewer.Z + dz}])
				}
			}
			collect(buckets[worldgeom.InterestBlock{Dungeon: viewer.Dungeon, Whole: true}])
		}
	}
	slices.SortFunc(inRange, func(a, b *grounditem.Item) int {
		return cmp.Compare(a.Gid, b.Gid)
	})
	scratch.inRange = inRange

	spawn := scratch.spawn[:0]
	despawn := scratch.despawn[:0]
	p, r := 0, 0
	for p < len(pub) && r < len(inRange) {
		pg := pub[p]
		rg := inRange[r].Gid
		switch {
		case rg < pg:
			spawn = append(spawn, *inRange[r])
			r++
		case pg < rg:
			despawn = append(despawn, pg)
			p++
		default:
			p++
			r++
			for r < len(inRange) && inRange[r].Gid == rg {
				r++
			}
		}
	}
	for ; r < len(inRange); r++ {
		spawn = append(spawn, *inRange[r])
	}
	for ; p < len(pub); p++ {
		despawn = append(despawn, pub[p])
	}
	scratch.spawn = spawn
	scratch.despawn = despawn
	return spawn, despawn
}

/*
================
viewerBlock
================
*/
func viewerBlock(at simulation.Spawn) worldgeom.InterestBlock {
	return worldgeom.InterestBlockAt(worldgeom.RegionXZ{RegionID: at.RegionID, X: at.X, Z: at.Z})
}

/*
================
groundEntryFrame

A drop already lying on the ground, as a viewer coming into range meets it:
the 0x30D7 form with its appear byte clear, so it does not replay the
drop-in. NPCs entering range use the same byte (npcinterest.go).
================
*/
func groundEntryFrame(item grounditem.Item) wire.Frame {
	row := item.SpawnRow(true)
	row.AppearFlag = 0
	return wire.Frame{Opcode: wire.OpSingleObjectSpawn, Payload: row.Encode(),
		Scope: []domain.ObjectScopeChange{{GID: item.Gid, Visible: true}}}
}

/*
================
publishGroundScope

Each change is admitted under the queue lock against the scene's current
scope, not the caller's snapshot: a drop another producer introduced first
is not spawned twice, and one it already removed is not despawned twice.
The caller holds the division's publication gate, so no pickup or drop
commits between the registry read and these sends. Each drop is shown as
viewer sees it (grounditem.Item.PresentedTo: a rank's beneficiary meets
its reserved drop without an owner).
================
*/
func (rt *Runtime) publishGroundScope(s *transport.Session, revision uint64, viewer uint32, spawn []grounditem.Item, despawn []uint32) {
	for _, gid := range despawn {
		frames := []wire.Frame{{Opcode: wire.OpObjectDespawn, Payload: wire.ObjectDespawn{Gid: gid}.Encode(),
			Scope: []domain.ObjectScopeChange{{GID: gid}}}}
		if err := s.SendObservedBatch(revision, gid, transportFrames(frames)); err != nil {
			log.Debugf("action: ground despawn for session %d failed: %v", s.ID, err)
			return
		}
	}
	if len(spawn) == 0 {
		return
	}
	// A viewer can only parse a drop whose reference it holds.
	if references := rt.groundReferences(spawn); len(references) != 0 {
		if err := s.SendSceneBatch(revision, transportFrames(references)); err != nil {
			log.Debugf("action: ground references for session %d failed: %v", s.ID, err)
			return
		}
	}
	for _, item := range spawn {
		if err := s.SendUnobservedBatch(revision, item.Gid, transportFrames([]wire.Frame{groundEntryFrame(item.PresentedTo(viewer))})); err != nil {
			log.Debugf("action: ground spawn for session %d failed: %v", s.ID, err)
			return
		}
	}
}

/*
================
GroundObjectRows

The bootstrap's ground rows: the population's drops in range of the entry
position, by the same predicate as the live pass.
================
*/
func (rt *Runtime) GroundObjectRows(division string, c *enterworld.Character, entry *enterworld.LocalPlayerEntry) []enterworld.Packet {
	if c == nil || entry == nil {
		return nil
	}
	viewer := worldgeom.InterestBlockAt(worldgeom.RegionXZ{
		RegionID: uint16(entry.StartProfile.RegionID), X: entry.StartProfile.X, Z: entry.StartProfile.Z,
	})
	var items []grounditem.Item
	self := enterworld.ObjectIDForCharacter(c)
	for _, drop := range placeDrops(rt.CharacterGroundItems(division, c)) {
		if viewer.Adjacent(drop.block) {
			items = append(items, drop.item.PresentedTo(self))
		}
	}
	return entry.GroundRows(items)
}

/*
================
sessionGroundPopulation

The ground population a tick session views. The main world is the zero
population; any other needs a live lease for the session's world.
================
*/
func sessionGroundPopulation(session simulation.SessionView) (grounditem.Population, bool) {
	if session.WorldInstance == domain.DefaultWorldInstance {
		return grounditem.Population{}, true
	}
	if uint32(session.Population.ID) != session.WorldInstance || session.Population.Generation == 0 {
		return grounditem.Population{}, false
	}
	return grounditem.Population{World: session.WorldInstance, Generation: session.Population.Generation}, true
}

/*
================
AdvanceGroundScope

The per-tick pass: every live scene gains the drops that came into its range
and loses those that left it. scene resolves a tick session id to its
transport session and scene revision. Each division's sessions are settled
under that division's publication gate, divisions in name order.

The sessions are walked where they lie. Grouping them used to copy
every session view into a per-division slice each tick - 82 KB a tick
at 100 players, most of what this pass allocated (#3164). A shard has
a handful of divisions, so one walk of the tick's sessions per
division costs less than the copy did.
================
*/
func (rt *Runtime) AdvanceGroundScope(nowMs int64, sessions []simulation.SessionView,
	scene func(sessionID string) (*transport.Session, uint64, bool),
) {
	var divisions []string
	for i := range sessions {
		if sessions[i].PublishedObjects != nil && !slices.Contains(divisions, sessions[i].DivisionID) {
			divisions = append(divisions, sessions[i].DivisionID)
		}
	}
	sort.Strings(divisions)
	for _, division := range divisions {
		rt.advanceDivisionGroundScope(division, sessions, nowMs, scene)
	}
	prune := rt.Steps.Begin(groundScopePruneStep)
	defer prune.End()
	rt.groundScopePrune(sessions)
}

/*
================
advanceDivisionGroundScope

One division's sessions out of the tick's: those of another division,
and those with no published set yet, are passed over.
================
*/
func (rt *Runtime) advanceDivisionGroundScope(division string, sessions []simulation.SessionView, nowMs int64,
	scene func(sessionID string) (*transport.Session, uint64, bool),
) {
	gate := rt.Steps.Begin(groundScopeGateStep)
	unlock := rt.TryPeriodicPublication(division, "groundScope")
	gate.End()
	if unlock == nil {
		return
	}
	defer unlock()
	snapshot := rt.Steps.Begin(groundScopeSnapshotStep)
	drops := rt.groundDivisionSnapshot(division)
	snapshot.End()
	scratch := groundScopeScratchPool.Get().(*groundScopeScratch)
	defer groundScopeScratchPool.Put(scratch)
	settle := rt.Steps.Begin(groundScopeSessionsStep)
	defer settle.End()
	for i := range sessions {
		session := &sessions[i]
		if session.DivisionID != division || session.PublishedObjects == nil {
			continue
		}
		population, ok := sessionGroundPopulation(*session)
		if !ok {
			continue
		}
		block := viewerBlock(session.World.LiveSpawnAt(nowMs))
		if rt.groundScopeSettled(*session, division, population, drops, block, &scratch.pubGround) {
			continue
		}
		var buckets map[worldgeom.InterestBlock][]placedDrop
		if drops != nil {
			buckets = drops.buckets[population]
		}
		spawn, despawn := groundScopeInto(scratch, buckets, block, session.PublishedObjects)
		if len(spawn) == 0 && len(despawn) == 0 {
			rt.groundScopeSettlePrepared(*session, division, population, drops, block, scratch.pubGround)
			continue
		}
		// Changes are outstanding until the scene admits them into
		// the session's published set; the next pass recomputes
		// rather than trusting a mark over unadmitted scope.
		rt.groundScopeForget(session.SessionID)
		s, revision, live := scene(session.SessionID)
		if !live {
			continue
		}
		rt.publishGroundScope(s, revision, enterworld.ObjectIDForCharacter(&enterworld.Character{ID: session.CharacterID}), spawn, despawn)
	}
}

/*
================
groundScopeMark

One viewer's settled ground scope (#3101): the division's cached
drops entry it was computed from - the entry is rebuilt on every
registry revision, so its identity pins the drop set, and it moves on
to the next entry when that one changed nothing in range - the viewer's
division, identity, population and block, and the ground-item GIDs in
its published set when the pass settled. SessionView.PublishedObjects
is immutable per scene publication (simulation/tick.go), so matching
slice header identity proves unchanged ground scope in O(1); when a
non-ground object (monster/player/NPC) changes PublishedObjects, the
filtered groundGIDs comparison keeps the viewer settled without
rerunning the nine-block drop scan.
================
*/
type groundScopeMark struct {
	division     string
	characterID  int64
	population   grounditem.Population
	drops        *groundDivisionDrops
	block        worldgeom.InterestBlock
	publishedPtr *uint32
	publishedLen int
	groundGIDs   []uint32
}

/*
================
publishedSliceIdentity
================
*/
func publishedSliceIdentity(published []uint32) (*uint32, int) {
	if len(published) == 0 {
		return nil, 0
	}
	return &published[0], len(published)
}

/*
================
extractPublishedGroundGIDs
================
*/
func extractPublishedGroundGIDs(dst []uint32, published []uint32) []uint32 {
	out := dst[:0]
	sorted := true
	var prev uint32
	for _, gid := range published {
		if gid > domain.GroundItemGIDBase && gid <= domain.GroundItemGIDLimit {
			if len(out) > 0 && gid <= prev {
				sorted = false
			}
			prev = gid
			out = append(out, gid)
		}
	}
	if !sorted {
		slices.Sort(out)
		out = slices.Compact(out)
	}
	return out
}

/*
================
groundScopeSettled

Whether the viewer's last settled pass ran on exactly these inputs, or
on ones that show it the same drops.
================
*/
func (rt *Runtime) groundScopeSettled(session simulation.SessionView, division string, population grounditem.Population,
	drops *groundDivisionDrops, block worldgeom.InterestBlock, scratch *[]uint32,
) bool {
	ptr, n := publishedSliceIdentity(session.PublishedObjects)
	rt.groundScopeMu.Lock()
	defer rt.groundScopeMu.Unlock()
	mark, ok := rt.groundScopeMarks[session.SessionID]
	if !ok || mark.division != division || mark.characterID != session.CharacterID ||
		mark.population != population || mark.block != block || !drops.unchangedFor(mark.drops, population, block) {
		return false
	}
	moved := mark.drops != drops
	mark.drops = drops
	if mark.publishedPtr == ptr && mark.publishedLen == n {
		if moved {
			rt.groundScopeMarks[session.SessionID] = mark
		}
		return true
	}
	*scratch = extractPublishedGroundGIDs(*scratch, session.PublishedObjects)
	if !slices.Equal(mark.groundGIDs, *scratch) {
		return false
	}
	mark.publishedPtr = ptr
	mark.publishedLen = n
	rt.groundScopeMarks[session.SessionID] = mark
	return true
}

/*
================
groundScopeSettlePrepared

Record a pass whose diff was empty, keeping the already-extracted sorted
ground-item GIDs of the published set it settled on.
================
*/
func (rt *Runtime) groundScopeSettlePrepared(session simulation.SessionView, division string, population grounditem.Population,
	drops *groundDivisionDrops, block worldgeom.InterestBlock, groundGIDs []uint32,
) {
	ptr, n := publishedSliceIdentity(session.PublishedObjects)
	rt.groundScopeMu.Lock()
	defer rt.groundScopeMu.Unlock()
	if rt.groundScopeMarks == nil {
		rt.groundScopeMarks = map[string]groundScopeMark{}
	}
	mark := rt.groundScopeMarks[session.SessionID]
	mark.division, mark.characterID, mark.population = division, session.CharacterID, population
	mark.drops, mark.block = drops, block
	mark.publishedPtr, mark.publishedLen = ptr, n
	mark.groundGIDs = append(mark.groundGIDs[:0], groundGIDs...)
	rt.groundScopeMarks[session.SessionID] = mark
}

/*
================
groundScopeForget
================
*/
func (rt *Runtime) groundScopeForget(sessionID string) {
	rt.groundScopeMu.Lock()
	defer rt.groundScopeMu.Unlock()
	delete(rt.groundScopeMarks, sessionID)
}

/*
================
groundScopePrune

Drop the marks of sessions this pass did not see. It runs only when
the table holds more marks than the tick has sessions: a mark is keyed
by a session id that never returns, so a stale one costs memory and
nothing else, and the table still never outgrows the session count.
Every tick it used to build a set of all session ids to find none
gone (#3164).
================
*/
func (rt *Runtime) groundScopePrune(sessions []simulation.SessionView) {
	rt.groundScopeMu.Lock()
	defer rt.groundScopeMu.Unlock()
	if len(rt.groundScopeMarks) <= len(sessions) {
		return
	}
	seen := make(map[string]bool, len(sessions))
	for _, session := range sessions {
		seen[session.SessionID] = true
	}
	for sessionID := range rt.groundScopeMarks {
		if !seen[sessionID] {
			delete(rt.groundScopeMarks, sessionID)
		}
	}
}
