/*
===========================================================================

storage.go - the account warehouse rows and their atomic transfers

One JSON record per account. A transfer commits the warehouse row and the
complete character record in one transaction, so an item or gold amount is
never in both places, or in neither, after a crash.

===========================================================================
*/
package store

import (
	"database/sql"
	"errors"
	"fmt"

	"opensro.online/server/internal/domain"
)

// accountStorageSchema is part of the layout-5 account tables.
const accountStorageSchema = `
CREATE TABLE IF NOT EXISTS account_storage (
  account_id TEXT PRIMARY KEY,
  record     TEXT NOT NULL
) WITHOUT ROWID;
`

/*
================
AccountStorage
================
*/
func (s *Store) AccountStorage(character *domain.Character) (domain.AccountStorage, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if character == nil || character.AccountID == "" || s.db == nil {
		return domain.AccountStorage{}, fmt.Errorf("storage: account unavailable")
	}
	if _, known := s.charDivision[character]; !known {
		return domain.AccountStorage{}, fmt.Errorf("storage: unknown character")
	}
	return s.readAccountStorage(s.syncDBLocked(), character.AccountID)
}

/*
================
TransactStorage
================
*/
func (s *Store) TransactStorage(character *domain.Character, mutate func(next *domain.Character, storage *domain.AccountStorage) error) (domain.AccountStorage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if character == nil || character.AccountID == "" || character.DeletePending || mutate == nil || s.db == nil {
		return domain.AccountStorage{}, fmt.Errorf("storage: transfer unavailable")
	}
	division, known := s.charDivision[character]
	if !known {
		return domain.AccountStorage{}, fmt.Errorf("storage: unknown character")
	}
	current, err := s.readAccountStorage(s.syncDBLocked(), character.AccountID)
	if err != nil {
		return current, err
	}
	next := character.Snapshot()
	storage := current
	storage.Rows = append([]domain.InventoryRow(nil), current.Rows...)
	for i := range storage.Rows {
		storage.Rows[i].Summon = domain.CloneCOS(current.Rows[i].Summon)
		storage.Rows[i].MagicOptions = append([]uint64(nil), current.Rows[i].MagicOptions...)
		storage.Rows[i].LinkedStorage = domain.CloneCOSContainer(current.Rows[i].LinkedStorage)
	}
	if err := mutate(next, &storage); err != nil {
		return current, err
	}
	if err := validateAccountStorage(storage); err != nil {
		return current, err
	}
	// Only the inventory and gold cross into the warehouse transaction; any
	// other field the callback touched is not committed.
	committed := *character
	committed.MissionInventory = next.MissionInventory
	committed.Gold = next.Gold
	door := "storage-transfer"
	if storage.ClaimedPrize {
		door = "prize-sibling-claim"
		storage.ClaimedPrize = false
	}
	// A warehouse withdrawal reduces the room balance. Only an in-place
	// legacy cargo refund can add gold while leaving the room gold untouched.
	if ledgerGold(&committed) > ledgerGold(character) && current.Gold == storage.Gold {
		door = "bag-trade-goods-repair"
	}
	if err := s.commitStorageLocked(division, &committed, storage, door); err != nil {
		s.recordWriteFailureLocked("storage-transfer", err)
		return current, err
	}
	character.MissionInventory = next.MissionInventory
	character.Gold = next.Gold
	if s.changes.empty() {
		s.recordWriteSuccessLocked()
	}
	return storage, nil
}

/*
================
commitStorageLocked
================
*/
func (s *Store) commitStorageLocked(division string, character *domain.Character, storage domain.AccountStorage, door string) error {
	if s.commitFail != nil {
		return s.commitFail
	}
	tx, err := s.beginCharacterTxLocked(door)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := writeAccountStorageTx(tx.Tx, character.AccountID, storage); err != nil {
		return err
	}
	if err := tx.upsertCharacter(division, character); err != nil {
		return err
	}
	return tx.Commit()
}

// accountStorageUpsert writes one account's warehouse record.
const accountStorageUpsert = `INSERT INTO account_storage (account_id, record) VALUES (?, ?)
ON CONFLICT(account_id) DO UPDATE SET record = excluded.record`

