/*
===========================================================================

walletcredits.go - Silk credits from outside, each exactly once

Port-only, custom (SRO_WALLET_CREDITS_URL, off by default): with it unset
the table stays empty. A credit's row and its Silk commit in one
transaction, so a crash can neither lose a credit nor pay it twice. The
highest recorded ID is where the next read of the feed starts; it lives
here, beside the wallet it guards, so a restored backup of this file asks
again for exactly the credits the backup has not seen.

===========================================================================
*/
package store

import (
	"database/sql"
	"fmt"
	"math"

	"opensro.online/server/internal/domain"
)

// walletCreditSchema is additive, created at open: no schema stamp moves
// and an older binary ignores it. paid is 0 for a refused credit, and reason
// says why.
const walletCreditSchema = `
CREATE TABLE IF NOT EXISTS wallet_credits (
  credit_id  INTEGER PRIMARY KEY,
  account_id TEXT    NOT NULL,
  silk       INTEGER NOT NULL CHECK (silk >= 0),
  at_ms      INTEGER NOT NULL,
  paid       INTEGER NOT NULL CHECK (paid IN (0, 1)),
  reason     TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS wallet_credits_account ON wallet_credits (account_id, credit_id);
`

const (
	walletCreditLast   = `SELECT COALESCE(MAX(credit_id), 0) FROM wallet_credits`
	walletCreditInsert = `INSERT INTO wallet_credits (credit_id, account_id, silk, at_ms, paid, reason) VALUES (?, ?, ?, ?, ?, ?)`
	// walletCreditFull is the reason of a credit past the wallet's uint32.
	walletCreditFull = "the wallet cannot hold it"
)

/*
================
ensureWalletCredits
================
*/
func ensureWalletCredits(db *sql.DB) error {
	if _, err := db.Exec(walletCreditSchema); err != nil {
		return fmt.Errorf("wallet credits: %w", err)
	}
	return nil
}

/*
================
LastWalletCredit

The highest credit ID recorded, paid or refused; 0 before the first.
================
*/
func (s *Store) LastWalletCredit() (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return 0, fmt.Errorf("wallet credits: store unavailable")
	}
	var last int64
	if err := s.syncDBLocked().QueryRow(walletCreditLast).Scan(&last); err != nil {
		return 0, fmt.Errorf("wallet credits: %w", err)
	}
	return last, nil
}

/*
================
ApplyWalletCredit

Records the credit and adds its Silk to the account's granted Silk, in one
transaction. The balance is the account's after a paid credit.
================
*/
func (s *Store) ApplyWalletCredit(credit domain.WalletCredit) (domain.WalletCreditOutcome, domain.MallBalance, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	none := domain.MallBalance{}
	payable := credit.Fault != "" || credit.AccountID != "" && credit.Silk > 0
	if s.db == nil || credit.ID <= 0 || !payable {
		return domain.WalletCreditKnown, none, fmt.Errorf("wallet credits: credit %d is not payable", credit.ID)
	}
	tx, err := s.beginTxLocked()
	if err != nil {
		return domain.WalletCreditKnown, none, err
	}
	defer func() { _ = tx.Rollback() }()
	var last int64
	if err := tx.QueryRow(walletCreditLast).Scan(&last); err != nil {
		return domain.WalletCreditKnown, none, fmt.Errorf("wallet credits: %w", err)
	}
	if credit.ID <= last {
		return domain.WalletCreditKnown, none, nil
	}
	outcome, balance, err := settleWalletCreditTx(tx, credit, s.now().UnixMilli())
	if err != nil {
		return domain.WalletCreditKnown, none, err
	}
	if err := tx.Commit(); err != nil {
		return domain.WalletCreditKnown, none, err
	}
	return outcome, balance, nil
}

/*
================
settleWalletCreditTx

Pays the credit, or records why it is not paid.
================
*/
func settleWalletCreditTx(tx *sql.Tx, credit domain.WalletCredit, atMs int64) (domain.WalletCreditOutcome, domain.MallBalance, error) {
	balance, err := readMallBalanceTx(tx, credit.AccountID)
	if err != nil {
		return domain.WalletCreditKnown, balance, err
	}
	reason := credit.Fault
	if reason == "" && uint64(balance.Silk)+uint64(credit.Silk) > math.MaxUint32 {
		reason = walletCreditFull
	}
	paid := reason == ""
	if _, err := tx.Exec(walletCreditInsert, credit.ID, credit.AccountID, credit.Silk, atMs, paid, reason); err != nil {
		return domain.WalletCreditKnown, balance, fmt.Errorf("wallet credits: %w", err)
	}
	if !paid {
		return domain.WalletCreditRefused, balance, nil
	}
	if _, err := tx.Exec(starterDueNote, credit.AccountID); err != nil {
		return domain.WalletCreditKnown, balance, err
	}
	balance, err = creditSilkTx(tx, credit.AccountID, credit.Silk, atMs)
	return domain.WalletCreditPaid, balance, err
}
