/*
===========================================================================

beta_premium.go - one warehouse gift at the beta Honor changeover

===========================================================================
*/
package store

import (
	"database/sql"
	"fmt"
	"strings"

	"opensro.online/server/internal/domain"
)

const (
	BetaPremiumPlus    = "ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS"
	metaKeyBetaPremium = "betaPremiumPlusHonorTransition202612"
)

type BetaPremiumResult struct {
	Granted, Full  int
	AlreadyApplied bool
}

/*
================
GrantBetaPremium

Run under the shard lease before opening sessions. The directory is the
release snapshot. Commit one receipt with all writes, including the decision
to skip full rooms. New accounts and rooms emptied later cannot claim again.
================
*/
func (s *Store) GrantBetaPremium(accounts []string, refID uint32, flags uint16) (BetaPremiumResult, error) {
	if refID == 0 || flags == 0 || len(accounts) == 0 {
		return BetaPremiumResult{}, fmt.Errorf("missing Premium Plus reference or account directory")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.syncDBLocked().Begin()
	if err != nil {
		return BetaPremiumResult{}, err
	}
	defer func() { _ = tx.Rollback() }()
	receipt, err := tx.Exec("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING", metaKeyBetaPremium, "1")
	if err != nil {
		return BetaPremiumResult{}, err
	}
	n, err := receipt.RowsAffected()
	if err != nil {
		return BetaPremiumResult{}, err
	}
	if n == 0 {
		return BetaPremiumResult{AlreadyApplied: true}, nil
	}

	gift := domain.InventoryRow{RefObjID: refID, Codename: BetaPremiumPlus, TypeFlags: flags, StackCount: 1, ForgeBound: true}
	var result BetaPremiumResult
	seen := make(map[string]bool, len(accounts))
	for _, raw := range accounts {
		id := strings.TrimSpace(raw)
		if id == "" {
			return BetaPremiumResult{}, fmt.Errorf("empty account in directory")
		}
		if seen[id] {
			continue
		}
		seen[id] = true
		placed, err := s.placeBetaPremium(tx, id, gift)
		if err != nil {
			return BetaPremiumResult{}, fmt.Errorf("warehouse %q: %w", id, err)
		}
		if placed {
			result.Granted++
		} else {
			result.Full++
		}
	}
	if err := tx.Commit(); err != nil {
		return BetaPremiumResult{}, err
	}
	return result, nil
}

/*
================
placeBetaPremium
================
*/
func (s *Store) placeBetaPremium(tx *sql.Tx, id string, gift domain.InventoryRow) (bool, error) {
	storage, err := s.readAccountStorage(tx, id)
	if err != nil {
		return false, err
	}
	var taken [domain.StorageMaxCapacity]bool
	for _, row := range storage.Rows {
		taken[row.Slot] = true
	}
	for slot := int64(0); slot < storage.Capacity; slot++ {
		if taken[slot] {
			continue
		}
		gift.Slot = slot
		storage.Rows = append(storage.Rows, gift)
		return true, writeAccountStorageTx(tx, id, storage)
	}
	return false, nil
}
