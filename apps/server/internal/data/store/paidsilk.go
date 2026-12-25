/*
===========================================================================

paidsilk.go - free Silk moves out of the way of paid Silk

Port-only, custom (SRO_PAID_SILK, off by default). At its first start every
wallet's Silk and Earned Silk become Bonus Silk (gift_silk). That happens
once: afterwards Silk is what players paid for, and moving it again would
take that away. So the move leaves a mark in the same transaction, and a
store with the mark refuses to run without the setting, where Silk given
away would mix with Silk paid for. A binary older than this file would mix
them too, so the same transaction shuts it out (layout_fence.go).

The wallet row is what tells that an account had its starter Silk. A credit
to an account that never played creates that row first, so it leaves a note
that the starter is still owed (silk_starter_due).

From the first start on, a purchase's record also names what was bought
(silk_history_good). Records from before it were all free Silk, so they read
as Bonus Silk.

===========================================================================
*/
package store

import (
	"database/sql"
	"errors"
	"fmt"
	"math"

	"opensro.online/server/internal/domain"
)

const (
	paidSilkSchema = `
CREATE TABLE IF NOT EXISTS paid_silk_start (
  id    INTEGER PRIMARY KEY CHECK (id = 1),
  at_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS silk_starter_due (
  account_id TEXT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS silk_history_good (
  seq      INTEGER PRIMARY KEY,
  name     TEXT    NOT NULL,
  quantity INTEGER NOT NULL
)`
	silkGoodNote = `INSERT INTO silk_history_good (seq, name, quantity) VALUES (?, ?, ?)`
	// silkMovementRows reads a wallet's movements of one kind, newest first.
	silkMovementRows = `SELECT h.at_ms, h.silk, h.gift_silk, COALESCE(e.earned_silk, 0), COALESCE(g.name, ''), COALESCE(g.quantity, 0),
  h.at_ms < COALESCE((SELECT at_ms FROM paid_silk_start), 0)
FROM silk_history h
LEFT JOIN silk_history_earned e ON e.seq = h.seq
LEFT JOIN silk_history_good g ON g.seq = h.seq
WHERE h.account_id = ? AND h.kind = ? AND h.at_ms >= ? ORDER BY h.at_ms DESC, h.seq DESC LIMIT ?`
	starterDueNote = `INSERT INTO silk_starter_due (account_id) SELECT ?1
WHERE NOT EXISTS (SELECT 1 FROM mall_accounts WHERE account_id = ?1) ON CONFLICT DO NOTHING`
	starterDueTake  = `DELETE FROM silk_starter_due WHERE account_id = ?`
	paidSilkMark    = `INSERT INTO paid_silk_start (id, at_ms) VALUES (1, ?)`
	paidSilkMarked  = `SELECT EXISTS (SELECT 1 FROM paid_silk_start)`
	paidSilkCredits = `SELECT EXISTS (SELECT 1 FROM wallet_credits WHERE paid = 1)`
	// paidSilkPending counts the wallets that hold free Silk outside Bonus
	// Silk, how much, and the largest Bonus Silk one of them comes to.
	paidSilkPending = `SELECT COUNT(*), COALESCE(SUM(free), 0), COALESCE(MAX(gift + free), 0) FROM (
  SELECT a.gift_silk AS gift, a.silk + COALESCE(e.earned_silk, 0) AS free FROM mall_accounts a
  LEFT JOIN mall_earned_silk e ON e.account_id = a.account_id
) WHERE free > 0`
	paidSilkFold = `UPDATE mall_accounts SET silk = 0, gift_silk = gift_silk + silk + COALESCE(
  (SELECT e.earned_silk FROM mall_earned_silk e WHERE e.account_id = mall_accounts.account_id), 0)`
	paidSilkClear = `UPDATE mall_earned_silk SET earned_silk = 0 WHERE earned_silk <> 0`
)

// errPaidSilkOff is a store past its first start opened without the setting.
var errPaidSilkOff = errors.New("paid silk: this shard already sells Silk; SRO_PAID_SILK must stay on")

/*
================
ensurePaidSilk
================
*/
func ensurePaidSilk(db *sql.DB) error {
	if _, err := db.Exec(paidSilkSchema); err != nil {
		return fmt.Errorf("paid silk: %w", err)
	}
	return nil
}

