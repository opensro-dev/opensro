/*
===========================================================================

statscache.go - each character's evaluated stats, shared while every input stands still

PlayerStatsWithModifiers rebuilds the whole keeper projection on every
call: per hit, per effect refresh, per recovery tick, usually over a
snapshot whose stat inputs did not move since the last call (live
profile, #1943: 0.43 GB/min cumulative). The result is a pure function
of the snapshot's stat content, the four reference sources, the effect
writes and the abnormal block, so one character's answer is computed
once and shared until any of that content moves. Each character keeps
a few call shapes (statsVariantsPerCharacter): the plain read and the
effect-lane reads of the same tick must not evict each other.

The cache is keyed on CONTENT, like rankcache.go and
projectioncache.go: any writer of the character, the effects or the
block, in any package, misses on its next read. No writer has to
remember to invalidate anything.

Results handed out are shared and read-only: Stats is returned by
value, its keeper graph is never mutated after the build
(paramkeeper's Value is a pure read), and its remaining reference
fields are read-only snapshots, the same posture projectioncache.go
takes with the learned power dictionary. Callers keep setting scalar
fields on their own copy, as effectstats.go does with AbnormalMask.
The cache is safe for concurrent use; a miss computes outside the lock.

===========================================================================
*/
package combat

import (
	"container/list"
	"slices"
	"sync"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/paramkeeper"
)

// statsCacheMax bounds the memo; the least recently used entry leaves
// first. Production peaks at a few dozen characters.
const statsCacheMax = 2048

// statsVariantsPerCharacter bounds one character's retained call
// shapes. A character in a fight is read plain by its own attacks and
// with effect writes and an abnormal block by the effect and recovery
// lanes in the same tick (#2030); one slot per character thrashed on
// that alternation and rebuilt the projection on every read.
const statsVariantsPerCharacter = 4

/*
================
statsCore

The scalar half of one memo key: the reference sources the projection
resolves through, and the snapshot scalars playerSnapshotCore and the
stats head read. Comparable, so a lookup compares it whole.
================
*/
type statsCore struct {
	itemsSource  uintptr
	skillsSource uintptr
	magicSource  uintptr
	setsSource   uintptr
	level        int64
	maxLevel     int64
	strength     int64
	intellect    int64
	bodyStatus   uint8
	jobGear      bool
}

/*
================
statsMemoCore

The scalar key of a stats call, and whether the call may memoise at
all. A character without an ID, a core pointer the projection would
refuse, or a reference source without an identity is computed fresh,
exactly as the projection caches treat their sources.
================
*/
func statsMemoCore(character *domain.Character, catalogs Catalogs) (statsCore, bool) {
	var core statsCore
	if character == nil || character.ID == 0 {
		return core, false
	}
	core.itemsSource = sourceIdentity(catalogs.Items)
	core.skillsSource = sourceIdentity(catalogs.Skills)
	core.magicSource = sourceIdentity(catalogs.MagicOptions)
	if catalogs.Sets != nil {
		core.setsSource = sourceIdentity(catalogs.Sets)
		if core.setsSource == 0 {
			return core, false
		}
	}
	if core.itemsSource == 0 || core.skillsSource == 0 || core.magicSource == 0 {
		return core, false
	}
	if character.Level == nil || character.Strength == nil || character.Intellect == nil {
		return core, false
	}
	core.level = *character.Level
	core.maxLevel = core.level
	if character.MaxLevel != nil {
		core.maxLevel = *character.MaxLevel
	}
	core.strength = *character.Strength
	core.intellect = *character.Intellect
	core.bodyStatus = character.NativeBodyStatus
	core.jobGear = catalogs.JobGear
	return core, true
}

/*
================
statsEquipRow

The fields of one equipped row the projection reads: identity, plus,
variance, durability and its magic options. The stack count is not
keyed: ammunition contributes no stats, and its count moves per shot.
================
*/
type statsEquipRow struct {
	slot         int64
	refObjID     uint32
	codename     string
	typeFlags    uint16
	plus         int64
	varianceBits string
	durability   int64
	magicOptions []uint64
}

/*
================
statsAvatarRow

The fields of one avatar row the projection reads (avataroptions.go):
what it is, its magic options, and its socket, which names the keeper
source of the row's writes.
================
*/
type statsAvatarRow struct {
	slot         int64
	refObjID     uint32
	codename     string
	magicOptions []uint64
}

/*
================
statsSpirit

The worn Spirit's contribution as the projection reads it
(spiritOptionWrites): absent, or its socket and three numbers. Its
skills are not here; they feed no stat.
================
*/
type statsSpirit struct {
	present       bool
	slot          int64
	hp, mp, block uint32
}

