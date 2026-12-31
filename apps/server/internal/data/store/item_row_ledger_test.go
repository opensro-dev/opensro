/*
===========================================================================

item_row_ledger_test.go - a lost unique item row is kept whole for a week

The item ledger (item_ledger.go) writes the whole row of a unique item
(a plus, or a Seal item) a character loses, through a bulk door or an
own-transaction door alike; ordinary rows and an upgrade write nothing;
the rows are dropped after lostRowRetentionMs.

===========================================================================
*/
package store

import (
	"encoding/json"
	"slices"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
)

// sealRingOptions are a fully blued Seal ring's encoded magic options
// (a live +10 ring's, 2026-12-11).
var sealRingOptions = []uint64{4294967493, 25769803847, 25769803853, 85899346087, 85899346093}

/*
================
sealRingRow
================
*/
func sealRingRow(slot int64) domain.InventoryRow {
	return domain.InventoryRow{
		Slot: slot, RefObjID: 42373, Codename: "ITEM_CH_RING_10_A_RARE", TypeFlags: 6828,
		Plus: 10, VarianceBits: "825", Durability: 1, StackCount: 1, MagicOptions: slices.Clone(sealRingOptions),
	}
}

/*
================
lostRows
================
*/
func lostRows(t *testing.T, s *Store, c *domain.Character) []LostItemRow {
	t.Helper()
	rows, err := s.LostItemRows(c.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

/*
================
decodedRow
================
*/
func decodedRow(t *testing.T, lost LostItemRow) domain.InventoryRow {
	t.Helper()
	var row domain.InventoryRow
	if err := json.Unmarshal([]byte(lost.Row), &row); err != nil {
		t.Fatal(err)
	}
	return row
}

/*
================
removeCodename
================
*/
func removeCodename(rows []domain.InventoryRow, codename string) []domain.InventoryRow {
	return slices.DeleteFunc(slices.Clone(rows), func(row domain.InventoryRow) bool { return row.Codename == codename })
}

/*
================
TestItemRowLedgerKeepsASoldRingWhole

An NPC sale is a bulk door: its count lands in an hourly bucket, and the
ring itself in item_row_ledger with its plus, stats and blues.
================
*/
func TestItemRowLedgerKeepsASoldRingWhole(t *testing.T) {
	t.Parallel()

	s := openTest(t, t.TempDir(), newTestClock())
	c := newItemCharacter(t, s, "RowSeller")
	s.UpdateCharacter(c, "exchange", func() bool {
		c.MissionInventory = append(c.MissionInventory, sealRingRow(14))
		return true
	})
	s.UpdateCharacter(c, "shop-transaction", func() bool {
		c.MissionInventory = removeCodename(c.MissionInventory, "ITEM_CH_RING_10_A_RARE")
		return true
	})
	rows := lostRows(t, s, c)
	if len(rows) != 1 || rows[0].Door != "shop-transaction" || rows[0].Item != "ITEM_CH_RING_10_A_RARE" {
		t.Fatalf("lost rows %+v", rows)
	}
	got := decodedRow(t, rows[0])
	if got.Plus != 10 || got.VarianceBits != "825" || got.RefObjID != 42373 || !slices.Equal(got.MagicOptions, sealRingOptions) {
		t.Fatalf("the kept ring %+v", got)
	}
}

/*
================
TestItemRowLedgerSkipsWhatItCanRebuild

A +0 drop with blues is not kept, a potion stack is not, and an upgrade
(the old row gone, the new one there, the count unchanged) is no loss
even in a door that also spends an elixir.
================
*/
func TestItemRowLedgerSkipsWhatItCanRebuild(t *testing.T) {
	t.Parallel()

	s := openTest(t, t.TempDir(), newTestClock())
	c := newItemCharacter(t, s, "RowSkipper")
	blueDrop := domain.InventoryRow{Slot: 15, RefObjID: 9, Codename: "ITEM_CH_BLADE_05_A", StackCount: 1, MagicOptions: []uint64{25769803847}}
	s.UpdateCharacter(c, "pickup-item", func() bool {
		c.MissionInventory = append(c.MissionInventory, sealRingRow(14), blueDrop, potionRow(16, 5))
		return true
	})
	s.UpdateCharacter(c, "alchemy", func() bool {
		c.MissionInventory[1].Plus = 11
		c.MissionInventory[3].StackCount--
		return true
	})
	s.UpdateCharacter(c, "shop-transaction", func() bool {
		c.MissionInventory = removeCodename(removeCodename(c.MissionInventory, "ITEM_CH_BLADE_05_A"), "ITEM_ETC_HP_POTION_01")
		return true
	})
	if rows := lostRows(t, s, c); len(rows) != 0 {
		t.Fatalf("kept rows it can rebuild: %+v", rows)
	}
}

/*
================
TestItemRowLedgerOwnTransactionDoor

A deposit through an own-transaction door keeps the row too.
================
*/
func TestItemRowLedgerOwnTransactionDoor(t *testing.T) {
	t.Parallel()

	s := openTest(t, t.TempDir(), newTestClock())
	c := newItemCharacter(t, s, "RowStorer")
	deposit := func(next *domain.Character, storage *domain.AccountStorage) error {
		row := next.MissionInventory[0]
		next.MissionInventory = nil
		row.Slot = 0
		storage.Rows = append(storage.Rows, row)
		return nil
	}
	if _, err := s.TransactStorage(c, deposit); err != nil {
		t.Fatal(err)
	}
	rows := lostRows(t, s, c)
	if len(rows) != 1 || rows[0].Door != "storage-transfer" || decodedRow(t, rows[0]).Plus != 2 {
		t.Fatalf("deposit rows %+v", rows)
	}
}

/*
================
TestItemRowLedgerKeepsAWeek

A row older than the retention is dropped by the next write that keeps
one; a younger one stays.
================
*/
func TestItemRowLedgerKeepsAWeek(t *testing.T) {
	t.Parallel()

	clock := newTestClock()
	s := openTest(t, t.TempDir(), clock)
	c := newItemCharacter(t, s, "RowAger")
	s.UpdateCharacter(c, "ground-drop", func() bool {
		c.MissionInventory = nil
		return true
	})
	clock.Advance(time.Duration(lostRowRetentionMs)*time.Millisecond + time.Hour)
	s.UpdateCharacter(c, "exchange", func() bool {
		c.MissionInventory = append(c.MissionInventory, sealRingRow(14))
		return true
	})
	s.UpdateCharacter(c, "ground-drop", func() bool {
		c.MissionInventory = nil
		return true
	})
	rows := lostRows(t, s, c)
	if len(rows) != 1 || rows[0].Item != "ITEM_CH_RING_10_A_RARE" {
		t.Fatalf("after a week %+v", rows)
	}
}
