/*
===========================================================================

mallfreegoods.go - the mall goods an account already took for nothing

Port-only, custom (SRO_FREE_GOODS_URL). An account with free goods takes
each once. The row that says so commits with the purchase, and its key refuses
a second one, whichever of the account's characters asks.

===========================================================================
*/
package store

import (
	"database/sql"
	"fmt"

	"opensro.online/server/internal/domain"
)

// mallFreeGoodsSchema is additive, created at open: no schema stamp moves and
// an older binary ignores it. good is the package's code.
const mallFreeGoodsSchema = `
CREATE TABLE IF NOT EXISTS mall_free_goods (
  account_id TEXT    NOT NULL,
  good       TEXT    NOT NULL,
  at_ms      INTEGER NOT NULL,
  PRIMARY KEY (account_id, good)
) WITHOUT ROWID`

const (
	mallFreeGoodsRead = `SELECT good FROM mall_free_goods WHERE account_id = ?`
	mallFreeGoodsTake = `INSERT INTO mall_free_goods (account_id, good, at_ms) VALUES (?, ?, ?)`
)

/*
================
ensureMallFreeGoods
================
*/
func ensureMallFreeGoods(db *sql.DB) error {
	if _, err := db.Exec(mallFreeGoodsSchema); err != nil {
		return fmt.Errorf("mall free goods: %w", err)
	}
	return nil
}

/*
================
MallFreeGoodsTaken

The codes of the packages the character's account took for nothing.
================
*/
func (s *Store) MallFreeGoodsTaken(character *domain.Character) (map[string]bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil || character == nil || character.AccountID == "" {
		return nil, fmt.Errorf("mall free goods: account unavailable")
	}
	rows, err := s.syncDBLocked().Query(mallFreeGoodsRead, character.AccountID)
	if err != nil {
		return nil, fmt.Errorf("mall free goods: %w", err)
	}
	defer rows.Close()
	taken := map[string]bool{}
	for rows.Next() {
		var good string
		if err := rows.Scan(&good); err != nil {
			return nil, fmt.Errorf("mall free goods: %w", err)
		}
		taken[good] = true
	}
	return taken, rows.Err()
}

/*
================
takeMallFreeGoodTx
================
*/
func takeMallFreeGoodTx(tx *sql.Tx, accountID, good string, atMs int64) error {
	if good == "" {
		return nil
	}
	if _, err := tx.Exec(mallFreeGoodsTake, accountID, good, atMs); err != nil {
		return fmt.Errorf("mall free goods: %w", err)
	}
	return nil
}
