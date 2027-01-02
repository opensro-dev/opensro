/*
===========================================================================

activity_honor_window.go - the honor ledger's time windows

Port-only, not native (SRO_ACTIVITY_HONOR). The sums the daily caps read
(honor.Store): one source's credits for one character, and since the
wave 1 rework (port-only, custom, slice 2) every source's credits at
once, for the overall cap. Both read the ledger, so a restart forgets
no award.

A row is applied in memory (applyHonorLocked) and reaches the table only
when its commit is written, which the commit writer may still hold. A
cap that read the table alone would miss what was just credited or
spent, so two purchases in one breath could both pass it. The store
keeps every row applied since boot, the last two days of them, and a
window reads the table before the first kept row and memory from it
on: each row is counted once, written or not.

===========================================================================
*/
package store

import (
	"database/sql"
	"fmt"
	"slices"

	"opensro.online/server/internal/domain"
)

// honorRecentSpanMs is how far back the applied rows stay in memory:
// past any window a cap reads (one honor day) and any commit's delay.
const honorRecentSpanMs = 48 * 60 * 60 * 1000

/*
================
HonorSourceWindow

The points one source credited one character in [fromMs, toMs): the
sum over the ledger's balance deltas, so a source's daily cap reads
its own history (honor.Store, #5860).
================
*/
func (s *Store) HonorSourceWindow(division, source string, charID, fromMs, toMs int64) (int64, error) {
	split, recent := s.recentHonorRows(division, ofCharacter(charID), fromMs, toMs)
	total, err := s.ledgerSourceSum(division, source, charID, fromMs, split)
	if err != nil {
		return 0, err
	}
	for _, row := range recent {
		if row.Source == source {
			total += row.BalanceDelta
		}
	}
	return total, nil
}

/*
================
HonorRewardWritten

Whether the ledger's table holds one reward of a character, however old.
A row still waiting for its write is not seen: the engine remembers the
recent rewards itself (honor.Award's Once).
================
*/
func (s *Store) HonorRewardWritten(division, source, ref string, charID int64) (bool, error) {
	db := s.honorDB()
	if db == nil {
		return false, nil
	}
	var found bool
	err := db.QueryRow(`SELECT EXISTS (SELECT 1 FROM honor_ledger
WHERE division = ? AND char_id = ? AND source = ? AND ref = ?)`, division, charID, source, ref).Scan(&found)
	if err != nil {
		return false, fmt.Errorf("look up an honor reward: %w", err)
	}
	return found, nil
}

/*
================
HonorAccountSourceWindow

HonorSourceWindow over every character of an account: a purchase cap
the account shares reads it.
================
*/
func (s *Store) HonorAccountSourceWindow(division, source, accountID string, fromMs, toMs int64) (int64, error) {
	split, recent := s.recentHonorRows(division, ofAccount(accountID), fromMs, toMs)
	total, err := s.ledgerAccountSourceSum(division, source, accountID, fromMs, split)
	if err != nil {
		return 0, err
	}
	for _, row := range recent {
		if row.Source == source {
			total += row.BalanceDelta
		}
	}
	return total, nil
}

/*
================
ofCharacter
================
*/
func ofCharacter(charID int64) func(*domain.HonorLedgerRow) bool {
	return func(row *domain.HonorLedgerRow) bool { return row.CharID == charID }
}

/*
================
ofAccount
================
*/
func ofAccount(accountID string) func(*domain.HonorLedgerRow) bool {
	return func(row *domain.HonorLedgerRow) bool { return row.AccountID == accountID }
}

/*
================
HonorEarnedBySource

One character's credits over [fromMs, toMs), summed by source: the
overall daily cap reads every source at once (honor/earncaps.go). Only
credits count; a spend or a staff deduction never frees cap room.
================
*/
func (s *Store) HonorEarnedBySource(division string, charID, fromMs, toMs int64) (map[string]int64, error) {
	split, recent := s.recentHonorRows(division, ofCharacter(charID), fromMs, toMs)
	out, err := s.ledgerEarnedBySource(division, charID, fromMs, split)
	if err != nil {
		return nil, err
	}
	for _, row := range recent {
		if row.BalanceDelta > 0 {
			out[row.Source] += row.BalanceDelta
		}
	}
	return out, nil
}

