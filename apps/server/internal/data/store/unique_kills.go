/*
===========================================================================

unique_kills.go - the record of every unique monster kill (layout 9)

Port-only, not native: the original announces a unique's killer (0x300C
kind 6) but keeps no history. The community site's unique tracker, kill
feed, leaderboard and world-firsts read this append-only table through the
public read API. A row names the killer by character id as well as by
name, so the read side can apply the character's current privacy choice to
every past kill.

===========================================================================
*/
package store

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"sync"

	"opensro.online/server/internal/domain"
)

// uniqueKillsSchema is layout 9's addition (authority_upgrade.go adds it to
// a layout 5..8 authority).
const monthlyIndexSchema = `CREATE TABLE IF NOT EXISTS monthly_unique_kills (
 division TEXT NOT NULL, seq INTEGER NOT NULL, at_ms INTEGER NOT NULL,
 PRIMARY KEY (division, seq)
);
CREATE INDEX IF NOT EXISTS monthly_unique_time ON monthly_unique_kills(division, at_ms);`

const uniqueKillsSchema = `
CREATE TABLE IF NOT EXISTS unique_kills (
  division TEXT    NOT NULL,
  seq      INTEGER NOT NULL,
  record   TEXT    NOT NULL,
  PRIMARY KEY (division, seq)
);
`

const (
	selectNewestKill = `SELECT COALESCE(MAX(seq), 0) FROM unique_kills WHERE division = ?`
	selectKillsAfter = `SELECT seq, record FROM unique_kills
WHERE division = ? AND seq > ? ORDER BY seq LIMIT ?`
)

// UniqueKillPage is the most kills one UniqueKillsAfter read returns; a
// reader catching up pages until a read returns fewer.
const UniqueKillPage = 10000

/*
================
killMarks

Each division's newest kill sequence, once a read or a kill has shown it.
The Unique Status feed asks for new kills every second from inside the game
tick, and almost every answer is "none". A query has to wait until every
queued commit is on the disk (syncDBLocked) before it may look, so each poll
held the tick for the commit writer: 288 ms on the live server on
2027-01-01, while the nightly backup kept the disk busy. The store writes
every kill itself, so it gives that answer from here, with no query, no wait
and no store lock.
================
*/
type killMarks struct {
	newest sync.Map // division string -> sequence int64
}

/*
================
killMarks.none

Whether the division is known to have no kill after afterSeq.
================
*/
func (m *killMarks) none(division string, afterSeq int64) bool {
	newest, known := m.newest.Load(division)
	return known && newest.(int64) <= afterSeq
}

/*
================
decodeUniqueKill

A row's JSON must carry its own sequence, a unique and a time.
================
*/
func decodeUniqueKill(seq int64, raw string) (domain.UniqueKill, error) {
	var kill domain.UniqueKill
	// A kill row is written once and never replaced, so its unknown
	// top-level fields simply stay on disk (json.go).
	if _, err := decodeRecordFields([]byte(raw), &kill); err != nil {
		return kill, fmt.Errorf("unique kill %d: %w", seq, err)
	}
	if kill.Seq != seq || kill.RefObjID == 0 || kill.AtMs <= 0 {
		return kill, fmt.Errorf("unique kill %d: inconsistent record", seq)
	}
	return kill, nil
}

/*
================
validateUniqueKills

Startup validates without creating the table or repairing a row.
================
*/
func validateUniqueKills(db *sql.DB) error {
	rows, err := db.Query("SELECT seq, record FROM unique_kills")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var seq int64
		var raw string
		if err := rows.Scan(&seq, &raw); err != nil {
			return err
		}
		if _, err := decodeUniqueKill(seq, raw); err != nil {
			return err
		}
	}
	return rows.Err()
}

/*
================
RecordUniqueKill

Appends one kill with the next sequence of its division and returns it
numbered. The kill commits on its own: it never waits for, or joins, a
character commit.
================
*/
func (s *Store) RecordUniqueKill(division string, kill domain.UniqueKill) (domain.UniqueKill, error) {
	return s.RecordRankedUniqueKill(division, kill, false)
}

