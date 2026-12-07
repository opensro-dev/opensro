/*
===========================================================================

dungeon.go - one fortress's Cave of Discipline, as the manager keeps it

The later server keeps a fortress's cave in its fortress record: a byte
counting the day's creations beside the last creation's date, and the
open layer in the live instance alone. This file is the port's same
split (#5726 slice 2): the counter and stamp ride the persisted row
(persist.go), while the open layer is runtime state that dies with the
process. The manager doors (action/fortress_dungeon.go) own admission
and the wire; this authority owns the state both read.

The day rule is the native one: the count resets on the first manager
query of a new local day, and only there. A create reads the counter
exactly as stored, so a fortress at its limit stays refused until
someone asks the manager - the window always asks first.

===========================================================================
*/
package fortress

import (
	"time"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/siegedungeon"
)

// dungeonState is a fortress's live cave: the opened world layer, how
// many players stand inside it, and who has paid this opening's entry
// charge (their re-entries are free). It is never persisted; a restart
// finds every cave shut.
type dungeonState struct {
	open   bool
	lease  instance.Lease
	inside int
	paid   map[string]bool
}

/*
================
DungeonSnapshot

One fortress's cave as the manager window reads it: whether a layer is
open and how many players stand inside, today's creation count exactly
as persisted, and the open layer's lease (zero while shut).
================
*/
type DungeonSnapshot struct {
	Open      bool
	Inside    int
	Creations int
	StampMs   int64
	Lease     instance.Lease
}

