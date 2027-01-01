/*
===========================================================================

tick_snapshots.go - one shared record copy per character per tick

The tick's steps each used to clone the same character record through
the snapshot roots (runtime_position.go): at 105 players the repeated
read-door clones were about 10 ms of the tick (#3099). While a tick
hook runs, the roots below serve one copy per character and copy kind
from this cache instead of cloning again.

THE INVARIANT (this cache is sound only while all of it holds):

  - A copy is cached with the record's write epoch (store
    CharacterWriteEpoch), read before the clone is taken. The copy is
    served again only while the live record still reports that
    epoch, and every write to a record - immediate or deferred, from
    a tick step or a packet handler - passes a store door that bumps
    the epoch under the write lock before the mutation is visible.
    An unchanged epoch therefore proves a fresh clone would return
    the same bytes, so sharing never serves stale state; the first
    root after any write re-clones.
  - Copies stay read-only in every reader's hands, the contract the
    snapshot roots already state. Nothing writes into a copy a root
    returned; a reader that must change state writes the live record
    through a door (which bumps the epoch and retires the copy).
  - The cache lives only between beginTickSnapshots and
    endTickSnapshots on the tick hook. Outside the bracket - packet
    handlers included - every root clones exactly as before. Inside
    it, the mutex (not the goroutine) is what a concurrent handler
    root call shares through, under the same epoch proof.

A composition without the epoch wired (detached fixtures) reports
unwired from Deps.WriteEpoch and nothing is ever shared.

===========================================================================
*/

package action

