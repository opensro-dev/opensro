/*
===========================================================================

itemrecords.go - the persistent item identity allocator (F10)

Port-only, custom (SRO_SERVER_MISSIONS). AllocateItemRecordInDoor runs
inside a gameplay door (the reinforcement's character door): the counter
moves in memory, the plane is marked, and the door's own commit carries
the counter with the item that took the identity, durably
(MarkDurableInDoor). A commit that fails or a crash before it loses both
together, so no persisted item ever shares an identity with another.

===========================================================================
*/
package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"opensro.online/server/internal/domain"
)

const metaKeyItemRecords = "itemRecords"

/*
================
Store.AllocateItemRecordInDoor

The next persistent item identity. Only ever called from inside a store
door; it takes no lock of its own.
================
*/
func (s *Store) AllocateItemRecordInDoor() uint64 {
	if s.meta.ItemRecords.Next < domain.ItemRecordBase {
		s.meta.ItemRecords.Next = domain.ItemRecordBase
	}
	id := s.meta.ItemRecords.Next
	s.meta.ItemRecords.Next++
	s.changes.itemRecords = true
	s.changes.durable = true
	return id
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
	if counter.Next != 0 && counter.Next < domain.ItemRecordBase {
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
