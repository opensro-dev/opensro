/*
===========================================================================

dungeon_test.go - the cave's counter, its day rule and its save discipline

===========================================================================
*/
package fortress

import (
	"fmt"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/siegedungeon"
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
	if !ok || !snapshot.Open || snapshot.Inside != 0 || snapshot.Creations != 1 ||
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
TestDungeonEnterCountsAndPays

Entries count up to the world row's limit, a charged entry marks its
name paid for this opening only, and the leaves (by fortress, then by
lease) bring the count back down without going under zero.
================
*/
func TestDungeonEnterCountsAndPays(t *testing.T) {
	a, _ := dungeonFixture(t, domain.FortressRecord{FortressID: 1, GuildID: 41})
	lease := instance.Lease{ID: instance.Pack(61, 1), Generation: 1}
	if a.DungeonEnter("a", 1, "early", true) {
		t.Fatal("entry into a shut cave accepted")
	}
	if !a.OpenDungeon("a", 1, lease, dungeonTestDay) {
		t.Fatal("creation refused")
	}
	if !a.DungeonEnter("a", 1, "first", true) || !a.DungeonEnter("a", 1, "second", false) {
		t.Fatal("entries into the open cave refused")
	}
	if !a.DungeonEntrantPaid("a", 1, "first") || a.DungeonEntrantPaid("a", 1, "second") {
		t.Fatal("the paid record does not match who was charged")
	}
	snapshot, _ := a.Dungeon("a", 1)
	if snapshot.Inside != 2 {
		t.Fatalf("inside = %d, want 2", snapshot.Inside)
	}
	a.DungeonLeave("a", 1)
	a.DungeonLeaveByLease("a", lease)
	a.DungeonLeave("a", 1)
	snapshot, _ = a.Dungeon("a", 1)
	if snapshot.Inside != 0 {
		t.Fatalf("inside after the leaves = %d, want 0 floored", snapshot.Inside)
	}
	if !a.DungeonEnter("a", 1, "third", true) || !a.DungeonEnter("a", 1, "third", false) {
		t.Fatal("the re-entry pair refused")
	}
	a.DungeonEntryRollback("a", 1, "third", false)
	if !a.DungeonEntrantPaid("a", 1, "third") {
		t.Fatal("a free re-entry's failed transfer forgot the payment")
	}
	a.DungeonEntryRollback("a", 1, "third", true)
	if a.DungeonEntrantPaid("a", 1, "third") {
		t.Fatal("a refunded entry still reads paid")
	}
	snapshot, _ = a.Dungeon("a", 1)
	if snapshot.Inside != 0 {
		t.Fatalf("inside after the rollbacks = %d, want 0", snapshot.Inside)
	}
	for i := range siegedungeon.PlayerLimit {
		if !a.DungeonEnter("a", 1, fmt.Sprint("filler", i), false) {
			t.Fatalf("filler %d refused below the limit", i)
		}
	}
	if a.DungeonEnter("a", 1, "one too many", false) {
		t.Fatal("entry past the resident limit accepted")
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
