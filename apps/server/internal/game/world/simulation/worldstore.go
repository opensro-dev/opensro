/*
===========================================================================

worldstore.go - shared accepted movement state and lifecycle

===========================================================================
*/
package simulation

import (
	"math"
	"strings"
	"sync"
	"sync/atomic"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/platform/namekey"
)

/*
================
WorldStore

WorldStore is the runtime home of each character's live-position plane:
the WorldState that action, pickup, and movement handlers
read and write. Keys fold the character name to lower case, matching the
fixture's case-insensitive character matching.

It lives beside WorldState so simulation remains the sole owner of mutable
runtime world/entity state. Feature lanes can transact through this store
but cannot establish a competing live-position plane.
================
*/
type WorldStore struct {
	mu     sync.Mutex
	states map[string]*WorldState
	// clocks is each kept actor's movement revision (MovementWatch):
	// bumped under mu whenever a field MovementCurrent compares changes,
	// and once more when the actor is forgotten. Read without mu.
	clocks        map[string]*atomic.Uint64
	groundConfig  GroundWalkConfig
	groundUpdates map[string]GroundUpdate
	tethers       map[string]Tether
	// interest is the players' spatial broad phase
	// (worldstore_interest.go), kept by every commit below.
	interest worldInterest
}

/*
================
NewWorldStore

NewWorldStore returns an empty WorldStore.
================
*/
func NewWorldStore() *WorldStore {
	return &WorldStore{states: make(map[string]*WorldState), clocks: make(map[string]*atomic.Uint64)}
}

/*
================
WorldKey

WorldKey is the store key for one character; the key's shape is defined
once in platform/namekey so this store and the hub's session bindings
can never drift apart.
================
*/
func WorldKey(divisionID, characterName string) string {
	return namekey.Key(divisionID, characterName)
}

/*
================
state

state returns the character's state, seeding it on first touch. Callers
hold the lock. A seed made without a character record answers this call
only: keeping it would pin the race start as that name's live position
until the next Forget, while its record says otherwise.
================
*/
func (st *WorldStore) state(key string, seed func() WorldState) *WorldState {
	if state, ok := st.states[key]; ok {
		return state
	}
	seeded := seed()
	seeded.Normalize()
	if seeded.unbound {
		log.WithField("key", key).Warn("simulation: world state seeded without a character record; not kept")
		return &seeded
	}
	st.states[key] = &seeded
	st.clocks[key] = new(atomic.Uint64)
	st.interest.set(key, worldInterestEntryFor(&seeded))
	return &seeded
}

//============================================================================
// The movement revision (C3: an O(1) movement-current check)
//============================================================================

/*
================
movementFields

The fields MovementCurrent compares, the segment by value.
================
*/
type movementFields struct {
	lifeRevision uint64
	spawn        Spawn
	movementMode uint8
	hasSegment   bool
	segment      MoveSegment
}

/*
================
movementFieldsOf
================
*/
func movementFieldsOf(w *WorldState) movementFields {
	fields := movementFields{lifeRevision: w.LifeRevision, spawn: w.Spawn, movementMode: w.MovementMode}
	if w.MoveSegment != nil {
		fields.hasSegment, fields.segment = true, *w.MoveSegment
	}
	return fields
}

/*
================
noteMovementLocked

Bumps the actor's movement revision when a change under the lock moved
any field MovementCurrent compares. Every method that changes a kept
state calls it, so an unchanged revision proves those fields unchanged.
It also refreshes the spatial index first: a ground walk's step moves
its pose without changing the fields the revision compares.
Caller holds st.mu.
================
*/
func (st *WorldStore) noteMovementLocked(key string, before movementFields, w *WorldState) {
	if _, kept := st.states[key]; kept {
		st.interest.set(key, worldInterestEntryFor(w))
	}
	if movementFieldsOf(w) == before {
		return
	}
	if clock := st.clocks[key]; clock != nil {
		clock.Add(1)
	}
}

/*
================
MovementWatch

A movement revision taken with a snapshot. Unchanged answers, with one
atomic load and no lock, that none of the fields MovementCurrent compares
has changed since, and that the actor is still kept. A false answer only
means "look": the caller then asks MovementCurrent, whose answer stands.
The zero watch (an actor that was not kept) is never unchanged.
================
*/
type MovementWatch struct {
	clock    *atomic.Uint64
	revision uint64
}

