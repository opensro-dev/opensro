/*
===========================================================================

beta_premium_test.go - exercise the release snapshot across real store boots

===========================================================================
*/
package store

import (
	"testing"

	"opensro.online/server/internal/domain"
)

func TestBetaPremiumSnapshot(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTest(t, dir, clock)
	tx, err := s.syncDBLocked().Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback() }()
	room := domain.NewAccountStorage()
	room.Capacity = domain.StorageMaxCapacity
	room.Gold = 12345
	room.ExpansionUses = 2
	room.MallRenewals = map[string]int64{"clock": 100}
	for i := range room.Capacity {
		room.Rows = append(room.Rows, domain.InventoryRow{Slot: i, Codename: "keep", RefObjID: 11, StackCount: 3})
	}
	if err := writeAccountStorageTx(tx, "full", room); err != nil {
		t.Fatal(err)
	}
	room.Rows = append(room.Rows[:7], room.Rows[8:]...)
	if err := writeAccountStorageTx(tx, "gap", room); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}

	result, err := s.GrantBetaPremium([]string{"fresh", "gap", "full", " fresh "}, 42, 55)
	if err != nil || result != (BetaPremiumResult{Granted: 2, Full: 1}) {
		t.Fatalf("first boot %+v %v", result, err)
	}
	s.Close()
	reopened := openTest(t, dir, clock)
	result, err = reopened.GrantBetaPremium([]string{"gap", "fresh", "new"}, 42, 55)
	if err != nil || result != (BetaPremiumResult{AlreadyApplied: true}) {
		t.Fatalf("reboot %+v %v", result, err)
	}
	for _, test := range []struct {
		id   string
		size int
		slot int64
	}{
		{"gap", 255, 7}, {"fresh", 1, 0}, {"full", 255, -1}, {"new", 0, -1},
	} {
		got, err := reopened.readAccountStorage(reopened.syncDBLocked(), test.id)
		if err != nil || len(got.Rows) != test.size {
			t.Fatalf("%s size %d, %v", test.id, len(got.Rows), err)
		}
		if test.size == 255 && (got.Gold != 12345 || got.ExpansionUses != 2 || got.MallRenewals["clock"] != 100) {
			t.Fatalf("%s lost warehouse state", test.id)
		}
		for _, row := range got.Rows {
			if row.Slot != test.slot {
				if row.Codename != "keep" || row.StackCount != 3 {
					t.Fatalf("%s replaced row %+v", test.id, row)
				}
				continue
			}
			if row.RefObjID != 42 || row.Codename != BetaPremiumPlus || !row.ForgeBound || row.CharacterBound || row.StackCount != 1 || row.TypeFlags != 55 || row.RentExpiresUnix != 0 {
				t.Fatalf("incorrect gift %+v", row)
			}
		}
	}
}

func TestBetaPremiumRollback(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	db := s.syncDBLocked()
	if _, err := db.Exec("CREATE TRIGGER reject_second BEFORE INSERT ON account_storage WHEN NEW.account_id = 'second' BEGIN SELECT RAISE(ABORT,'test failure'); END"); err != nil {
		t.Fatal(err)
	}
	ids := []string{"first", "second"}
	if _, err := s.GrantBetaPremium(ids, 42, 55); err == nil {
		t.Fatal("missing failure")
	}
	room, err := s.readAccountStorage(db, "first")
	if err != nil || len(room.Rows) != 0 {
		t.Fatalf("partial deposit %+v %v", room, err)
	}
	if _, err := db.Exec("DROP TRIGGER reject_second"); err != nil {
		t.Fatal(err)
	}
	result, err := s.GrantBetaPremium(ids, 42, 55)
	if err != nil || result.Granted != 2 {
		t.Fatalf("retry %+v %v", result, err)
	}
}
