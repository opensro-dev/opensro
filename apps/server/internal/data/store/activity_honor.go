/*
===========================================================================

activity_honor.go - Activity Honor tables (layout 18)

Port-only, not native (SRO_ACTIVITY_HONOR, game/honor). Everything the activity
honor keeps lives here, beside the character records rather than in
them (a Character sits at the edge of its allocation size class: one
more field moves every per-tick copy into a larger class):

  - honor_balances: each character's permanent balance and weekly
    score (domain.CharacterHonor), held in memory once the engine loads
    a division (LoadHonorBalances) and written by the commit that
    follows the change, as a dirty record is.
  - honor_ledger: one row per credit or debit, noted with the balance
    change it records and written in the same transaction (the
    trade_history rule): a balance and its row are durable together or
    not at all, and a failed commit keeps both pending.
  - honor_evaluations: the placements and tiers each scheduled
    evaluation granted, the honor buffs' only source.
  - honor_evaluation_runs: one audit row per stored evaluation: when,
    by the schedule or by which GM (/HONOR eval), and whether it
    replaced an earlier evaluation of the same period.
  - honor_week_archive: every finalized week's final ranking.
  - honor_state: per division, the last evaluation and the last
    finalized week, written in the same transaction as their rows, so a
    scheduled step is done exactly once across restarts.

A balance changes through UpdateHonor (its own door and commit) or
UpdateHonorInDoor (inside a door the caller already holds: the Honor
Shop's purchase). Lock order: the store lock, then honor.mu; a reader
holding no door takes honor.mu alone.

The tables exist in both modes (the layout step is additive); with
SRO_ACTIVITY_HONOR off nothing reads or writes them, and the Academy's native
honor points on the camp member rows are never touched from here.

===========================================================================
*/
package store

import (
	"database/sql"
	"fmt"
	"strings"
	"sync"

	"opensro.online/server/internal/domain"
)

const activityHonorSchema = `
CREATE TABLE IF NOT EXISTS honor_balances (
  division     TEXT    NOT NULL,
  char_id      INTEGER NOT NULL,
  account_id   TEXT    NOT NULL,
  balance      INTEGER NOT NULL,
  weekly       INTEGER NOT NULL,
  week_ms      INTEGER NOT NULL,
  weekly_at_ms INTEGER NOT NULL,
  PRIMARY KEY (division, char_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS honor_ledger (
  seq           INTEGER PRIMARY KEY,
  at_ms         INTEGER NOT NULL,
  division      TEXT    NOT NULL,
  account_id    TEXT    NOT NULL,
  char_id       INTEGER NOT NULL,
  source        TEXT    NOT NULL,
  ref           TEXT    NOT NULL,
  weekly_delta  INTEGER NOT NULL,
  balance_delta INTEGER NOT NULL,
  weekly_after  INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  week_ms       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS honor_ledger_char_at ON honor_ledger (division, char_id, at_ms);
CREATE INDEX IF NOT EXISTS honor_ledger_at ON honor_ledger (division, at_ms);
CREATE TABLE IF NOT EXISTS honor_evaluations (
  division TEXT    NOT NULL,
  epoch_ms INTEGER NOT NULL,
  char_id  INTEGER NOT NULL,
  ranking  INTEGER NOT NULL,
  points   INTEGER NOT NULL,
  tier     INTEGER NOT NULL,
  PRIMARY KEY (division, epoch_ms, char_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS honor_evaluation_runs (
  seq        INTEGER PRIMARY KEY,
  division   TEXT    NOT NULL,
  epoch_ms   INTEGER NOT NULL,
  at_ms      INTEGER NOT NULL,
  actor      TEXT    NOT NULL,
  placements INTEGER NOT NULL,
  rerun      INTEGER NOT NULL,
  replaced   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS honor_evaluation_runs_epoch ON honor_evaluation_runs (division, epoch_ms);
CREATE TABLE IF NOT EXISTS honor_week_archive (
  division TEXT    NOT NULL,
  week_ms  INTEGER NOT NULL,
  char_id  INTEGER NOT NULL,
  ranking  INTEGER NOT NULL,
  points   INTEGER NOT NULL,
  tier     INTEGER NOT NULL,
  PRIMARY KEY (division, week_ms, char_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS honor_state (
  division TEXT    NOT NULL,
  key      TEXT    NOT NULL,
  value    INTEGER NOT NULL,
  PRIMARY KEY (division, key)
) WITHOUT ROWID;
`