/*
================
MovementWatch.Unchanged
================
*/
func (w MovementWatch) Unchanged() bool {
	return w.clock != nil && w.clock.Load() == w.revision
}

/*
==================
WorldStore.SnapshotIntoWatched

SnapshotInto that also returns the actor's movement revision, taken under
the same lock as the copy, for the snapshot's MovementCurrent predicate
(movement/sessionworld.go).
==================
*/
func (st *WorldStore) SnapshotIntoWatched(key string, dst *WorldState, seed func() WorldState) MovementWatch {
	st.mu.Lock()
	defer st.mu.Unlock()

	state := st.state(key, seed)
	st.advanceGroundWalk(key, state)
	CloneWorldStateInto(*state, dst)
	clock := st.clocks[key]
	if clock == nil || st.states[key] != state {
		return MovementWatch{}
	}
	return MovementWatch{clock: clock, revision: clock.Load()}
}

/*
================
Snapshot

Snapshot returns a safe copy of the character's state, seeding from seed
on first touch. The MoveSegment pointer is deep-copied so a concurrent
resteer cannot race the caller's read.
================
*/
func (st *WorldStore) Snapshot(key string, seed func() WorldState) WorldState {
	st.mu.Lock()
	defer st.mu.Unlock()

	state := st.state(key, seed)
	st.advanceGroundWalk(key, state)
	return CloneWorldState(*state)
}

/*
================
SnapshotAt

Snapshot for a tick hook that reads the pose at the tick's own time
(LiveSpawnAt(atMs)): the ground walk advances at most to atMs. The
tick's prepare phase already stepped every session's walk to the wall
clock as the tick began, so a hook later in the same tick no longer
re-runs the clip and guard for the few milliseconds since; its pose at
atMs is the one prepare's step answers. Request handlers keep Snapshot
(they run beside the tick and read the wall clock).
================
*/
func (st *WorldStore) SnapshotAt(key string, seed func() WorldState, atMs int64) WorldState {
	st.mu.Lock()
	defer st.mu.Unlock()

	state := st.state(key, seed)
	now := st.tickNow(atMs)
	st.advanceGroundWalkTo(key, state, now)
	return CloneWorldState(*state)
}

/*
================
WorldStore.tickNow

The tick hook's own time, held to the wall clock: the ground walk
advances at most to atMs.
================
*/
func (st *WorldStore) tickNow(atMs int64) int64 {
	if st.groundConfig.Now != nil {
		if wall := st.groundConfig.Now(); wall < atMs {
			return wall
		}
	}
	return atMs
}

/*
================
WorldStore.LiveRegionAt

The region the actor's live pose stands in at the tick's own time, read
in place under the store lock: the same advance and interpolation
SnapshotAt answers with, without the clone or the seed a caller that
only asks which region the actor stands in does not need (#4587). False
when the store holds no world for key.
================
*/
func (st *WorldStore) LiveRegionAt(key string, atMs int64) (uint16, bool) {
	st.mu.Lock()
	defer st.mu.Unlock()

	state, ok := st.states[key]
	if !ok {
		return 0, false
	}
	now := st.tickNow(atMs)
	st.advanceGroundWalkTo(key, state, now)
	return state.LiveSpawnAt(now).RegionID, true
}

/*
==================
WorldStore.SnapshotInto

Snapshot written into a retained slot (#2989), under the same lock and
with the same ground advance; the slot keeps its Ground and MoveSegment
buffers across fills (CloneWorldStateInto).
==================
*/
func (st *WorldStore) SnapshotInto(key string, dst *WorldState, seed func() WorldState) {
	st.mu.Lock()
	defer st.mu.Unlock()

	state := st.state(key, seed)
	st.advanceGroundWalk(key, state)
	CloneWorldStateInto(*state, dst)
}