import (
	"sync"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

// tickSnapshotKind names one snapshot root's copy shape. Kinds never
// share an entry: an equipment copy drops rows a combat copy keeps, so
// a reader cleared for one shape must never be served another.
type tickSnapshotKind uint8

const (
	tickSnapshotFull tickSnapshotKind = iota
	tickSnapshotEquipment
	tickSnapshotCombat
	tickSnapshotCast
	tickSnapshotCompanion
	tickSnapshotKindCount
)

/*
================
tickSnapshotEntry

One cached copy and the write epoch the live record reported just
before the copy was cloned.
================
*/
type tickSnapshotEntry struct {
	epoch    uint64
	snapshot *enterworld.Character
}

/*
================
tickSnapshots

The tick's shared copies, one map per copy kind. mu guards active
and the maps: packet handlers reach the roots while a tick runs, and
the epoch proof - not the calling goroutine - is what makes a share
sound, so the maps must be safe for concurrent use.
================
*/
type tickSnapshots struct {
	mu     sync.Mutex
	active bool
	byKind [tickSnapshotKindCount]map[*enterworld.Character]tickSnapshotEntry
}

/*
================
beginTickSnapshots

Opens the cache for one tick hook. Called by TickHook and
MonsterActionTickHook before their first step.
================
*/
func (rt *Runtime) beginTickSnapshots() {
	rt.tickSnaps.mu.Lock()
	defer rt.tickSnaps.mu.Unlock()
	rt.tickSnaps.active = true
}

/*
================
endTickSnapshots

Closes the cache and drops every copy. Deferred by the tick hooks,
so a panicking step the ticker recovers still closes the bracket.
================
*/
func (rt *Runtime) endTickSnapshots() {
	rt.tickSnaps.mu.Lock()
	defer rt.tickSnaps.mu.Unlock()
	rt.tickSnaps.active = false
	for kind := range rt.tickSnaps.byKind {
		clear(rt.tickSnaps.byKind[kind])
	}
}

/*
================
tickSnapshot

The cached copy for the record and kind, when one is live. The
second result is the record's current write epoch, read before any
clone the caller is about to take: storing the fresh copy under that
epoch is sound because a write landing after the read moves the
epoch and retires the entry on the next lookup. ok is false outside
the tick bracket, without the epoch wired, and on any epoch move.
================
*/
func (rt *Runtime) tickSnapshot(kind tickSnapshotKind, character *enterworld.Character) (snapshot *enterworld.Character, epoch uint64, ok bool) {
	epoch, wired := rt.deps.WriteEpoch(character)
	if !wired {
		return nil, 0, false
	}
	rt.tickSnaps.mu.Lock()
	defer rt.tickSnaps.mu.Unlock()
	if !rt.tickSnaps.active {
		return nil, 0, false
	}
	entry, found := rt.tickSnaps.byKind[kind][character]
	if !found || entry.epoch != epoch {
		return nil, epoch, false
	}
	return entry.snapshot, epoch, true
}

/*
================
storeTickSnapshot

Keeps a fresh copy for the rest of the tick, under the epoch read
just before it was cloned (see tickSnapshot). A nil copy and a
closed bracket keep nothing.
================
*/
func (rt *Runtime) storeTickSnapshot(kind tickSnapshotKind, character *enterworld.Character, epoch uint64, snapshot *enterworld.Character) {
	if snapshot == nil {
		return
	}
	rt.tickSnaps.mu.Lock()
	defer rt.tickSnaps.mu.Unlock()
	if !rt.tickSnaps.active {
		return
	}
	copies := rt.tickSnaps.byKind[kind]
	if copies == nil {
		copies = make(map[*enterworld.Character]tickSnapshotEntry)
		rt.tickSnaps.byKind[kind] = copies
	}
	copies[character] = tickSnapshotEntry{epoch: epoch, snapshot: snapshot}
}

//============================================================================

/*
================
keptCastCopies

EntryActionSpeed's cast copies, kept across ticks (#3427). Every
session's snapshot reads the entry action speed in prepareTick, before
any tick hook opens the bracket above, so each read cloned the cast
copy again: 0.82 s of a 30 s live profile at 120 sessions, about 2.7 ms
a tick, for records that almost never change between two ticks.

Validity used to be the write epoch (#3427): sound, but an active
player's epoch moves almost every tick - a ground step and a vitals
pulse are real persisted changes - so the copies re-cloned anyway
(#4587, 0.82 s of the 2026-11-27 profile). The key is now the set of
inputs the entry read consumes (castCopyKey below): a copy is served
while every one of them stands on the live record, which steps and
vitals never move, and retired the first tick one does. The runtime
inputs of the same read (the installed effects, the abnormal block,
the howl and arcane grant tables, the town verdict from the live
world) are looked up fresh on every read either way, so they are no
part of the key. Lifetime stays two generations: rotateKeptCasts
(once a tick, from TickHook) drops the copies no read touched over
the last full tick, so a character that leaves the world is
released.

Copies stay read-only, as every snapshot root's do.
================
*/
type keptCastCopies struct {
	mu   sync.Mutex
	cur  map[*enterworld.Character]keptCastEntry
	prev map[*enterworld.Character]keptCastEntry
}

/*
================
keptCastEntry

One kept cast copy and the key its live record reported just before
the copy was cloned.
================
*/
type keptCastEntry struct {
	key      castCopyKey
	snapshot *enterworld.Character
}

// The FNV-1a 64-bit constants (the FNV hash spec) for the companion
// fold in castCompanionsKey; the fold must not allocate, so the hash
// runs by hand instead of through hash/fnv.
const (
	castKeyFNVOffset = 14695981039346656037
	castKeyFNVPrime  = 1099511628211
)

// The companion fold's fact markers (castCompanionsKey): each names
// one companion fact in the fold, clear of the identity bytes it
// neighbours.
const (
	castKeySummoned         = 0xa1
	castKeyCompanionDead    = 0xb0
	castKeyCompanionAlive   = 0xb1
	castKeyExpansionAllowed = 0xc1
)

/*
================
castKeyMix

One FNV-1a fold step.
================
*/
func castKeyMix(h, v uint64) uint64 {
	h ^= v
	h *= castKeyFNVPrime
	return h
}

/*
================
castCopyKey

Every value EntryActionSpeed's chain reads from the character record,
at the granularity it reads it at - the audit the cast-root banner in
skillcooldown.go keeps: the projection core (the level by value; the
high-water level's presence and below-level verdict, and the base
stats' presence - the projection validates those and builds its base
writes from the level alone, so a stat-point spend moves nothing it
consumes), the wanted streak level, the dressed
job, the worn suit tier, the slot-8 relation verdicts (job, cape,
suit), the body status, the life verdict, the attack-pet world
verdict, and per companion the identity, summoned and alive facts
and expansion verdict the wolf and penguin writers consult. The
verdicts are computed by the very helpers the writers call, so the
key cannot drift from them by paraphrase. A new read of the record
from this chain must add its input here, or the kept copy would
silently serve the old value; TestKeptCastCopySpeedAcrossStepDoors
and TestEntryActionSpeedCastCopyMatchesFullCopy guard the set.
================
*/
type castCopyKey struct {
	level         int64
	hasLevel      bool
	hasMaxLevel   bool
	maxBelowLevel bool
	hasStrength   bool
	hasIntellect  bool
	bodyStatus    uint8
	alive         bool
	dressedJob    uint8
	suitTier      int
	streakLevel   int64
	relationJob   uint8
	relationCape  uint8
	wearsSuit     bool
	petWorld      bool
	companionsKey uint64
}

/*
================
castCopyKeyOf

The live record's castCopyKey: the level by value, the other
projection-core fields at the granularity the projection consumes
them - the high-water level by whether it stands, and whether it
stands below the level (the projection's one error over it; without
it the mark resolves to the level itself), the base stats by
whether they stand.
================
*/
func (rt *Runtime) castCopyKeyOf(division string, c *enterworld.Character) castCopyKey {
	var key castCopyKey
	if c.Level != nil {
		key.level, key.hasLevel = *c.Level, true
	}
	if c.MaxLevel != nil {
		key.hasMaxLevel = true
		if c.Level != nil && *c.MaxLevel < *c.Level {
			key.maxBelowLevel = true
		}
	}
	if c.Strength != nil {
		key.hasStrength = true
	}
	if c.Intellect != nil {
		key.hasIntellect = true
	}
	key.bodyStatus = c.NativeBodyStatus
	key.alive = enterworld.CharacterAlive(c)
	key.dressedJob = enterworld.DressedJob(c)
	key.suitTier = rt.jobSuitTier(c)
	key.streakLevel = mostWantedLevel(c)
	key.relationJob, key.relationCape = rt.playerRelationEquipment(c)
	key.wearsSuit = wearsJobSuit(c, rt.deps.ItemReferences())
	key.petWorld = petExpansionWorld(c)
	key.companionsKey = rt.castCompanionsKey(division, c)
	return key
}

/*
================
castCompanionsKey

The companion fold of castCopyKey, in the canonical companion
order: identity and codename, the summoned and alive facts, and
the expansion verdict. FNV-1a by hand; allocates nothing.
================
*/
func (rt *Runtime) castCompanionsKey(division string, c *enterworld.Character) uint64 {
	h := uint64(castKeyFNVOffset)
	count := uint64(0)
	c.VisitCompanions(func(pet *domain.CharacterCOS) bool {
		count++
		h = castKeyMix(h, uint64(pet.GID))
		for i := 0; i < len(pet.Codename); i++ {
			h = castKeyMix(h, uint64(pet.Codename[i]))
		}
		if pet.Summoned {
			h = castKeyMix(h, castKeySummoned)
		}
		if pet.CurrentHP == 0 {
			h = castKeyMix(h, castKeyCompanionDead)
		} else {
			h = castKeyMix(h, castKeyCompanionAlive)
		}
		if rt.petExpansionAllowed(c, pet) {
			h = castKeyMix(h, castKeyExpansionAllowed)
		}
		return true
	})
	return castKeyMix(h, count)
}

/*
================
keptCastCopy

The cast copy for one EntryActionSpeed read: the kept copy while
every input it is read for stands on the live record (castCopyKey),
else a fresh cast root whose copy is kept under the key read before
it. A composition without the write epoch wired, and the castCopy
test seam, never keep anything.
================
*/
func (rt *Runtime) keptCastCopy(divisionID string, character *enterworld.Character) *enterworld.Character {
	if character == nil {
		return nil
	}
	if _, wired := rt.deps.WriteEpoch(character); !wired || rt.castCopy != nil {
		return rt.characterSnapshotCast(divisionID, character)
	}
	// The key walks the live record's fields: hold the read door for
	// that walk, as a miss's clone does, and let it go before the
	// cache lookup and any clone.
	guard := rt.deps.AcquireRead(divisionID)
	key := rt.castCopyKeyOf(divisionID, character)
	guard.Release()
	kept := &rt.keptCasts
	kept.mu.Lock()
	entry, found := kept.cur[character]
	if !found {
		if entry, found = kept.prev[character]; found {
			if kept.cur == nil {
				kept.cur = make(map[*enterworld.Character]keptCastEntry)
			}
			kept.cur[character] = entry
			delete(kept.prev, character)
		}
	}
	kept.mu.Unlock()
	if found && entry.key == key {
		return entry.snapshot
	}
	// A write landing between the key read and this clone keeps a
	// newer copy under the older key; the next read recomputes the
	// key and clones again whenever the write moved a consumed
	// input, as tickSnapshot's callers rely on.
	snapshot := rt.characterSnapshotCast(divisionID, character)
	if snapshot == nil {
		return nil
	}
	kept.mu.Lock()
	if kept.cur == nil {
		kept.cur = make(map[*enterworld.Character]keptCastEntry)
	}
	kept.cur[character] = keptCastEntry{key: key, snapshot: snapshot}
	kept.mu.Unlock()
	return snapshot
}

/*
================
rotateKeptCasts

Ages the kept cast copies by one generation: the copies no read
touched since the last rotation are dropped. Swapping the two maps
reuses their storage, so the steady state allocates nothing.
================
*/
func (rt *Runtime) rotateKeptCasts() {
	kept := &rt.keptCasts
	kept.mu.Lock()
	defer kept.mu.Unlock()
	kept.prev, kept.cur = kept.cur, kept.prev
	clear(kept.cur)
}