// honor_state keys.
const (
	honorStateLastEvaluation = "last_evaluation_ms"
	honorStateLastWeek       = "last_week_ms"
)

/*
================
honorBalanceKey
================
*/
type honorBalanceKey struct {
	division string
	charID   int64
}

/*
================
honorBalanceRow

One character's balances and its account, as the ledger records it.
================
*/
type honorBalanceRow struct {
	accountID string
	honor     domain.CharacterHonor
}

/*
================
honorLedgerState

The Activity Honor in memory. pending holds the ledger rows, dirty the
balances, of changes whose commit has not succeeded yet; loaded marks
the divisions whose balances were read in. mu guards them all and is
taken after the store lock, never before it.
================
*/
type honorLedgerState struct {
	mu       sync.Mutex
	pending  []domain.HonorLedgerRow
	balances map[honorBalanceKey]honorBalanceRow
	dirty    map[honorBalanceKey]bool
	loaded   map[string]bool
}

/*
================
HonorChange

What an honor update decides from the character's current balances and
account: the next balances and the ledger row that records the change
(its division, character and account are filled in), or ok false to
change nothing.
================
*/
type HonorChange = func(current domain.CharacterHonor, accountID string) (next domain.CharacterHonor, row domain.HonorLedgerRow, ok bool)

/*
================
LoadHonorBalances

Reads a division's balances into memory, once; the engine calls it at
boot, before any award or purchase. A balance a pending change already
replaced keeps the change.
================
*/
func (s *Store) LoadHonorBalances(division string) error {
	db := s.honorDB()
	read := map[int64]honorBalanceRow{}
	if db != nil {
		rows, err := db.Query(`SELECT char_id, account_id, balance, weekly, week_ms, weekly_at_ms FROM honor_balances WHERE division = ?`, division)
		if err != nil {
			return fmt.Errorf("query honor balances: %w", err)
		}
		defer rows.Close()
		for rows.Next() {
			var charID int64
			var row honorBalanceRow
			if err := rows.Scan(&charID, &row.accountID, &row.honor.Balance, &row.honor.Weekly, &row.honor.WeekMs, &row.honor.WeeklyAtMs); err != nil {
				return fmt.Errorf("scan honor balance: %w", err)
			}
			read[charID] = row
		}
		if err := rows.Err(); err != nil {
			return err
		}
	}
	s.honor.mu.Lock()
	defer s.honor.mu.Unlock()
	s.ensureHonorMapsLocked()
	if s.honor.loaded[division] {
		return nil
	}
	for charID, row := range read {
		key := honorBalanceKey{division: division, charID: charID}
		if !s.honor.dirty[key] {
			s.honor.balances[key] = row
		}
	}
	s.honor.loaded[division] = true
	return nil
}

/*
================
ensureHonorMapsLocked
================
*/
func (s *Store) ensureHonorMapsLocked() {
	if s.honor.balances == nil {
		s.honor.balances = map[honorBalanceKey]honorBalanceRow{}
	}
	if s.honor.dirty == nil {
		s.honor.dirty = map[honorBalanceKey]bool{}
	}
	if s.honor.loaded == nil {
		s.honor.loaded = map[string]bool{}
	}
}

/*
================
HonorBalanceOf

A character's activity balances (zero before its first award).
================
*/
func (s *Store) HonorBalanceOf(division string, charID int64) domain.CharacterHonor {
	s.honor.mu.Lock()
	defer s.honor.mu.Unlock()
	return s.honor.balances[honorBalanceKey{division: division, charID: charID}].honor
}

/*
================
UpdateHonor

One honor change as its own door: under the store lock, a live
character's balances move and the change's ledger row is noted, and the
commit carries both. False when the character is gone or delete-pending,
or the change declines.
================
*/
func (s *Store) UpdateHonor(division string, charID int64, label string, change HonorChange) (domain.CharacterHonor, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	next, ok := s.applyHonorLocked(division, charID, change)
	if !ok {
		return domain.CharacterHonor{}, false
	}
	s.commitLocked(fmt.Sprintf("%s %s char=%d", label, division, charID))
	return next, true
}

