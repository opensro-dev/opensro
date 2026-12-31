/*
===========================================================================

itemrecords.go - the persistent item identity allocator (F10)

Port-only, custom. The door commits the counter with the item that
took the identity. Mission allocations additionally wait for disk. A failed
commit or crash before it loses both together.

===========================================================================
*/
package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"

	"opensro.online/server/internal/domain"
)

const (
	metaKeyItemRecords = "itemRecords"
	// itemRecordLast is never handed out: a counter that reaches it has
	// run out, and Next++ past it would wrap to zero and repeat identities.
	itemRecordLast uint64 = math.MaxUint64
)

/*
================
Store.AllocateItemRecordInDoor

The next persistent item identity. Only ever called from inside a store
door; it takes no lock of its own. False when the range is used up: the
item then keeps no identity rather than one already handed out.
================
*/
func (s *Store) AllocateItemRecordInDoor() (uint64, bool) {
	id, ok := s.allocateItemRecordLocked()
	if ok {
		s.changes.durable = true
	}
	return id, ok
}

// allocateItemRecordLocked shares the inventory commit. Card accounting
// must not drain the async writer on a world pickup.
func (s *Store) allocateItemRecordLocked() (uint64, bool) {
	if s.meta.ItemRecords.Next == 0 {
		s.meta.ItemRecords.Next = domain.ItemRecordBase
	}
	id := s.meta.ItemRecords.Next
	if id == itemRecordLast {
		return 0, false
	}
	s.meta.ItemRecords.Next++
	s.changes.itemRecords = true
	return id, true
}

/*
================
Store.ItemRecordNext

The identity the next allocation takes (zero before the first); for
tests and diagnostics.
================
*/
func (s *Store) ItemRecordNext() uint64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.meta.ItemRecords.Next
}

/*
================
loadItemRecords

Only a missing row is a fresh store.
================
*/
func loadItemRecords(db *sql.DB) (domain.ItemRecordCounter, error) {
	var raw string
	err := db.QueryRow("SELECT value FROM meta WHERE key = ?", metaKeyItemRecords).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.ItemRecordCounter{}, nil
	}
	if err != nil {
		return domain.ItemRecordCounter{}, err
	}
	var counter domain.ItemRecordCounter
	if err := decodeJSONStrict([]byte(raw), &counter); err != nil {
		return domain.ItemRecordCounter{}, fmt.Errorf("item records: %w", err)
	}
	// The writer puts no row down before the first allocation, so a
	// present row always holds an allocated position. Zero ({} or
	// "next":"0") is damage, not a fresh store: reading it as fresh would
	// hand out identities that items already carry.
	if counter.Next < domain.ItemRecordBase {
		return domain.ItemRecordCounter{}, fmt.Errorf("item records: next identity %d is below the allocator's range", counter.Next)
	}
	return counter, nil
}

/*
================
itemRecordsRecord

Empty until the first allocation: no row is put down before then.
================
*/
func itemRecordsRecord(counter domain.ItemRecordCounter) (string, error) {
	if counter.Next == 0 {
		return "", nil
	}
	raw, err := json.Marshal(counter)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

/*
================
writeItemRecords
================
*/
func writeItemRecords(tx *sql.Tx, counter domain.ItemRecordCounter) error {
	record, err := itemRecordsRecord(counter)
	if err != nil || record == "" {
		return err
	}
	return upsertMetaTx(tx, metaKeyItemRecords, record)
}