/*
================
Dungeon

The cave's snapshot for one fortress; false when the shard does not
serve the fortress.
================
*/
func (a *Authority) Dungeon(divisionID string, fortressID uint32) (DungeonSnapshot, bool) {
	if a == nil {
		return DungeonSnapshot{}, false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	record, ok := a.divisionLocked(divisionID).records[fortressID]
	if !ok {
		return DungeonSnapshot{}, false
	}
	return DungeonSnapshot{
		Open:      record.dungeon.open,
		Inside:    record.dungeon.inside,
		Creations: record.CreatedDungeonCount,
		StampMs:   record.CreatedDungeonStampMs,
		Lease:     record.dungeon.lease,
	}, true
}

/*
================
RefreshDungeonCreations

The manager query's janitor: when the last creation fell on another
local day, the day's count restarts at zero and the restart is written
before the answer goes out (a failed write keeps the stored count, and
the next query tries again). Returns the count the window shows.
================
*/
func (a *Authority) RefreshDungeonCreations(divisionID string, fortressID uint32, now time.Time) (int, bool) {
	if a == nil {
		return 0, false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	record, ok := a.divisionLocked(divisionID).records[fortressID]
	if !ok {
		return 0, false
	}
	if record.CreatedDungeonCount == 0 || sameLocalDay(record.CreatedDungeonStampMs, now) {
		return record.CreatedDungeonCount, true
	}
	stored := record.CreatedDungeonCount
	record.CreatedDungeonCount = 0
	if err := a.saveRecordLocked(divisionID, record); err != nil {
		record.CreatedDungeonCount = stored
		return stored, true
	}
	return 0, true
}

/*
================
sameLocalDay

Whether the creation stamp and now share a local calendar day - the
native comparison of the stored date's year, month and day.
================
*/
func sameLocalDay(stampMs int64, now time.Time) bool {
	stamp := time.UnixMilli(stampMs).In(now.Location())
	return stamp.Year() == now.Year() && stamp.Month() == now.Month() && stamp.Day() == now.Day()
}

/*
================
OpenDungeon

Stands a freshly opened layer as the fortress's cave and counts the
creation, persisted before the door answers: a failed write undoes
the whole change, so the manager never reports a cave the store does
not hold. False when the fortress is unserved or a cave already stands
(the door refuses both earlier; this is the lock's own word).
================
*/
func (a *Authority) OpenDungeon(divisionID string, fortressID uint32, lease instance.Lease, now time.Time) bool {
	if a == nil {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	record, ok := a.divisionLocked(divisionID).records[fortressID]
	if !ok || record.dungeon.open {
		return false
	}
	previousCount, previousStamp := record.CreatedDungeonCount, record.CreatedDungeonStampMs
	record.dungeon = dungeonState{open: true, lease: lease, paid: map[string]bool{}}
	record.CreatedDungeonCount++
	record.CreatedDungeonStampMs = now.UnixMilli()
	if err := a.saveRecordLocked(divisionID, record); err != nil {
		record.dungeon = dungeonState{}
		record.CreatedDungeonCount, record.CreatedDungeonStampMs = previousCount, previousStamp
		return false
	}
	return true
}

/*
================
DungeonEnter

Counts one entrant inside the open cave and, on a charged entry,
records the payment: that name's later entries into this same opening
are free. False when no cave stands or the layer already holds the
world row's resident limit (siegedungeon.PlayerLimit) - the entry
door reads the same limit for its earlier refusal, so this is the
lock's own word under a race the door cannot see.
================
*/
func (a *Authority) DungeonEnter(divisionID string, fortressID uint32, name string, charged bool) bool {
	if a == nil {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	record, ok := a.divisionLocked(divisionID).records[fortressID]
	if !ok || !record.dungeon.open || record.dungeon.inside >= siegedungeon.PlayerLimit {
		return false
	}
	record.dungeon.inside++
	if charged {
		if record.dungeon.paid == nil {
			record.dungeon.paid = map[string]bool{}
		}
		record.dungeon.paid[name] = true
	}
	return true
}

/*
================
DungeonEntrantPaid

Whether the name has already paid this opening's entry charge - the
manager query's free-admission byte and the entry door's re-entry
rule read the same set, which dies with the opening.
================
*/
func (a *Authority) DungeonEntrantPaid(divisionID string, fortressID uint32, name string) bool {
	if a == nil {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	record, ok := a.divisionLocked(divisionID).records[fortressID]
	if !ok || !record.dungeon.open {
		return false
	}
	return record.dungeon.paid[name]
}

/*
================
DungeonLeave

Takes one resident off the cave's inside count, never below zero: a
leave the count never saw (a restart found every cave shut) is a no-op.
The name's payment stands - a landed entry earned this opening's free
re-entries. A transfer that never landed rolls back through
DungeonEntryRollback instead.
================
*/
func (a *Authority) DungeonLeave(divisionID string, fortressID uint32) {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	record, ok := a.divisionLocked(divisionID).records[fortressID]
	if ok {
		dungeonLeaveLocked(record)
	}
}

/*
================
DungeonEntryRollback

Undoes one counted entry whose transfer never landed: the count comes
off, and a charged entry's payment is forgotten, so a later entry pays
again - the refund that travels with it must not leave a free entry
behind. Only a charged entry is forgotten; a free re-entry whose
transfer fails leaves the earlier payment standing. A leave after a
landed transfer keeps the payment (that opening's re-entries are
free), which is DungeonLeave's rule.
================
*/
func (a *Authority) DungeonEntryRollback(divisionID string, fortressID uint32, name string, charged bool) {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	record, ok := a.divisionLocked(divisionID).records[fortressID]
	if !ok {
		return
	}
	dungeonLeaveLocked(record)
	if charged {
		delete(record.dungeon.paid, name)
	}
}

/*
================
DungeonLeaveByLease

The same decrement addressed by the open layer's lease: the generic
instance return path knows the world a character left, not the
fortress whose cave it was, so it finds the fortress here (at most one
record per division holds a given lease). Nothing happens when no
record holds the lease.
================
*/
func (a *Authority) DungeonLeaveByLease(divisionID string, lease instance.Lease) {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, record := range a.divisionLocked(divisionID).records {
		if record.dungeon.open && record.dungeon.lease == lease {
			dungeonLeaveLocked(record)
			return
		}
	}
}

/*
================
dungeonLeaveLocked

The inside count's one decrement, floored at zero.
================
*/
func dungeonLeaveLocked(record *Record) {
	if record.dungeon.inside > 0 {
		record.dungeon.inside--
	}
}
