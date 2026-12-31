/*
===========================================================================

gacha_recovery.go - one-time port-only repair of verified Magic POP seals

Run before admission. Old grants lack serial numbers. Require one copy in
the account, one redemption, and only alternating personal storage moves
by that character since. Never reconstruct a right from a codename alone.
The receipt and all changed bags and rooms commit together.

===========================================================================
*/
package store

import (
	"database/sql"
	"errors"
	"fmt"

	"opensro.online/server/internal/domain"
)

const gachaReceipt = "gachaSealRecoveryV1/"

// ErrGachaHistory means only the optional proof was unavailable. Never
// suppress errors writing characters, rooms or the migration receipt.
var ErrGachaHistory = errors.New("unable to read Magic POP ownership history")

type SealRecovery struct {
	Granted, Skipped, Stored int
	AlreadyApplied           bool
}

type sealRepair struct {
	division string
	tx       *characterRowTx
	eligible func(domain.InventoryRow) bool
	changed  map[*domain.Character]*domain.Character
	result   SealRecovery
	bulk     map[int64]map[string]bool
}

/*
================
RecoverGachaSeals

The shard boot owns the store. A later restart cannot recreate a spent
right, even if a duplicate disappears or a different copy is acquired.
================
*/
func (s *Store) RecoverGachaSeals(division string, eligible func(domain.InventoryRow) bool) (SealRecovery, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if eligible == nil || division == "" {
		return SealRecovery{}, fmt.Errorf("missing seal recovery source")
	}
	tx, err := s.beginCharacterTxLocked("gacha-recovery")
	if err != nil {
		return SealRecovery{}, err
	}
	defer func() { _ = tx.Rollback() }()
	receipt, err := tx.Exec("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING", gachaReceipt+division, "1")
	if err != nil {
		return SealRecovery{}, err
	}
	n, err := receipt.RowsAffected()
	if err != nil {
		return SealRecovery{}, err
	}
	if n == 0 {
		return SealRecovery{AlreadyApplied: true}, nil
	}
	p := sealRepair{division: division, tx: tx, eligible: eligible, changed: make(map[*domain.Character]*domain.Character)}
	if err := p.indexBulk(); err != nil {
		return SealRecovery{}, fmt.Errorf("%w: %w", ErrGachaHistory, err)
	}
	accounts := make(map[string][]*domain.Character)
	for _, c := range s.characters[division] {
		if c.AccountID != "" {
			accounts[c.AccountID] = append(accounts[c.AccountID], c)
		}
	}
	for id, chars := range accounts {
		if err := p.account(id, chars); err != nil {
			return SealRecovery{}, err
		}
	}
	for _, c := range p.changed {
		if err := tx.upsertCharacter(division, c); err != nil {
			return SealRecovery{}, err
		}
	}
	if err := s.commitMarketTxLocked(tx, "gacha-recovery"); err != nil {
		return SealRecovery{}, err
	}
	for c, copy := range p.changed {
		c.MissionInventory = copy.MissionInventory
		s.bumpCharacterRevisionLocked(c)
	}
	s.recordWriteSuccessLocked()
	return p.result, nil
}

/*
================
indexBulk

Hourly loot and consumption totals do not carry a serial or order. Even
a net zero could hide a replacement. Scan once for the whole migration.
================
*/
func (p *sealRepair) indexBulk() error {
	rows, err := p.tx.Query("SELECT char_id,item FROM item_ledger_char_hours WHERE item GLOB 'ITEM_EVENT_*_RARE'")
	if err != nil {
		return err
	}
	defer rows.Close()
	p.bulk = make(map[int64]map[string]bool)
	for rows.Next() {
		var id int64
		var code string
		if err := rows.Scan(&id, &code); err != nil {
			return err
		}
		if p.bulk[id] == nil {
			p.bulk[id] = make(map[string]bool)
		}
		p.bulk[id][code] = true
	}
	return rows.Err()
}