//============================================================================

/*
================
noteRecentHonorLocked

Keeps an applied row for the windows and drops the rows older than the
span, moving the moment memory takes over with them. Called with the
honor lock held.
================
*/
func (s *Store) noteRecentHonorLocked(row domain.HonorLedgerRow) {
	h := &s.honor
	if !h.recentOn {
		h.recentOn, h.recentFromMs = true, row.AtMs
	}
	h.recent = append(h.recent, row)
	cut := row.AtMs - honorRecentSpanMs
	if cut <= h.recentFromMs {
		return
	}
	drop := 0
	for drop < len(h.recent) && h.recent[drop].AtMs < cut {
		drop++
	}
	if drop > 0 {
		h.recent = slices.Clone(h.recent[drop:])
	}
	h.recentFromMs = cut
}

/*
================
recentHonorRows

Splits [fromMs, toMs) where memory takes over: the table answers
before split, the returned rows (the owner's, in the division)
from it on. With no row applied since boot the table answers all.
================
*/
func (s *Store) recentHonorRows(division string, owns func(*domain.HonorLedgerRow) bool, fromMs, toMs int64) (int64, []domain.HonorLedgerRow) {
	s.honor.mu.Lock()
	defer s.honor.mu.Unlock()
	if !s.honor.recentOn {
		return toMs, nil
	}
	split := min(max(fromMs, s.honor.recentFromMs), toMs)
	var rows []domain.HonorLedgerRow
	for i := range s.honor.recent {
		row := s.honor.recent[i]
		if row.Division == division && owns(&s.honor.recent[i]) && row.AtMs >= split && row.AtMs < toMs {
			rows = append(rows, row)
		}
	}
	return split, rows
}

/*
================
ledgerSourceSum

One source's deltas for one character in the table over [fromMs, toMs).
================
*/
func (s *Store) ledgerSourceSum(division, source string, charID, fromMs, toMs int64) (int64, error) {
	db := s.honorDB()
	if db == nil || fromMs >= toMs {
		return 0, nil
	}
	var total sql.NullInt64
	err := db.QueryRow(`SELECT SUM(balance_delta) FROM honor_ledger
WHERE division = ? AND source = ? AND char_id = ? AND at_ms >= ? AND at_ms < ?`,
		division, source, charID, fromMs, toMs).Scan(&total)
	if err != nil {
		return 0, fmt.Errorf("sum honor ledger window: %w", err)
	}
	return total.Int64, nil
}

/*
================
ledgerAccountSourceSum

One source's deltas for one account in the table over [fromMs, toMs).
The day's rows of the division are read through honor_ledger_at.
================
*/
func (s *Store) ledgerAccountSourceSum(division, source, accountID string, fromMs, toMs int64) (int64, error) {
	db := s.honorDB()
	if db == nil || fromMs >= toMs {
		return 0, nil
	}
	var total sql.NullInt64
	err := db.QueryRow(`SELECT SUM(balance_delta) FROM honor_ledger
WHERE division = ? AND source = ? AND account_id = ? AND at_ms >= ? AND at_ms < ?`,
		division, source, accountID, fromMs, toMs).Scan(&total)
	if err != nil {
		return 0, fmt.Errorf("sum honor ledger account window: %w", err)
	}
	return total.Int64, nil
}

/*
================
ledgerEarnedBySource

One character's credits in the table over [fromMs, toMs), by source.
================
*/
func (s *Store) ledgerEarnedBySource(division string, charID, fromMs, toMs int64) (map[string]int64, error) {
	out := map[string]int64{}
	db := s.honorDB()
	if db == nil || fromMs >= toMs {
		return out, nil
	}
	rows, err := db.Query(`SELECT source, SUM(balance_delta) FROM honor_ledger
WHERE division = ? AND char_id = ? AND at_ms >= ? AND at_ms < ? AND balance_delta > 0
GROUP BY source`, division, charID, fromMs, toMs)
	if err != nil {
		return nil, fmt.Errorf("sum honor ledger by source: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var source string
		var total sql.NullInt64
		if err := rows.Scan(&source, &total); err != nil {
			return nil, fmt.Errorf("scan honor ledger by source: %w", err)
		}
		out[source] = total.Int64
	}
	return out, rows.Err()
}