// --- Install an additive index. Old history has no reliable spawn provenance. ---
func (s *Store) EnableMonthlyUniques() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return fmt.Errorf("monthly uniques: store unavailable")
	}
	_, err := s.db.Exec(monthlyIndexSchema)
	return err
}

// --- Commit eligibility and the numbered kill together, never as separate events. ---
func (s *Store) RecordRankedUniqueKill(division string, kill domain.UniqueKill, eligible bool) (domain.UniqueKill, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return kill, fmt.Errorf("unique kill: store unavailable")
	}
	tx, err := s.beginTxLocked()
	if err != nil {
		return kill, err
	}
	defer func() { _ = tx.Rollback() }()
	var last sql.NullInt64
	if err := tx.QueryRow("SELECT MAX(seq) FROM unique_kills WHERE division = ?", division).Scan(&last); err != nil {
		return kill, err
	}
	kill.Seq = last.Int64 + 1
	raw, err := json.Marshal(kill)
	if err != nil {
		return kill, err
	}
	if _, err := decodeUniqueKill(kill.Seq, string(raw)); err != nil {
		return kill, err
	}
	if _, err := tx.Exec("INSERT INTO unique_kills (division, seq, record) VALUES (?, ?, ?)", division, kill.Seq, string(raw)); err != nil {
		return kill, err
	}
	if eligible {
		if _, err := tx.Exec("INSERT INTO monthly_unique_kills (division,seq,at_ms) VALUES (?,?,?)", division, kill.Seq, kill.AtMs); err != nil {
			return kill, err
		}
	}
	if err := tx.Commit(); err != nil {
		return kill, err
	}
	s.newestKills.newest.Store(division, kill.Seq)
	return kill, nil
}

/*
================
UniqueKillsAfter

The division's kills with a sequence above afterSeq, oldest first, at most
UniqueKillPage of them. Readers keep the last sequence they saw and ask
only for what is new, so all-time answers never lose their oldest rows and
no read grows with the table. "Nothing new" costs no query (killMarks); a
page takes the read lock, so a reader never holds off a game commit, and
the lock keeps a kill from landing between the page and its mark.
================
*/
func (s *Store) UniqueKillsAfter(division string, afterSeq int64) ([]domain.UniqueKill, error) {
	if s.newestKills.none(division, afterSeq) {
		return nil, nil
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.db == nil {
		return nil, fmt.Errorf("unique kill: store unavailable")
	}
	db := s.syncDBLocked()
	var newest int64
	if err := db.QueryRow(selectNewestKill, division).Scan(&newest); err != nil {
		return nil, err
	}
	rows, err := db.Query(selectKillsAfter, division, afterSeq, UniqueKillPage)
	if err != nil {
		return nil, err
	}
	kills, err := decodeKillRows(rows)
	if err == nil {
		s.newestKills.newest.Store(division, newest)
	}
	return kills, err
}

// --- Read only verified kills in a half-open calendar interval. ---
func (s *Store) MonthlyKills(division string, start, end int64) ([]domain.UniqueKill, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.db == nil {
		return nil, fmt.Errorf("monthly kills: store unavailable")
	}
	rows, err := s.syncDBLocked().Query(`SELECT k.seq,k.record FROM monthly_unique_kills m
 JOIN unique_kills k ON k.division=m.division AND k.seq=m.seq
 WHERE m.division=? AND m.at_ms>=? AND m.at_ms<? ORDER BY m.at_ms`, division, start, end)
	if err != nil {
		return nil, err
	}
	return decodeKillRows(rows)
}

// --- Validate both views with the same record decoder. ---
func decodeKillRows(rows *sql.Rows) ([]domain.UniqueKill, error) {
	defer rows.Close()
	var out []domain.UniqueKill
	for rows.Next() {
		var seq int64
		var raw string
		if err := rows.Scan(&seq, &raw); err != nil {
			return nil, err
		}
		kill, err := decodeUniqueKill(seq, raw)
		if err != nil {
			return nil, err
		}
		out = append(out, kill)
	}
	return out, rows.Err()
}