/*
==================
CloneWorldStateInto

CloneWorldState written into a retained slot (#2989): the slot's Ground
and MoveSegment buffers are refilled instead of replaced, so a publisher
that reuses its snapshot slots does not allocate fresh pointees per tick.
The pointees stay private to the slot's current fill: a caller whose
read can outlive the fill (a queued frame's Current predicate) must
capture the segment by value, as WorldSnapshotInto does, never the
buffer.
==================
*/
func CloneWorldStateInto(w WorldState, dst *WorldState) {
	ground, segment := dst.Ground, dst.MoveSegment
	*dst = w
	if w.Ground != nil {
		if ground == nil {
			ground = &GroundWalkState{}
		}
		*ground = *w.Ground
		dst.Ground = ground
	}
	if w.MoveSegment != nil {
		if segment == nil {
			segment = &MoveSegment{}
		}
		*segment = *w.MoveSegment
		dst.MoveSegment = segment
	}
}

/*
================
SnapshotExisting

SnapshotExisting is Snapshot without the seed: it answers only for an
actor the store already holds. A caller that must not read a character
record outside the character door (the judged pet tick, #2139) takes
the owner world here and falls back when it is missing, instead of
seeding from the live record the way Snapshot's seed would.
================
*/
func (st *WorldStore) SnapshotExisting(key string) (WorldState, bool) {
	st.mu.Lock()
	defer st.mu.Unlock()

	state, ok := st.states[key]
	if !ok {
		return WorldState{}, false
	}
	st.advanceGroundWalk(key, state)
	return CloneWorldState(*state), true
}

/*
================
SnapshotExistingInto

SnapshotExisting written into a retained slot: the same lock, the same
ground advance and the same no-seed refusal, with the slot's Ground and
MoveSegment buffers refilled instead of replaced (CloneWorldStateInto).
A per-tick reader that consumes the world before the next fill - the
judged pet tick (petjudged.go) - keeps one slot per pet and pays no
clone per tick. The slot's pointees stay private to the current fill,
exactly as CloneWorldStateInto contracts: never retain them.
================
*/
func (st *WorldStore) SnapshotExistingInto(key string, dst *WorldState) bool {
	st.mu.Lock()
	defer st.mu.Unlock()

	state, ok := st.states[key]
	if !ok {
		return false
	}
	st.advanceGroundWalk(key, state)
	CloneWorldStateInto(*state, dst)
	return true
}

/*
================
MovementCurrent

MovementCurrent validates a queued movement at delivery, without seeding a
disconnected actor. The reliable writer orders this decision with LIFE and
correction packets; a pre-death snapshot cannot publish after revival.
================
*/
func (st *WorldStore) MovementCurrent(key string, expected WorldState) bool {
	st.mu.Lock()
	defer st.mu.Unlock()
	w, ok := st.states[key]
	if !ok || w.LifeRevision != expected.LifeRevision || w.Spawn != expected.Spawn || w.MovementMode != expected.MovementMode {
		return false
	}
	if w.MoveSegment == nil || expected.MoveSegment == nil {
		return w.MoveSegment == expected.MoveSegment
	}
	return *w.MoveSegment == *expected.MoveSegment
}

/*
================
GroundPathCurrent

An untagged approach path is replaceable state, unlike a prediction-ID
receipt. Never start an already retired path after its terminal correction.
Retiming preserves the command revision and must not erase its only path.
================
*/
func (st *WorldStore) GroundPathCurrent(key string, expected WorldState) bool {
	if expected.groundRevision == 0 {
		return st.MovementCurrent(key, expected)
	}
	st.mu.Lock()
	defer st.mu.Unlock()
	state, ok := st.states[key]
	return ok && state.LifeRevision == expected.LifeRevision && state.groundRevision == expected.groundRevision && state.groundActive()
}

/*
================
AdmissionCurrent

A ground command acknowledgement is not a replaceable pose. Its accepted
intent remains valid after progression or collision, so the ordered writer
delivers it before that intent's stop correction. New commands and LIFE
changes still fence obsolete acknowledgements.
================
*/
func (st *WorldStore) AdmissionCurrent(key string, expected WorldState) bool {
	if expected.groundRevision == 0 {
		return st.MovementCurrent(key, expected)
	}
	st.mu.Lock()
	defer st.mu.Unlock()
	state, ok := st.states[key]
	return ok && state.LifeRevision == expected.LifeRevision && state.groundRevision == expected.groundRevision
}

