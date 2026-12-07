/*
===========================================================================

silkhistory.go - one row per silk wallet movement (layout 12)

The record is port-side: the v1.150 client ships the Item Mall's silk
history window (its "Buying list") but the original never records a
movement, so the window can never list anything. The later client
(v1.696, #3916; research/investigations/ui-lifecycle/
v1696-renewed-item-mall-3916.md) runs both lists natively - the Buying
list over recorded uses and the Obtained list over recorded receives -
so this append-only table feeds both: every durable silk credit (a
charge) and every mall debit (a use) lands here in the same transaction
that moves the wallet, so a movement and its row are durable together
or not at all.

Rows are account-scoped because the wallet is: any character of the account
sees the same history. Silk gifted between players has no flow in the port
yet; when one lands it records here as its own kind.

===========================================================================
*/
package store

import (
	"database/sql"
	"fmt"

	"opensro.online/server/internal/domain"
)

// silkHistorySchema is layout 12's addition (authority_upgrade.go adds it
// to a layout 11 authority).
const silkHistorySchema = `
CREATE TABLE IF NOT EXISTS silk_history (
  seq       INTEGER PRIMARY KEY,
  account_id TEXT    NOT NULL,
  at_ms     INTEGER NOT NULL,
  kind      INTEGER NOT NULL,
  silk      INTEGER NOT NULL,
  gift_silk INTEGER NOT NULL,
  points    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS silk_history_account_at ON silk_history (account_id, at_ms);
`

// The recorded movement kinds. A use is a mall purchase debit; a charge is
// a credit into the wallet (operator grant, beta earnings, starter silk).
const (
	silkHistoryUse = iota
	silkHistoryCharge
)

// One day in milliseconds: the inquiry periods are whole days (1, 7, 30
// and 90 for the native combo's 1 day / 7 days / 1 month / 3 months).
const silkHistoryDayMs = 24 * 60 * 60 * 1000

/*
================
insertSilkHistoryTx

Append one movement row inside the transaction that moves the wallet.
Amounts are the movement's own fields, not the balances around it.
Returns the row's seq, the key insertSilkHistoryEarnedTx splits under.
================
*/
func insertSilkHistoryTx(tx *sql.Tx, account string, atMs int64, kind int, amount domain.MallBalance) (int64, error) {
	result, err := tx.Exec(`INSERT INTO silk_history (account_id, at_ms, kind, silk, gift_silk, points)
VALUES (?, ?, ?, ?, ?, ?)`, account, atMs, kind, amount.Silk, amount.GiftSilk, amount.Points)
	if err != nil {
		return 0, fmt.Errorf("silk history: %w", err)
	}
	seq, err := result.LastInsertId()
	if err != nil {
		return 0, fmt.Errorf("silk history: %w", err)
	}
	return seq, nil
}

/*
================
insertSilkHistoryEarnedTx

Record how much of one movement's silk was earned silk (#4133), beside
its silk_history row in the same transaction. Zero writes nothing: a
movement with no split row reads as all granted, which is also the
truth for every row recorded before layout 15.
================
*/
func insertSilkHistoryEarnedTx(tx *sql.Tx, seq int64, earned uint32) error {
	if earned == 0 {
		return nil
	}
	if _, err := tx.Exec(`INSERT INTO silk_history_earned (seq, earned_silk) VALUES (?, ?)`, seq, earned); err != nil {
		return fmt.Errorf("silk history split: %w", err)
	}
	return nil
}

/*
================
SilkHistory

The account's silk uses inside the last periodDays days, newest first.
The total charges every use in the period, including rows past the limit,
so the window's Total line is the period's whole spending.
================
*/
func (s *Store) SilkHistory(character *domain.Character, periodDays int, limit int) ([]domain.SilkHistoryRow, uint32, error) {
	return s.silkMovements(character, periodDays, limit, silkHistoryUse)
}

/*
================
SilkReceived

The Buying list's mirror (#3916): the account's silk credits inside the
last periodDays days, newest first, with the period's whole received
total. The later client's Obtained list reads these rows; a credit's
Charged field carries the silk it granted.
================
*/
func (s *Store) SilkReceived(character *domain.Character, periodDays int, limit int) ([]domain.SilkHistoryRow, uint32, error) {
	return s.silkMovements(character, periodDays, limit, silkHistoryCharge)
}

/*
================
silkMovements

One movement kind's recorded rows for the account inside the period.
================
*/
func (s *Store) silkMovements(character *domain.Character, periodDays int, limit int, kind int) ([]domain.SilkHistoryRow, uint32, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if character == nil || character.AccountID == "" || s.db == nil {
		return nil, 0, fmt.Errorf("silk history: account unavailable")
	}
	if _, known := s.charDivision[character]; !known {
		return nil, 0, fmt.Errorf("silk history: unknown character")
	}
	if periodDays < 1 || limit < 1 {
		return nil, 0, fmt.Errorf("silk history: invalid period or limit")
	}
	since := s.now().UnixMilli() - int64(periodDays)*silkHistoryDayMs
	var total uint64
	err := s.syncDBLocked().QueryRow(`SELECT COALESCE(SUM(silk + gift_silk), 0) FROM silk_history
WHERE account_id = ? AND kind = ? AND at_ms >= ?`, character.AccountID, kind, since).Scan(&total)
	if err != nil {
		return nil, 0, err
	}
	found, err := s.syncDBLocked().Query(`SELECT h.at_ms, h.silk, h.gift_silk, COALESCE(e.earned_silk, 0) FROM silk_history h
LEFT JOIN silk_history_earned e ON e.seq = h.seq
WHERE h.account_id = ? AND h.kind = ? AND h.at_ms >= ? ORDER BY h.at_ms DESC, h.seq DESC LIMIT ?`,
		character.AccountID, kind, since, limit)
	if err != nil {
		return nil, 0, err
	}
	defer found.Close()
	rows := []domain.SilkHistoryRow{}
	for found.Next() {
		var row domain.SilkHistoryRow
		var silk, gift uint32
		if err := found.Scan(&row.AtMs, &silk, &gift, &row.EarnedSilk); err != nil {
			return nil, 0, err
		}
		row.Charged = silk + gift
		rows = append(rows, row)
	}
	if err := found.Err(); err != nil {
		return nil, 0, err
	}
	return rows, uint32(total), nil
}

/*
================
validateSilkHistory

Startup reads the table's shape without scanning it: the history grows
with play and its rows are never decoded into the authority graph.
The layout-15 split table is validateSilkHistoryEarned's.
================
*/
func validateSilkHistory(db *sql.DB) error {
	// The handle has one connection: each probe's rows close before the
	// next probe asks, or the second waits on the first forever.
	rows, err := db.Query("SELECT seq, account_id, at_ms, kind, silk, gift_silk, points FROM silk_history LIMIT 0")
	if err != nil {
		return err
	}
	defer rows.Close()
	return rows.Err()
}

/*
================
validateSilkHistoryEarned

The silk-history split table's shape (layout 15, #4133), called from
layout 15 on, as validateEarnedSilk.
================
*/
func validateSilkHistoryEarned(db *sql.DB) error {
	split, err := db.Query("SELECT seq, earned_silk FROM silk_history_earned LIMIT 0")
	if err != nil {
		return err
	}
	defer split.Close()
	return split.Err()
}
