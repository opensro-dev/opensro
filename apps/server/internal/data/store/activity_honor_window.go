/*
===========================================================================

activity_honor_windows.go - the honor ledger's time windows

Port-only, not native (SRO_ACTIVITY_HONOR). The sums the daily caps read
(honor.Store): one source's credits for one character, and since the
wave 1 rework (port-only, custom, slice 2) every source's credits at
once, for the overall cap. Both read the ledger, so a restart forgets
no award.

===========================================================================
*/
package store

import (
	"database/sql"
	"fmt"
)

/*
================
HonorSourceWindow

The points one source credited one character in [fromMs, toMs): the
sum over the ledger's balance deltas, so a source's daily cap reads
its own history (honor.Store, #5860).
================
*/
func (s *Store) HonorSourceWindow(division, source string, charID, fromMs, toMs int64) (int64, error) {
	db := s.honorDB()
	if db == nil {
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
HonorEarnedBySource

One character's credits over [fromMs, toMs), summed by source: the
overall daily cap reads every source at once (honor/earncaps.go). Only
credits count; a spend or a staff deduction never frees cap room.
================
*/
func (s *Store) HonorEarnedBySource(division string, charID, fromMs, toMs int64) (map[string]int64, error) {
	db := s.honorDB()
	if db == nil {
		return map[string]int64{}, nil
	}
	rows, err := db.Query(`SELECT source, SUM(balance_delta) FROM honor_ledger
WHERE division = ? AND char_id = ? AND at_ms >= ? AND at_ms < ? AND balance_delta > 0
GROUP BY source`, division, charID, fromMs, toMs)
	if err != nil {
		return nil, fmt.Errorf("sum honor ledger by source: %w", err)
	}
	defer rows.Close()
	out := map[string]int64{}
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