/*
================
UsePaidSilk

Sets the store to the setting. The first time on, moves every wallet's free
Silk into Bonus Silk, all or none, and returns how many wallets that changed
and how much it moved. Nothing is gained or spent, so the Silk history gets
no row. Call it before anybody can enter.
================
*/
func (s *Store) UsePaidSilk(on bool) (wallets int, moved int64, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return 0, 0, fmt.Errorf("paid silk: store unavailable")
	}
	var started bool
	if err := s.syncDBLocked().QueryRow(paidSilkMarked).Scan(&started); err != nil {
		return 0, 0, fmt.Errorf("paid silk: %w", err)
	}
	if started && !on {
		return 0, 0, errPaidSilkOff
	}
	if on && !started {
		wallets, moved, err = s.startPaidSilkLocked()
	}
	s.paidSilk = on && err == nil
	return wallets, moved, err
}

/*
================
startPaidSilkLocked
================
*/
func (s *Store) startPaidSilkLocked() (wallets int, moved int64, err error) {
	tx, err := s.beginTxLocked()
	if err != nil {
		return 0, 0, err
	}
	defer func() { _ = tx.Rollback() }()
	var credited bool
	if err := tx.QueryRow(paidSilkCredits).Scan(&credited); err != nil {
		return 0, 0, fmt.Errorf("paid silk: %w", err)
	}
	if credited {
		return 0, 0, fmt.Errorf("paid silk: Silk was already paid for and lies among the free Silk; sort it out by hand first")
	}
	var largest int64
	if err := tx.QueryRow(paidSilkPending).Scan(&wallets, &moved, &largest); err != nil {
		return 0, 0, fmt.Errorf("paid silk: %w", err)
	}
	if largest > math.MaxUint32 {
		return 0, 0, fmt.Errorf("paid silk: a wallet would hold %d Bonus Silk", largest)
	}
	for _, statement := range []string{paidSilkFold, paidSilkClear} {
		if _, err := tx.Exec(statement); err != nil {
			return 0, 0, fmt.Errorf("paid silk: %w", err)
		}
	}
	if _, err := tx.Exec(paidSilkMark, s.now().UnixMilli()); err != nil {
		return 0, 0, fmt.Errorf("paid silk: %w", err)
	}
	if err := raiseLayoutFenceTx(tx); err != nil {
		return 0, 0, fmt.Errorf("paid silk: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return 0, 0, err
	}
	if s.layoutStamp < layoutFence {
		s.layoutStamp += layoutFence
	}
	return wallets, moved, nil
}

/*
================
payDueStarterTx

Pays the starter Silk an outside credit came before; false when none is owed.
================
*/
func (s *Store) payDueStarterTx(tx *sql.Tx, accountID string, starter uint32, atMs int64) (bool, error) {
	result, err := tx.Exec(starterDueTake, accountID)
	if err != nil {
		return false, err
	}
	if owed, err := result.RowsAffected(); err != nil || owed != 1 {
		return false, err
	}
	if _, err := s.creditFreeSilkTx(tx, accountID, starter, atMs); err != nil {
		return false, err
	}
	return true, addGrantDayTx(tx, atMs, accountID, domain.GrantStarterSilk, grantItemSilk, int64(starter))
}

/*
================
noteSilkGoodTx

Records what a purchase bought beside its history row.
================
*/
func (s *Store) noteSilkGoodTx(tx *sql.Tx, seq int64, good domain.MallGood) error {
	if !s.paidSilk || good.Name == "" {
		return nil
	}
	if _, err := tx.Exec(silkGoodNote, seq, good.Name, good.Quantity); err != nil {
		return fmt.Errorf("silk history good: %w", err)
	}
	return nil
}

/*
================
creditFreeSilkTx

Silk nobody paid for: Bonus Silk while paid Silk stands apart, else Silk.
================
*/
func (s *Store) creditFreeSilkTx(tx *sql.Tx, accountID string, amount uint32, atMs int64) (domain.MallBalance, error) {
	if !s.paidSilk {
		return creditSilkTx(tx, accountID, amount, atMs)
	}
	if err := addGiftSilkTx(tx, accountID, amount, atMs); err != nil {
		return domain.MallBalance{}, err
	}
	return readMallBalanceTx(tx, accountID)
}
