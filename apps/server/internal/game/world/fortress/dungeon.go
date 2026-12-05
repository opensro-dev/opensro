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
)

// dungeonState is a fortress's live cave: the opened world layer and
// how many players stand inside it (the entry slice's count). It is
// never persisted; a restart finds every cave shut.
type dungeonState struct {
	open   bool
	lease  instance.Lease
	inside int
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
	record.dungeon = dungeonState{open: true, lease: lease}
	record.CreatedDungeonCount++
	record.CreatedDungeonStampMs = now.UnixMilli()
	if err := a.saveRecordLocked(divisionID, record); err != nil {
		record.dungeon = dungeonState{}
		record.CreatedDungeonCount, record.CreatedDungeonStampMs = previousCount, previousStamp
		return false
	}
	return true
}