/*
================
account

Read only active account rooms. Count duplicates even if another copy is
already marked, equipped, or in a pet and cannot itself be upgraded.
================
*/
func (p *sealRepair) account(id string, chars []*domain.Character) error {
	room, err := readAccountStorageRecord(p.tx.Tx, id)
	if err != nil {
		return err
	}
	counts := map[string]int64{}
	for _, r := range room.Rows {
		counts[r.Codename] += r.StackCount
	}
	for _, c := range chars {
		for _, held := range domain.AppendItemRowCounts(nil, c) {
			counts[held.Item] += held.Count
		}
	}
	for _, c := range chars {
		if err := p.bag(c, chars, counts); err != nil {
			return err
		}
	}
	changed := false
	for i := range room.Rows {
		r := &room.Rows[i]
		ok, err := p.repair(r, nil, chars, counts[r.Codename])
		if err != nil {
			return err
		}
		changed = changed || ok
	}
	if changed {
		return writeAccountStorageTx(p.tx.Tx, id, room)
	}
	return nil
}

/*
================
bag
================
*/
func (p *sealRepair) bag(c *domain.Character, chars []*domain.Character, counts map[string]int64) error {
	for i, r := range c.MissionInventory {
		ok, err := p.repair(&r, c, chars, counts[r.Codename])
		if err != nil {
			return err
		}
		if !ok {
			continue
		}
		if p.changed[c] == nil {
			p.changed[c] = c.Snapshot()
		}
		p.changed[c].MissionInventory[i].CharacterBound = true
		p.changed[c].MissionInventory[i].RewardSale = true
	}
	return nil
}

/*
================
repair
================
*/
func (p *sealRepair) repair(r *domain.InventoryRow, bag *domain.Character, chars []*domain.Character, count int64) (bool, error) {
	if r.RewardSale || r.AccountSupply || !p.eligible(*r) {
		return false, nil
	}
	p.result.Skipped++
	if count != 1 || r.StackCount != 1 || r.ForgeBound || r.EarnedBought || r.RentExpiresUnix != 0 || r.Data != 0 || r.TradeOwner != "" || r.Summon != nil || r.LinkedStorage != nil {
		return false, nil
	}
	owner, err := p.original(chars, r.Codename, bag == nil)
	if err != nil || owner == nil || owner.DeletePending {
		return false, err
	}
	key := domain.WarehouseOwnerKey(p.division, owner.ID)
	if key == "" || (bag != nil && (owner != bag || r.WarehouseOwner != "")) {
		return false, nil
	}
	if bag == nil {
		if r.WarehouseOwner != "" && r.WarehouseOwner != key {
			return false, nil
		}
		r.WarehouseOwner = key
		p.result.Stored++
	}
	r.CharacterBound, r.RewardSale = true, true
	p.result.Granted++
	p.result.Skipped--
	return true, nil
}

/*
================
original

Any other character with matching history makes identification ambiguous.
================
*/
func (p *sealRepair) original(chars []*domain.Character, code string, stored bool) (*domain.Character, error) {
	var listed int
	err := p.tx.QueryRow("SELECT EXISTS(SELECT 1 FROM market_listings WHERE seller_account=? AND codename=?)", chars[0].AccountID, code).Scan(&listed)
	if err != nil || listed != 0 {
		return nil, err
	}
	var owner *domain.Character
	for _, c := range chars {
		if p.bulk[c.ID][code] {
			return nil, nil
		}
		found, ok, err := sealHistory(p.tx.Tx, p.division, c.ID, code, stored)
		if err != nil {
			return nil, fmt.Errorf("%w: %w", ErrGachaHistory, err)
		}
		if !ok {
			return nil, nil
		}
		if !found {
			continue
		}
		if owner != nil {
			return nil, nil
		}
		owner = c
	}
	return owner, nil
}

/*
================
sealHistory

Follow one item's entire signed history. An offer, sale, destruction,
replacement, multi-grant or missing leg cannot establish ownership.
================
*/
func sealHistory(tx *sql.Tx, division string, id int64, code string, stored bool) (bool, bool, error) {
	rows, err := tx.Query("SELECT door,count FROM item_ledger WHERE char_id=? AND division=? AND item=? ORDER BY seq", id, division, code)
	if err != nil {
		return false, false, err
	}
	defer rows.Close()
	found, inRoom := false, false
	for rows.Next() {
		var door string
		var delta int64
		if err := rows.Scan(&door, &delta); err != nil {
			return false, false, err
		}
		if !found {
			if door != "gacha-exchange" || delta != 1 {
				return false, false, nil
			}
			found = true
			continue
		}
		if door != "storage-transfer" || (inRoom && delta != 1) || (!inRoom && delta != -1) {
			return false, false, nil
		}
		inRoom = !inRoom
	}
	return found, !found || inRoom == stored, rows.Err()
}
