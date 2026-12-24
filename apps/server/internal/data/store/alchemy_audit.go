/*
===========================================================================

alchemy_audit.go - every alchemy attempt, in the transaction that made it

Port-only, not native. The attempt is noted inside the character's door
(NoteAlchemyInDoor) and written by the commit that writes the changed
item, as the Magic POP cards are (gacha_audit.go): a refused door writes
none, and a failed commit keeps its rows for the next one. The table is
additive, created at open with no schema stamp.

Rows are kept alchemyRetentionMs. Each flush that adds some drops the
expired ones, one seek on the at_ms index.

===========================================================================
*/
package store

import (
	"fmt"
	"strconv"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
)

// alchemyRetentionMs keeps a week, as the lost item rows are kept: live
// made 84,000 attempts on its busiest day (2026-12-23), and the daily
// backups hold the older weeks.
const alchemyRetentionMs = 7 * 24 * 60 * 60 * 1000

const alchemyAuditSchema = `
CREATE TABLE IF NOT EXISTS alchemy_attempts (
  seq         INTEGER PRIMARY KEY,
  at_ms       INTEGER NOT NULL,
  division    TEXT    NOT NULL,
  char_id     INTEGER NOT NULL,
  kind        TEXT    NOT NULL,
  item        TEXT    NOT NULL,
  record_id   TEXT    NOT NULL,
  material    TEXT    NOT NULL,
  plus_from   INTEGER NOT NULL,
  plus_to     INTEGER NOT NULL,
  chance      INTEGER NOT NULL,
  event_bonus INTEGER NOT NULL,
  result      TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS alchemy_attempts_at ON alchemy_attempts (at_ms);
`

// alchemyAuditShape names every column startup expects of a present table.
const alchemyAuditShape = `SELECT seq, at_ms, division, char_id, kind, item, record_id, material,
plus_from, plus_to, chance, event_bonus, result FROM alchemy_attempts LIMIT 0`

/*
================
alchemyFact

One attempt whose commit has not succeeded yet.
================
*/
type alchemyFact struct {
	division string
	charID   int64
	atMs     int64
	attempt  domain.AlchemyAttempt
}

/*
================
Store.NoteAlchemyInDoor

Notes the attempt on the character's open door. Runs under the store
lock, inside the door.
================
*/
func (s *Store) NoteAlchemyInDoor(c *domain.Character, attempt domain.AlchemyAttempt) {
	for i := range s.door.open {
		if s.door.open[i].c == c {
			s.door.open[i].alchemy = append(s.door.open[i].alchemy, attempt)
			return
		}
	}
	if c == nil || c.RuntimeOnly || s.items.warnedAlchemyGap {
		return
	}
	// Once per store: a wiring error must show without a line per attempt.
	s.items.warnedAlchemyGap = true
	log.Warn("alchemy: an attempt was made outside an inventory transaction and is not recorded")
}

/*
================
Store.queueAlchemyFacts
================
*/
func (s *Store) queueAlchemyFacts(division string, before *doorBefore) {
	if len(before.alchemy) == 0 {
		return
	}
	now := s.now().UnixMilli()
	for _, attempt := range before.alchemy {
		s.items.alchemy = append(s.items.alchemy, alchemyFact{division, before.c.ID, now, attempt})
	}
}

/*
================
flushAlchemyTx
================
*/
func flushAlchemyTx(tx sqlExecer, rows []alchemyFact) error {
	if len(rows) == 0 {
		return nil
	}
	for _, row := range rows {
		a := row.attempt
		if _, err := tx.Exec(
			`INSERT INTO alchemy_attempts
 (at_ms, division, char_id, kind, item, record_id, material, plus_from, plus_to, chance, event_bonus, result)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			row.atMs, row.division, row.charID, a.Kind, a.Item, strconv.FormatUint(a.RecordID, 10), a.Material,
			int64(a.PlusFrom), int64(a.PlusTo), int64(a.Chance), int64(a.EventBonus), a.Result,
		); err != nil {
			return fmt.Errorf("alchemy attempt of character %d: %w", row.charID, err)
		}
	}
	newest := rows[len(rows)-1].atMs
	if _, err := tx.Exec(`DELETE FROM alchemy_attempts WHERE at_ms < ?`, newest-alchemyRetentionMs); err != nil {
		return fmt.Errorf("alchemy attempt retention: %w", err)
	}
	return nil
}