/*
================
statsSpiritKey
================
*/
func statsSpiritKey(avatar *domain.AvatarInventory) statsSpirit {
	if avatar == nil || avatar.Spirit == nil {
		return statsSpirit{}
	}
	s := avatar.Spirit
	return statsSpirit{present: true, slot: s.Slot, hp: s.HPPercent, mp: s.MPPercent, block: s.Block}
}

/*
================
statsEntry

One character's memoised stats: the content they were computed from,
and the result.
================
*/
type statsEntry struct {
	id        int64
	core      statsCore
	skills    []uint32
	masteries []domain.CharacterMastery
	equipment []statsEquipRow
	avatar    []statsAvatarRow
	jobGear   []statsEquipRow
	spirit    statsSpirit
	modifiers []paramkeeper.Write
	hasBlock  bool
	block     [abnormal.MaxModifiers]abnormal.Modifier
	stats     Stats
	loadout   Loadout
	err       error
	at        *list.Element
}

/*
================
statsCache
================
*/
type statsCache struct {
	mu      sync.Mutex
	entries map[int64][]*statsEntry
	order   *list.List
}

var playerStatsMemo = statsCache{entries: make(map[int64][]*statsEntry), order: list.New()}

/*
================
LookupMemoizedPlayerStats

The memoised result of an identical PlayerStatsWithModifiers call,
without computing or storing. The comparison walks the character in
place and allocates nothing; the caller owns the record's read
discipline (a store read door for a live record, none for a detached
copy). A miss changes nothing: the full call still computes and
memoises, so a reader that cannot hold a copy (the waiting cast,
#2139) abstains on a miss and lets the full call judge.
================
*/
func LookupMemoizedPlayerStats(
	character *domain.Character,
	catalogs Catalogs,
	modifiers []paramkeeper.Write,
	block *abnormal.Block,
) (Stats, Loadout, error, bool) {
	return playerStatsMemo.lookup(character, catalogs, modifiers, block)
}

