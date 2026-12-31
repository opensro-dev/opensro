/*
===========================================================================

dungeon_test.go - the cave's counter, its day rule and its save discipline

===========================================================================
*/
package fortress

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/instance"
)

var dungeonTestDay = time.Date(2026, 12, 5, 10, 0, 0, 0, time.Local)

/*
================
dungeonFixture
================
*/
func dungeonFixture(t *testing.T, row domain.FortressRecord) (*Authority, *memoryFortressStore) {
	t.Helper()
	store := &memoryFortressStore{records: map[uint32]domain.FortressRecord{1: row}}
	a := New([]Catalog{{ID: 1}})
	if err := a.Restore("a", store); err != nil {
		t.Fatal(err)
	}
	return a, store
}

/*
================
TestDungeonOpenCountsAndPersists
================
*/
func TestDungeonOpenCountsAndPersists(t *testing.T) {
	a, store := dungeonFixture(t, domain.FortressRecord{FortressID: 1, GuildID: 41})
	lease := instance.Lease{ID: instance.Pack(61, 1), Generation: 1}
	if !a.OpenDungeon("a", 1, lease, dungeonTestDay) {
		t.Fatal("first creation refused")
	}
	snapshot, ok := a.Dungeon("a", 1)
	if !ok || !snapshot.Open || snapshot.Creations != 1 ||
		snapshot.StampMs != dungeonTestDay.UnixMilli() || snapshot.Lease != lease {
		t.Fatalf("snapshot after create = %+v, %v", snapshot, ok)
	}
	if a.OpenDungeon("a", 1, lease, dungeonTestDay) {
		t.Fatal("second open over a standing cave accepted")
	}
	restarted := New([]Catalog{{ID: 1}})
	if err := restarted.Restore("a", store); err != nil {
		t.Fatal(err)
	}
	snapshot, _ = restarted.Dungeon("a", 1)
	if snapshot.Open || snapshot.Creations != 1 || snapshot.StampMs != dungeonTestDay.UnixMilli() {
		t.Fatalf("snapshot after restart = %+v; want the count kept and the cave shut", snapshot)
	}
}

/*
================
TestDungeonOpenUndoesAFailedSave
================
*/
func TestDungeonOpenUndoesAFailedSave(t *testing.T) {
	a, store := dungeonFixture(t, domain.FortressRecord{FortressID: 1, GuildID: 41})
	store.fail = true
	if a.OpenDungeon("a", 1, instance.Lease{ID: instance.Pack(61, 1), Generation: 1}, dungeonTestDay) {
		t.Fatal("creation over a failing store confirmed")
	}
	snapshot, _ := a.Dungeon("a", 1)
	if snapshot.Open || snapshot.Creations != 0 || snapshot.StampMs != 0 {
		t.Fatalf("failed save left cave state behind: %+v", snapshot)
	}
	if _, ok := a.Dungeon("a", 2); ok {
		t.Fatal("unserved fortress reported a cave")
	}
	if a.OpenDungeon("a", 2, instance.Lease{}, dungeonTestDay) {
		t.Fatal("unserved fortress opened a cave")
	}
}

/*
================
TestDungeonPaymentsEndWithTheCave

A charged entry marks its name paid for this opening only. The cave's end
is found by its layer's lease: another layer's end leaves it standing,
its own shuts it, forgets who paid and lets the next one open.
================
*/
func TestDungeonPaymentsEndWithTheCave(t *testing.T) {
	a, _ := dungeonFixture(t, domain.FortressRecord{FortressID: 1, GuildID: 41})
	lease := instance.Lease{ID: instance.Pack(61, 1), Generation: 1}
	a.DungeonEntryPaid("a", 1, "early")
	if !a.OpenDungeon("a", 1, lease, dungeonTestDay) {
		t.Fatal("creation refused")
	}
	a.DungeonEntryPaid("a", 1, "first")
	if !a.DungeonEntrantPaid("a", 1, "first") || a.DungeonEntrantPaid("a", 1, "early") {
		t.Fatal("the paid record does not match who was charged")
	}
	next := instance.Lease{ID: lease.ID, Generation: 2}
	a.CloseDungeon("a", next)
	if snapshot, _ := a.Dungeon("a", 1); !snapshot.Open {
		t.Fatal("another layer's end shut the cave")
	}
	a.CloseDungeon("a", lease)
	if snapshot, _ := a.Dungeon("a", 1); snapshot.Open || snapshot.Creations != 1 {
		t.Fatalf("after its end the cave is %+v, want shut with the creation still counted", snapshot)
	}
	if !a.OpenDungeon("a", 1, next, dungeonTestDay) || a.DungeonEntrantPaid("a", 1, "first") {
		t.Fatal("the next cave did not open for a fresh charge")
	}
}

/*
================
TestDungeonRefreshRestartsTheDay
================
*/
func TestDungeonRefreshRestartsTheDay(t *testing.T) {
	yesterday := dungeonTestDay.AddDate(0, 0, -1)
	a, store := dungeonFixture(t, domain.FortressRecord{
		FortressID: 1, GuildID: 41, CreatedDungeonCount: 2, CreatedDungeonStampMs: yesterday.UnixMilli(),
	})
	count, ok := a.RefreshDungeonCreations("a", 1, dungeonTestDay)
	if !ok || count != 0 {
		t.Fatalf("refresh on a new day = %d, %v; want 0", count, ok)
	}
	if store.records[1].CreatedDungeonCount != 0 || store.records[1].CreatedDungeonStampMs != yesterday.UnixMilli() {
		t.Fatalf("stored row after refresh = %+v; want the count zeroed and the stamp kept", store.records[1])
	}
	count, _ = a.RefreshDungeonCreations("a", 1, dungeonTestDay.Add(2*time.Hour))
	if count != 0 {
		t.Fatalf("same-day refresh = %d, want the standing 0", count)
	}
}

/*
================
TestDungeonRefreshKeepsTheCountWithinTheDay
================
*/
func TestDungeonRefreshKeepsTheCountWithinTheDay(t *testing.T) {
	a, _ := dungeonFixture(t, domain.FortressRecord{
		FortressID: 1, GuildID: 41, CreatedDungeonCount: 1, CreatedDungeonStampMs: dungeonTestDay.UnixMilli(),
	})
	count, ok := a.RefreshDungeonCreations("a", 1, dungeonTestDay.Add(13*time.Hour))
	if !ok || count != 1 {
		t.Fatalf("same-day refresh = %d, %v; want the stored 1", count, ok)
	}
	stale := dungeonTestDay.AddDate(0, 0, -2)
	other, otherStore := dungeonFixture(t, domain.FortressRecord{
		FortressID: 1, GuildID: 41, CreatedDungeonCount: 2, CreatedDungeonStampMs: stale.UnixMilli(),
	})
	otherStore.fail = true
	count, _ = other.RefreshDungeonCreations("a", 1, dungeonTestDay)
	if count != 2 {
		t.Fatalf("refresh over a failing store = %d, want the stored 2 kept", count)
	}
}