/*
================
Update

Update runs fn on the character's state under the lock and returns a safe
copy of the result. fn must REPLACE MoveSegment, never mutate it in place
(the tick loop's snapshot contract).
================
*/
func (st *WorldStore) Update(key string, seed func() WorldState, fn func(*WorldState)) WorldState {
	st.mu.Lock()
	defer st.mu.Unlock()

	state := st.state(key, seed)
	st.advanceGroundWalk(key, state)
	previous := state.MoveSegment
	previousSpawn, previousLife := state.Spawn, state.LifeRevision
	owner := state.GoalOwner()
	if state.groundActive() {
		owner = state.Ground.owner
	}
	before := movementFieldsOf(state)
	fn(state)
	if previous == state.MoveSegment && (previousLife != state.LifeRevision || previousSpawn != state.Spawn) {
		state.groundRevision++
		state.Ground = nil
		delete(st.groundUpdates, key)
	}
	st.bindGroundWalk(key, state, previous, owner)
	st.noteMovementLocked(key, before, state)
	return CloneWorldState(*state)
}

/*
================
Forget

Forget drops a character's live-position entry. Session close routes
here (Runtime.ForgetCharacter) so a departed character does not hold a
world entry for the life of the process; the goal plane already
persisted on the record (writeBackWorld on every accepted op), so the
next touch simply re-seeds from it. Idempotent on an absent key.
================
*/
func (st *WorldStore) Forget(key string) {
	st.mu.Lock()
	defer st.mu.Unlock()

	delete(st.states, key)
	delete(st.groundUpdates, key)
	st.interest.remove(key)
	if clock := st.clocks[key]; clock != nil {
		// A watch taken before the Forget must not outlive it: the
		// re-seeded actor gets a fresh clock.
		clock.Add(1)
		delete(st.clocks, key)
	}
}

/*
================
SeedWorldState

SeedWorldState builds the first-touch world state for a character: the
persisted world record when it carries a complete spawn, else the race
start profile - the same fallback the fixture's missionWorldStateForCharacter
applies. The spawn is taken whole or not at all: mixing the start region
with saved coordinates places the character in a region it never stood
in. The persisted record has no segment plane (nothing is in flight
across a login).
================
*/
func SeedWorldState(character *domain.Character) WorldState {
	profile := ChinaStartProfile()
	if character != nil && strings.HasPrefix(character.ModelCodename, "CHAR_EU") {
		profile = EuropeStartProfile()
	}
	state := DefaultWorldState(profile)

	if character == nil {
		state.unbound = true
		return state
	}
	if character.World == nil {
		return state
	}
	world := character.World
	if world.MovementMode != nil {
		state.MovementMode = CoerceRunWalkMode(uint8(*world.MovementMode), RunMode)
	}
	state.SpawnSet = world.SpawnSet
	if world.SpawnSet {
		state.MovementSourceSeeded = true
	}
	if world.Spawn == nil {
		return state
	}
	spawn := world.Spawn
	if !CompleteWorldSpawn(spawn) {
		log.WithField("character", character.Name).Warn("simulation: saved spawn is incomplete; seeding the race start")
		return state
	}
	state.Spawn.RegionID = uint16(*spawn.RegionID)
	state.Spawn.X, state.Spawn.Y, state.Spawn.Z = *spawn.X, *spawn.Y, *spawn.Z
	if spawn.Angle != nil {
		state.Spawn.Angle = uint16(*spawn.Angle & 0xFFFF)
	}
	// Heal records persisted before goal-frame normalization existed: a spawn
	// saved as enter-region + multi-sector overflow re-seeds in its canonical
	// frame, so settled reads (drops, tick corrections, the next move's
	// source block) stop shipping the stale region word.
	state.Spawn = NormalizeSpawnFrame(state.Spawn)
	return state
}

/*
================
CompleteWorldSpawn

Whether a saved spawn names a position by itself: a region inside the
16-bit region space and three finite coordinates. The angle may be absent.
================
*/
func CompleteWorldSpawn(spawn *domain.WorldSpawn) bool {
	if spawn == nil || spawn.RegionID == nil || *spawn.RegionID <= 0 || *spawn.RegionID > 0xffff {
		return false
	}
	for _, value := range []*float64{spawn.X, spawn.Y, spawn.Z} {
		if value == nil || math.IsNaN(*value) || math.IsInf(*value, 0) {
			return false
		}
	}
	return true
}