/*
================
UpdateHonorInDoor

UpdateHonor for a caller already inside a store door (the Honor Shop's
purchase, deps.SettleTrade): the change rides that door's commit with
everything else it moved. Only ever called from inside a door; it takes
no store lock of its own.
================
*/
func (s *Store) UpdateHonorInDoor(division string, charID int64, change HonorChange) (domain.CharacterHonor, bool) {
	return s.applyHonorLocked(division, charID, change)
}

/*
================
applyHonorLocked
================
*/
func (s *Store) applyHonorLocked(division string, charID int64, change HonorChange) (domain.CharacterHonor, bool) {
	c := s.characterByIDLocked(division, charID)
	if c == nil || c.DeletePending || change == nil {
		return domain.CharacterHonor{}, false
	}
	key := honorBalanceKey{division: division, charID: charID}
	s.honor.mu.Lock()
	defer s.honor.mu.Unlock()
	next, row, ok := change(s.honor.balances[key].honor, c.AccountID)
	if !ok || strings.TrimSpace(row.Source) == "" {
		return domain.CharacterHonor{}, false
	}
	row.Division, row.CharID, row.AccountID = division, charID, c.AccountID
	s.ensureHonorMapsLocked()
	s.honor.balances[key] = honorBalanceRow{accountID: c.AccountID, honor: next}
	s.honor.dirty[key] = true
	s.honor.pending = append(s.honor.pending, row)
	return next, true
}

/*
================
snapshotPendingHonor
================
*/
func (s *Store) snapshotPendingHonor() []domain.HonorLedgerRow {
	s.honor.mu.Lock()
	defer s.honor.mu.Unlock()
	return append([]domain.HonorLedgerRow(nil), s.honor.pending...)
}

/*
================
forgetPendingHonor

Drops the first n pending rows, which a successful commit wrote.
================
*/
func (s *Store) forgetPendingHonor(n int) {
	s.honor.mu.Lock()
	defer s.honor.mu.Unlock()
	if n >= len(s.honor.pending) {
		s.honor.pending = nil
		return
	}
	s.honor.pending = append([]domain.HonorLedgerRow(nil), s.honor.pending[n:]...)
}

/*
================
snapshotDirtyHonor

The dirty balances, for the commit about to write them.
================
*/
func (s *Store) snapshotDirtyHonor() map[honorBalanceKey]honorBalanceRow {
	s.honor.mu.Lock()
	defer s.honor.mu.Unlock()
	if len(s.honor.dirty) == 0 {
		return nil
	}
	out := make(map[honorBalanceKey]honorBalanceRow, len(s.honor.dirty))
	for key := range s.honor.dirty {
		out[key] = s.honor.balances[key]
	}
	return out
}

/*
================
forgetDirtyHonor

Clears the balances a successful commit wrote. A commit runs under the
store lock, as every balance change does, so none moved since the
snapshot.
================
*/
func (s *Store) forgetDirtyHonor(written map[honorBalanceKey]honorBalanceRow) {
	if len(written) == 0 {
		return
	}
	s.honor.mu.Lock()
	defer s.honor.mu.Unlock()
	for key := range written {
		delete(s.honor.dirty, key)
	}
}