/*
================
writeAccountStorageTx
================
*/
func writeAccountStorageTx(tx *sql.Tx, account string, storage domain.AccountStorage) error {
	// The replaced row's unknown fields are written again (json.go).
	unknown, err := storedUnknownFields[accountStorageRecord](tx,
		"SELECT record FROM account_storage WHERE account_id = ?", account)
	if err != nil {
		return err
	}
	record, err := encodeRecordFields(packAccountStorage(storage), unknown)
	if err != nil {
		return err
	}
	_, err = tx.Exec(accountStorageUpsert, account, string(record))
	return err
}

/*
================
readAccountStorage

The account's warehouse as every reader sees it: the stored record with
its capacity raised to the shard's pages (Options.StoragePages; never
lowered, domain/storagepages.go). The raise is written back with the
next transaction, as the record is.
================
*/
func (s *Store) readAccountStorage(db rowQuerier, account string) (domain.AccountStorage, error) {
	storage, err := readAccountStorageRecord(db, account)
	if err != nil {
		return storage, err
	}
	storage.Capacity = s.storagePages.PersonalCapacity(storage.Capacity)
	return storage, nil
}

/*
================
readAccountStorageRecord

An account without a row has never stored anything: the default warehouse.
A row that fails to decode or validate is an error, never an empty room.
================
*/
func readAccountStorageRecord(db rowQuerier, account string) (domain.AccountStorage, error) {
	var record string
	err := db.QueryRow("SELECT record FROM account_storage WHERE account_id = ?", account).Scan(&record)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.NewAccountStorage(), nil
	}
	if err != nil {
		return domain.AccountStorage{}, err
	}
	return decodeAccountStorage(record)
}

/*
================
decodeAccountStorage
================
*/
func decodeAccountStorage(record string) (domain.AccountStorage, error) {
	var stored accountStorageRecord
	// Unknown top-level fields stay on disk: writeAccountStorageTx
	// reads them back before replacing the row (json.go).
	if _, err := decodeRecordFields([]byte(record), &stored); err != nil {
		return domain.AccountStorage{}, fmt.Errorf("storage: record: %w", err)
	}
	storage := unpackAccountStorage(stored)
	return storage, validateAccountStorage(storage)
}

/*
================
validateAccountStorage

Capacity fits the list's byte, gold is non-negative and every row owns one
slot inside the capacity.
================
*/
func validateAccountStorage(storage domain.AccountStorage) error {
	if storage.Capacity < 1 || storage.Capacity > domain.StorageMaxCapacity || storage.Gold < 0 {
		return fmt.Errorf("storage: invalid capacity %d or gold %d", storage.Capacity, storage.Gold)
	}
	seen := map[int64]bool{}
	for _, row := range storage.Rows {
		if row.Slot < 0 || row.Slot >= storage.Capacity || seen[row.Slot] || row.RefObjID == 0 || row.Codename == "" {
			return fmt.Errorf("storage: invalid row at slot %d", row.Slot)
		}
		seen[row.Slot] = true
	}
	return nil
}

/*
================
validateAccountStorages

Validate every stored warehouse at boot, including accounts without
characters.
================
*/
func validateAccountStorages(db *sql.DB) error {
	rows, err := db.Query("SELECT account_id, record FROM account_storage")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var account, record string
		if err := rows.Scan(&account, &record); err != nil {
			return err
		}
		if account == "" {
			return fmt.Errorf("storage: warehouse without account identity")
		}
		if _, err := decodeAccountStorage(record); err != nil {
			return fmt.Errorf("storage: account %s: %w", account, err)
		}
	}
	return rows.Err()
}

/*
================
hasStoredBelongingsLocked

The deletion reservation and final reap both run under the storage lock.
Fail closed on an unreadable room so an id never leaves orphaned goods.
================
*/
func (s *Store) hasStoredBelongingsLocked(c *domain.Character) bool {
	stored, err := s.storedBelongingsLocked(c)
	return stored || err != nil
}

/*
================
storedBelongingsLocked
================
*/
func (s *Store) storedBelongingsLocked(c *domain.Character) (bool, error) {
	if c.AccountID == "" || s.db == nil {
		return false, nil
	}
	room, err := s.readAccountStorage(s.syncDBLocked(), c.AccountID)
	if err != nil {
		return false, err
	}
	key := domain.WarehouseOwnerKey(s.charDivision[c], c.ID)
	for _, r := range room.Rows {
		if r.WarehouseOwner != "" && r.WarehouseOwner == key {
			return true, nil
		}
	}
	return false, nil
}