/*
================
statsCache.lookup

The memoised stats of an identical call. The comparison walks the
snapshot in place and allocates nothing.
================
*/
func (cache *statsCache) lookup(
	character *domain.Character,
	catalogs Catalogs,
	modifiers []paramkeeper.Write,
	block *abnormal.Block,
) (Stats, Loadout, error, bool) {
	core, ok := statsMemoCore(character, catalogs)
	if !ok {
		return Stats{}, Loadout{}, nil, false
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	variants := cache.entries[character.ID]
	for i, entry := range variants {
		if !entry.matches(character, core, modifiers, block) {
			continue
		}
		if i > 0 {
			copy(variants[1:i+1], variants[:i])
			variants[0] = entry
		}
		cache.order.MoveToFront(entry.at)
		return entry.stats, entry.loadout, entry.err, true
	}
	return Stats{}, Loadout{}, nil, false
}

/*
================
statsEntry.matches

Whether this entry was computed from exactly this call: the scalar
core plus every content band, compared in place.
================
*/
func (entry *statsEntry) matches(
	character *domain.Character,
	core statsCore,
	modifiers []paramkeeper.Write,
	block *abnormal.Block,
) bool {
	return entry.core == core &&
		slices.Equal(entry.skills, domain.SkillsWithSockets(character)) &&
		slices.Equal(entry.masteries, character.Masteries) &&
		statsEquipmentEqual(entry.equipment, character.MissionInventory) &&
		statsAvatarEqual(entry.avatar, character.AvatarInventory) &&
		statsEquipmentEqual(entry.jobGear, character.WornJobGear()) &&
		entry.spirit == statsSpiritKey(character.AvatarInventory) &&
		slices.Equal(entry.modifiers, modifiers) &&
		entry.hasBlock == (block != nil) &&
		(block == nil || entry.block == block.Modifiers)
}

/*
================
statsCache.insert

Memoise one computed result under the content it came from. The key
slices are cloned: the caller's snapshot and writes stay theirs.
================
*/
func (cache *statsCache) insert(
	character *domain.Character,
	catalogs Catalogs,
	modifiers []paramkeeper.Write,
	block *abnormal.Block,
	stats Stats,
	loadout Loadout,
	err error,
) {
	core, ok := statsMemoCore(character, catalogs)
	if !ok {
		return
	}
	entry := &statsEntry{
		id:        character.ID,
		core:      core,
		skills:    slices.Clone(domain.SkillsWithSockets(character)),
		masteries: slices.Clone(character.Masteries),
		equipment: statsEquipmentKey(character.MissionInventory),
		avatar:    statsAvatarKey(character.AvatarInventory),
		jobGear:   statsEquipmentKey(character.WornJobGear()),
		spirit:    statsSpiritKey(character.AvatarInventory),
		modifiers: slices.Clone(modifiers),
		hasBlock:  block != nil,
		stats:     stats,
		loadout:   loadout,
		err:       err,
	}
	if block != nil {
		entry.block = block.Modifiers
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	variants := cache.entries[character.ID]
	for i, old := range variants {
		if !old.matches(character, core, modifiers, block) {
			continue
		}
		at := old.at
		*old = *entry
		old.at = at
		if i > 0 {
			copy(variants[1:i+1], variants[:i])
			variants[0] = old
		}
		cache.order.MoveToFront(old.at)
		return
	}
	entry.at = cache.order.PushFront(entry)
	variants = append([]*statsEntry{entry}, variants...)
	for len(variants) > statsVariantsPerCharacter {
		cache.order.Remove(variants[len(variants)-1].at)
		variants = variants[:len(variants)-1]
	}
	cache.entries[character.ID] = variants
	for cache.order.Len() > statsCacheMax {
		oldest := cache.order.Back().Value.(*statsEntry)
		cache.removeEntry(oldest)
	}
}

/*
================
statsCache.removeEntry

Drop one entry from the recency list and its character's variants.
The caller holds the lock and keeps its own slice bookkeeping.
================
*/
func (cache *statsCache) removeEntry(entry *statsEntry) {
	cache.order.Remove(entry.at)
	variants := cache.entries[entry.id]
	for i, other := range variants {
		if other == entry {
			variants = append(variants[:i], variants[i+1:]...)
			break
		}
	}
	if len(variants) == 0 {
		delete(cache.entries, entry.id)
		return
	}
	cache.entries[entry.id] = variants
}

/*
================
statsEquipmentKey

The equipment band of these rows as a memo key: slot order, minus the
stack count. The worn job gear has slots of the same range and shares it.
================
*/
func statsEquipmentKey(rows []domain.InventoryRow) []statsEquipRow {
	if len(rows) == 0 {
		return nil
	}
	key := make([]statsEquipRow, 0, inventory.EquipmentSlotEnd)
	for _, row := range rows {
		if row.Slot < 0 || row.Slot >= int64(inventory.EquipmentSlotEnd) {
			continue
		}
		key = append(key, statsEquipRow{
			slot:         row.Slot,
			refObjID:     row.RefObjID,
			codename:     row.Codename,
			typeFlags:    row.TypeFlags,
			plus:         row.Plus,
			varianceBits: row.VarianceBits,
			durability:   row.Durability,
			magicOptions: slices.Clone(row.MagicOptions),
		})
	}
	return key
}

/*
================
statsEquipmentEqual

Whether a stored equipment key still describes these rows, field by
field, in order. Only the equipment band is keyed, so a bag change on
the same character keeps the entry.
================
*/
func statsEquipmentEqual(key []statsEquipRow, rows []domain.InventoryRow) bool {
	i := 0
	for _, row := range rows {
		if row.Slot < 0 || row.Slot >= int64(inventory.EquipmentSlotEnd) {
			continue
		}
		if i >= len(key) {
			return false
		}
		k := key[i]
		if k.slot != row.Slot || k.refObjID != row.RefObjID || k.codename != row.Codename ||
			k.typeFlags != row.TypeFlags || k.plus != row.Plus || k.varianceBits != row.VarianceBits ||
			k.durability != row.Durability || !slices.Equal(k.magicOptions, row.MagicOptions) {
			return false
		}
		i++
	}
	return i == len(key)
}

/*
================
statsAvatarKey

The avatar rows as a memo key.
================
*/
func statsAvatarKey(avatar *domain.AvatarInventory) []statsAvatarRow {
	if avatar == nil {
		return nil
	}
	key := make([]statsAvatarRow, 0, len(avatar.Rows))
	for _, row := range avatar.Rows {
		key = append(key, statsAvatarRow{
			slot:         row.Slot,
			refObjID:     row.RefObjID,
			codename:     row.Codename,
			magicOptions: slices.Clone(row.MagicOptions),
		})
	}
	return key
}

/*
================
statsAvatarEqual

Whether a stored avatar key still describes this avatar inventory.
================
*/
func statsAvatarEqual(key []statsAvatarRow, avatar *domain.AvatarInventory) bool {
	if avatar == nil {
		return len(key) == 0
	}
	if len(key) != len(avatar.Rows) {
		return false
	}
	for i, row := range avatar.Rows {
		k := key[i]
		if k.slot != row.Slot || k.refObjID != row.RefObjID || k.codename != row.Codename ||
			!slices.Equal(k.magicOptions, row.MagicOptions) {
			return false
		}
	}
	return true
}

/*
================
ForgetPlayerStatsMemo

Drops a character's memoised stats when its session ends. Correctness
never depends on it (the memo is content-keyed); it returns the memory
early.
================
*/
func ForgetPlayerStatsMemo(id int64) {
	playerStatsMemo.mu.Lock()
	defer playerStatsMemo.mu.Unlock()
	for _, entry := range playerStatsMemo.entries[id] {
		playerStatsMemo.order.Remove(entry.at)
	}
	delete(playerStatsMemo.entries, id)
}