/*
================
flushHonorLedgerTx

Writes the pending rows inside tx, the commit's transaction. Any failure
fails the commit, and the rows stay pending for the next one.
================
*/
func flushHonorLedgerTx(tx sqlExecer, rows []domain.HonorLedgerRow) error {
	for _, row := range rows {
		if _, err := tx.Exec(`INSERT INTO honor_ledger (at_ms, division, account_id, char_id, source, ref, weekly_delta, balance_delta, weekly_after, balance_after, week_ms)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			row.AtMs, row.Division, row.AccountID, row.CharID, row.Source, row.Ref,
			row.WeeklyDelta, row.BalanceDelta, row.WeeklyAfter, row.BalanceAfter, row.WeekMs); err != nil {
			return fmt.Errorf("honor ledger: %w", err)
		}
	}
	return nil
}

/*
================
flushHonorBalancesTx

Writes the dirty balances inside tx, the commit's transaction.
================
*/
func flushHonorBalancesTx(tx sqlExecer, balances map[honorBalanceKey]honorBalanceRow) error {
	for key, row := range balances {
		if _, err := tx.Exec(`INSERT INTO honor_balances (division, char_id, account_id, balance, weekly, week_ms, weekly_at_ms)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (division, char_id) DO UPDATE SET account_id = excluded.account_id, balance = excluded.balance,
  weekly = excluded.weekly, week_ms = excluded.week_ms, weekly_at_ms = excluded.weekly_at_ms`,
			key.division, key.charID, row.accountID, row.honor.Balance, row.honor.Weekly, row.honor.WeekMs, row.honor.WeeklyAtMs); err != nil {
			return fmt.Errorf("honor balance: %w", err)
		}
	}
	return nil
}

/*
================
HonorStandings

Every live character of the division whose weekly score belongs to an
honor week in [fromWeekMs, toWeekMs] and is above zero, with what the
ranking row shows of it.
================
*/
func (s *Store) HonorStandings(division string, fromWeekMs, toWeekMs int64) []domain.HonorStanding {
	s.mu.RLock()
	defer s.mu.RUnlock()
	s.honor.mu.Lock()
	defer s.honor.mu.Unlock()
	var standings []domain.HonorStanding
	for key, row := range s.honor.balances {
		honor := row.honor
		if key.division != division || honor.Weekly <= 0 || honor.WeekMs < fromWeekMs || honor.WeekMs > toWeekMs {
			continue
		}
		c := s.characterByIDLocked(division, key.charID)
		if c == nil || c.DeletePending {
			continue
		}
		standings = append(standings, domain.HonorStanding{
			CharID:    c.ID,
			AccountID: c.AccountID,
			Name:      c.Name,
			Level:     uint8(resolvedCharacterLevel(c)),
			MaxLevel:  uint8(resolvedCharacterHighestLevel(c)),
			Points:    honor.Weekly,
			AtMs:      honor.WeeklyAtMs,
			WeekMs:    honor.WeekMs,
		})
	}
	return standings
}

/*
================
HonorGuildNames

The guild name of each listed character ("" when guildless), for the
ranking rows only: a guild lookup walks the division's guild members.
================
*/
func (s *Store) HonorGuildNames(division string, charIDs []int64) map[int64]string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	names := make(map[int64]string, len(charIDs))
	door := storeCampDoor{s: s}
	for _, id := range charIDs {
		names[id] = door.guildNameOfCharacterLocked(division, id)
	}
	return names
}

/*
================
honorDB

The database for an honor read or write; nil for a store without one
(a detached test store), which keeps no honor tables.
================
*/
func (s *Store) honorDB() *sql.DB {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.db
}

/*
================
LoadHonorState
================
*/
func (s *Store) LoadHonorState(division string) (domain.HonorSchedule, error) {
	var state domain.HonorSchedule
	db := s.honorDB()
	if db == nil {
		return state, nil
	}
	rows, err := db.Query(`SELECT key, value FROM honor_state WHERE division = ?`, division)
	if err != nil {
		return state, fmt.Errorf("query honor state: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		var value int64
		if err := rows.Scan(&key, &value); err != nil {
			return state, fmt.Errorf("scan honor state: %w", err)
		}
		switch key {
		case honorStateLastEvaluation:
			state.LastEvaluationMs = value
		case honorStateLastWeek:
			state.LastWeekMs = value
		}
	}
	return state, rows.Err()
}

/*
================
upsertHonorStateTx
================
*/
func upsertHonorStateTx(tx *sql.Tx, division, key string, value int64) error {
	if _, err := tx.Exec(`INSERT INTO honor_state (division, key, value) VALUES (?, ?, ?)
ON CONFLICT (division, key) DO UPDATE SET value = excluded.value`, division, key, value); err != nil {
		return fmt.Errorf("honor state %s: %w", key, err)
	}
	return nil
}

/*
================
insertHonorPlacementsTx
================
*/
func insertHonorPlacementsTx(tx *sql.Tx, table, column, division string, at int64, placements []domain.HonorPlacement) error {
	statement := fmt.Sprintf(`INSERT OR REPLACE INTO %s (division, %s, char_id, ranking, points, tier) VALUES (?, ?, ?, ?, ?, ?)`, table, column)
	for _, p := range placements {
		if _, err := tx.Exec(statement, division, at, p.CharID, p.Ranking, p.Points, p.Tier); err != nil {
			return fmt.Errorf("%s: %w", table, err)
		}
	}
	return nil
}

/*
================
SaveHonorEvaluation

Stores one evaluation's placements, marks its period evaluated and
appends its audit row, in one transaction: either the period's grants,
its mark and its audit row are all on disk or none is, so a restart
re-runs exactly the periods not done. An evaluation stored again for
the same period (a GM's /HONOR eval) replaces its grants; the audit row
says it did and how many it replaced. Returns the run as stored.
================
*/
func (s *Store) SaveHonorEvaluation(division string, run domain.HonorEvaluationRun, placements []domain.HonorPlacement) (domain.HonorEvaluationRun, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	run.Placements = len(placements)
	if s.db == nil {
		return run, nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return run, fmt.Errorf("begin honor evaluation: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	var earlier int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM honor_evaluation_runs WHERE division = ? AND epoch_ms = ?`, division, run.EpochMs).Scan(&earlier); err != nil {
		return run, fmt.Errorf("honor evaluation runs: %w", err)
	}
	if err := tx.QueryRow(`SELECT COUNT(*) FROM honor_evaluations WHERE division = ? AND epoch_ms = ?`, division, run.EpochMs).Scan(&run.Replaced); err != nil {
		return run, fmt.Errorf("honor evaluation count: %w", err)
	}
	run.Rerun = earlier > 0 || run.Replaced > 0
	if _, err := tx.Exec(`DELETE FROM honor_evaluations WHERE division = ? AND epoch_ms = ?`, division, run.EpochMs); err != nil {
		return run, fmt.Errorf("honor evaluation replace: %w", err)
	}
	if err := insertHonorPlacementsTx(tx, "honor_evaluations", "epoch_ms", division, run.EpochMs, placements); err != nil {
		return run, err
	}
	if err := upsertHonorStateTx(tx, division, honorStateLastEvaluation, run.EpochMs); err != nil {
		return run, err
	}
	rerun := 0
	if run.Rerun {
		rerun = 1
	}
	if _, err := tx.Exec(`INSERT INTO honor_evaluation_runs (division, epoch_ms, at_ms, actor, placements, rerun, replaced) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		division, run.EpochMs, run.AtMs, run.Actor, run.Placements, rerun, run.Replaced); err != nil {
		return run, fmt.Errorf("honor evaluation run: %w", err)
	}
	return run, tx.Commit()
}

/*
================
HonorEvaluationRuns

The division's evaluation audit rows, newest first, at most limit.
================
*/
func (s *Store) HonorEvaluationRuns(division string, limit int) ([]domain.HonorEvaluationRun, error) {
	db := s.honorDB()
	if db == nil {
		return nil, nil
	}
	rows, err := db.Query(`SELECT epoch_ms, at_ms, actor, placements, rerun, replaced FROM honor_evaluation_runs
WHERE division = ? ORDER BY seq DESC LIMIT ?`, division, limit)
	if err != nil {
		return nil, fmt.Errorf("query honor evaluation runs: %w", err)
	}
	defer rows.Close()
	var out []domain.HonorEvaluationRun
	for rows.Next() {
		var run domain.HonorEvaluationRun
		var rerun int
		if err := rows.Scan(&run.EpochMs, &run.AtMs, &run.Actor, &run.Placements, &rerun, &run.Replaced); err != nil {
			return nil, fmt.Errorf("scan honor evaluation run: %w", err)
		}
		run.Rerun = rerun != 0
		out = append(out, run)
	}
	return out, rows.Err()
}

/*
================
SaveHonorWeekArchive

Stores the final rankings of every week being finalized and moves the
division's current week to throughWeekMs, in one transaction.
================
*/
func (s *Store) SaveHonorWeekArchive(division string, weeks map[int64][]domain.HonorPlacement, throughWeekMs int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("begin honor week archive: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	for weekMs, placements := range weeks {
		if err := insertHonorPlacementsTx(tx, "honor_week_archive", "week_ms", division, weekMs, placements); err != nil {
			return err
		}
	}
	if err := upsertHonorStateTx(tx, division, honorStateLastWeek, throughWeekMs); err != nil {
		return err
	}
	return tx.Commit()
}

/*
================
loadHonorPlacements
================
*/
func (s *Store) loadHonorPlacements(table, column, division string, at int64) ([]domain.HonorPlacement, error) {
	db := s.honorDB()
	if db == nil {
		return nil, nil
	}
	rows, err := db.Query(fmt.Sprintf(`SELECT char_id, ranking, points, tier FROM %s WHERE division = ? AND %s = ? ORDER BY ranking`, table, column), division, at)
	if err != nil {
		return nil, fmt.Errorf("query %s: %w", table, err)
	}
	defer rows.Close()
	var placements []domain.HonorPlacement
	for rows.Next() {
		var p domain.HonorPlacement
		if err := rows.Scan(&p.CharID, &p.Ranking, &p.Points, &p.Tier); err != nil {
			return nil, fmt.Errorf("scan %s: %w", table, err)
		}
		placements = append(placements, p)
	}
	return placements, rows.Err()
}

/*
================
LoadHonorEvaluation

The placements the evaluation of the period starting at epochMs stored.
================
*/
func (s *Store) LoadHonorEvaluation(division string, epochMs int64) ([]domain.HonorPlacement, error) {
	return s.loadHonorPlacements("honor_evaluations", "epoch_ms", division, epochMs)
}

/*
================
LoadHonorWeekArchive

The final ranking stored for the honor week starting at weekMs.
================
*/
func (s *Store) LoadHonorWeekArchive(division string, weekMs int64) ([]domain.HonorPlacement, error) {
	return s.loadHonorPlacements("honor_week_archive", "week_ms", division, weekMs)
}

/*
================
HonorRecentRewards

The ledger's credits since sinceMs, each a reward's duplicate key: the
engine reloads them at start, so the duplicate guard survives a
restart.
================
*/
func (s *Store) HonorRecentRewards(division string, sinceMs int64) ([]domain.HonorLedgerRow, error) {
	db := s.honorDB()
	if db == nil {
		return nil, nil
	}
	rows, err := db.Query(`SELECT at_ms, account_id, char_id, source, ref, weekly_delta FROM honor_ledger
WHERE division = ? AND at_ms >= ? AND weekly_delta > 0`, division, sinceMs)
	if err != nil {
		return nil, fmt.Errorf("query honor ledger: %w", err)
	}
	defer rows.Close()
	var credits []domain.HonorLedgerRow
	for rows.Next() {
		row := domain.HonorLedgerRow{Division: division}
		if err := rows.Scan(&row.AtMs, &row.AccountID, &row.CharID, &row.Source, &row.Ref, &row.WeeklyDelta); err != nil {
			return nil, fmt.Errorf("scan honor ledger: %w", err)
		}
		credits = append(credits, row)
	}
	return credits, rows.Err()
}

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
HonorLedger

A character's ledger rows, oldest first, for audits and tests.
================
*/
func (s *Store) HonorLedger(division string, charID int64) ([]domain.HonorLedgerRow, error) {
	db := s.honorDB()
	if db == nil {
		return nil, nil
	}
	rows, err := db.Query(`SELECT at_ms, account_id, source, ref, weekly_delta, balance_delta, weekly_after, balance_after, week_ms
FROM honor_ledger WHERE division = ? AND char_id = ? ORDER BY seq`, division, charID)
	if err != nil {
		return nil, fmt.Errorf("query honor ledger: %w", err)
	}
	defer rows.Close()
	var out []domain.HonorLedgerRow
	for rows.Next() {
		row := domain.HonorLedgerRow{Division: division, CharID: charID}
		if err := rows.Scan(&row.AtMs, &row.AccountID, &row.Source, &row.Ref, &row.WeeklyDelta, &row.BalanceDelta,
			&row.WeeklyAfter, &row.BalanceAfter, &row.WeekMs); err != nil {
			return nil, fmt.Errorf("scan honor ledger: %w", err)
		}
		out = append(out, row)
	}
	return out, rows.Err()
}
