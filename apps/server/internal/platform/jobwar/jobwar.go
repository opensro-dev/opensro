/*
===========================================================================

jobwar.go - the job war persistent ledger: runs, payout rows, daily gold

Port-only, not native (SRO_JOB_WAR, JOB_WAR.md "Payment and persistence").
The game side (game/jobwar) settles a run into payout rows; this owner keeps
them until the payment layer has credited them, so a restart never loses a
reward and never pays one twice.

  - A payout row is keyed (RunID, CharID, Kind, Seq), unique. AddPayouts
    writes through to SQLite at once (settlement must never lose a reward
    to a crash before the next flush) and ignores a duplicate, so a retried
    settlement adds nothing. A failed write keeps the rows pending: the
    next Flush retries them.
  - MarkPaid is called AFTER the credit and writes through to SQLite at once
    (it is not deferred to Flush): a crash right after the credit cannot
    pay the row again. It is idempotent and records the gold actually
    credited, which is what the daily cap counts.
  - A thief sale (AddThiefSale) writes through at once, like a payout row:
    the ledger counts it at the next flush only, and the boot replays the
    stored sales a crash took from it (game/jobwar ReplayThiefSales).
  - Run snapshots (SaveRun) are pending in memory and written by Flush; Close flushes. SaveRun records the time a run first
    reaches PhaseDone so RecentRuns can restore settled ledgers inside the
    sale window after a restart.

Package naming: the directory names the package, as platform/jobhonor does,
so this package is "jobwar" like game/jobwar. Importers alias one of them;
this file imports the game package as gamejobwar.

Day boundary: GoldPaidToday takes the day as a time.Time and uses the
calendar day in that time's own location (the shard passes a time in its
local zone). Credits are stored as unix seconds, so the boundary is exact.

Locking follows platform/jobhonor: mu guards the pending state and is never
held across IO; flushMu single-flights the flushes and every read, and a
failed flush merges its batch back.

===========================================================================
*/
package jobwar

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"

	gamejobwar "opensro.online/server/internal/game/jobwar"

	_ "modernc.org/sqlite"
)

// FileName is the ledger database beside the shard authority state.
const FileName = "job-war.db"

// busyTimeoutMs is how long SQLite waits on a locked database.
const busyTimeoutMs = 5000

/*
================
RunRecord

One run's saved snapshot: the route, the phase (a game/jobwar Phase) and
the serialised ledger. EndedAt is when the run first reached PhaseDone,
zero while it is open.
================
*/
type RunRecord struct {
	ID      string
	Route   string
	Phase   uint8
	Ledger  []byte
	EndedAt time.Time
}

// payoutKey is the unique identity of a payout row.
type payoutKey struct {
	run  string
	char int64
	kind gamejobwar.PayoutKind
	seq  int
}

/*
================
keyOf
================
*/
func keyOf(p gamejobwar.Payout) payoutKey {
	return payoutKey{run: p.RunID, char: p.CharID, kind: p.Kind, seq: p.Seq}
}

/*
================
Store

The ledger and its database. mu guards pendingRuns and pendingPayouts and
is never held across IO; flushMu single-flights the flush and the reads.
================
*/
type Store struct {
	db             *sql.DB
	now            func() time.Time
	flushMu        sync.Mutex
	mu             sync.Mutex
	pendingRuns    map[string]RunRecord
	pendingPayouts map[payoutKey]gamejobwar.Payout
	closed         bool
}

/*
================
Open

Opens (creating on first use) job-war.db in dir. now is the clock,
injected for tests.
================
*/
func Open(dir string, now func() time.Time) (*Store, error) {
	if dir == "" {
		return nil, fmt.Errorf("jobwar: no directory")
	}
	if now == nil {
		now = time.Now
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("jobwar: %w", err)
	}
	db, err := sql.Open("sqlite", filepath.Join(dir, FileName))
	if err != nil {
		return nil, fmt.Errorf("jobwar: %w", err)
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(fmt.Sprintf(`PRAGMA busy_timeout=%d; PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS job_war_runs (
	run_id   TEXT PRIMARY KEY,
	route    TEXT NOT NULL,
	phase    INTEGER NOT NULL,
	ledger   BLOB NOT NULL,
	ended_s  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS job_war_payouts (
	run_id        TEXT NOT NULL,
	char_id       INTEGER NOT NULL,
	kind          TEXT NOT NULL,
	seq           INTEGER NOT NULL,
	account_id    TEXT NOT NULL,
	role          INTEGER NOT NULL,
	gold          INTEGER NOT NULL,
	job_exp       INTEGER NOT NULL,
	honor         INTEGER NOT NULL,
	paid          INTEGER NOT NULL DEFAULT 0,
	gold_credited INTEGER NOT NULL DEFAULT 0,
	paid_s        INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (run_id, char_id, kind, seq)
);
CREATE INDEX IF NOT EXISTS job_war_payouts_account ON job_war_payouts (account_id, paid_s);
CREATE TABLE IF NOT EXISTS job_war_thief_sales (
	run_id TEXT NOT NULL,
	seq    INTEGER NOT NULL,
	sale   BLOB NOT NULL,
	PRIMARY KEY (run_id, seq)
);`, busyTimeoutMs)); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("jobwar: %w", err)
	}
	return &Store{
		db: db, now: now,
		pendingRuns:    map[string]RunRecord{},
		pendingPayouts: map[payoutKey]gamejobwar.Payout{},
	}, nil
}

/*
================
Store::SaveRun

Records a run snapshot (memory until Flush). The time a run first reaches
PhaseDone is kept as its end time.
================
*/
func (s *Store) SaveRun(id, route string, phase uint8, ledger []byte) {
	rec := RunRecord{ID: id, Route: route, Phase: phase, Ledger: append([]byte(nil), ledger...)}
	if phase == uint8(gamejobwar.PhaseDone) {
		rec.EndedAt = s.now()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	if prev, ok := s.pendingRuns[id]; ok && !prev.EndedAt.IsZero() && !rec.EndedAt.IsZero() {
		rec.EndedAt = prev.EndedAt
	}
	s.pendingRuns[id] = rec
}

/*
================
Store::AddPayouts

Writes payout rows through to SQLite in their own transaction. A row
already stored (paid or not) is ignored. On a write failure the rows stay
pending, the next Flush retries them, and the error is returned.
================
*/
func (s *Store) AddPayouts(p []gamejobwar.Payout) error {
	if len(p) == 0 {
		return nil
	}
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	if err := s.insertPayouts(p); err != nil {
		s.mu.Lock()
		if !s.closed {
			for _, row := range p {
				if _, ok := s.pendingPayouts[keyOf(row)]; !ok {
					s.pendingPayouts[keyOf(row)] = row
				}
			}
		}
		s.mu.Unlock()
		return err
	}
	return nil
}

/*
================
insertPayouts

One transaction of ignore-duplicate inserts.
================
*/
func (s *Store) insertPayouts(p []gamejobwar.Payout) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	for _, row := range p {
		if err := insertPayout(tx, row); err != nil {
			return err
		}
	}
	return tx.Commit()
}

/*
================
Store::Flush

Writes the pending runs and any payout rows a failed AddPayouts kept. A failed write merges them back.
================
*/
func (s *Store) Flush() error {
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	return s.flushLocked()
}

/*
================
flushLocked
================
*/
func (s *Store) flushLocked() error {
	s.mu.Lock()
	runs, payouts := s.pendingRuns, s.pendingPayouts
	s.pendingRuns = map[string]RunRecord{}
	s.pendingPayouts = map[payoutKey]gamejobwar.Payout{}
	s.mu.Unlock()
	if len(runs) == 0 && len(payouts) == 0 {
		return nil
	}
	if err := s.write(runs, payouts); err != nil {
		s.mu.Lock()
		for id, rec := range runs {
			// A newer pending snapshot wins; keep the older end time.
			if cur, ok := s.pendingRuns[id]; ok {
				if !rec.EndedAt.IsZero() {
					cur.EndedAt = rec.EndedAt
				}
				s.pendingRuns[id] = cur
				continue
			}
			s.pendingRuns[id] = rec
		}
		for key, row := range payouts {
			if _, ok := s.pendingPayouts[key]; !ok {
				s.pendingPayouts[key] = row
			}
		}
		s.mu.Unlock()
		return err
	}
	return nil
}

/*
================
write

One transaction. A stored end time is never replaced, and a payout row
already stored (possibly already paid) is left alone.
================
*/
func (s *Store) write(runs map[string]RunRecord, payouts map[payoutKey]gamejobwar.Payout) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	for _, rec := range runs {
		var ended int64
		if !rec.EndedAt.IsZero() {
			ended = rec.EndedAt.Unix()
		}
		if _, err := tx.Exec(`INSERT INTO job_war_runs (run_id, route, phase, ledger, ended_s) VALUES (?, ?, ?, ?, ?)
ON CONFLICT (run_id) DO UPDATE SET route = excluded.route, phase = excluded.phase, ledger = excluded.ledger,
	ended_s = CASE WHEN job_war_runs.ended_s > 0 THEN job_war_runs.ended_s ELSE excluded.ended_s END`,
			rec.ID, rec.Route, rec.Phase, rec.Ledger, ended); err != nil {
			return err
		}
	}
	for _, row := range payouts {
		if err := insertPayout(tx, row); err != nil {
			return err
		}
	}
	return tx.Commit()
}

/*
================
insertPayout

Inserts an unpaid row; a row with the same key is left as it is.
================
*/
func insertPayout(tx *sql.Tx, p gamejobwar.Payout) error {
	_, err := tx.Exec(`INSERT INTO job_war_payouts (run_id, char_id, kind, seq, account_id, role, gold, job_exp, honor)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (run_id, char_id, kind, seq) DO NOTHING`,
		p.RunID, p.CharID, string(p.Kind), p.Seq, p.Account, int(p.Role), p.Reward.Gold, p.Reward.JobExp, p.Reward.Honor)
	return err
}

/*
================
Store::OpenRuns

The runs that are not done, by id.
================
*/
func (s *Store) OpenRuns() ([]RunRecord, error) {
	return s.queryRuns(`WHERE phase <> ? ORDER BY run_id`, uint8(gamejobwar.PhaseDone))
}

/*
================
Store::RecentRuns

The done runs that ended at or after since, by id: the boot restores their
ledgers so thief sales keep earning inside the sale window.
================
*/
func (s *Store) RecentRuns(since time.Time) ([]RunRecord, error) {
	return s.queryRuns(`WHERE phase = ? AND ended_s >= ? ORDER BY run_id`, uint8(gamejobwar.PhaseDone), since.Unix())
}

/*
================
queryRuns
================
*/
func (s *Store) queryRuns(where string, args ...any) ([]RunRecord, error) {
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	if err := s.flushLocked(); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`SELECT run_id, route, phase, ledger, ended_s FROM job_war_runs `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RunRecord
	for rows.Next() {
		var rec RunRecord
		var ended int64
		if err := rows.Scan(&rec.ID, &rec.Route, &rec.Phase, &rec.Ledger, &ended); err != nil {
			return nil, err
		}
		if ended > 0 {
			rec.EndedAt = time.Unix(ended, 0).UTC()
		}
		out = append(out, rec)
	}
	return out, rows.Err()
}

/*
================
Store::AddThiefSale

Writes one thief sale of runID through to SQLite (a sale already stored
under its seq is ignored). The sale credits the ledger at once but
reaches the stored ledger only at the next flush; a crash in between is
covered by this record, replayed at the boot.
================
*/
func (s *Store) AddThiefSale(runID string, sale gamejobwar.ThiefSale) error {
	data, err := json.Marshal(sale)
	if err != nil {
		return err
	}
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	_, err = s.db.Exec(`INSERT OR IGNORE INTO job_war_thief_sales (run_id, seq, sale) VALUES (?, ?, ?)`, runID, sale.Seq, data)
	return err
}

/*
================
Store::ThiefSales

Every thief sale stored for runID, in sequence order.
================
*/
func (s *Store) ThiefSales(runID string) ([]gamejobwar.ThiefSale, error) {
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	rows, err := s.db.Query(`SELECT sale FROM job_war_thief_sales WHERE run_id = ? ORDER BY seq`, runID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []gamejobwar.ThiefSale
	for rows.Next() {
		var data []byte
		if err := rows.Scan(&data); err != nil {
			return nil, err
		}
		var sale gamejobwar.ThiefSale
		if err := json.Unmarshal(data, &sale); err != nil {
			return nil, fmt.Errorf("jobwar: thief sale of %s: %w", runID, err)
		}
		out = append(out, sale)
	}
	return out, rows.Err()
}

/*
================
Store::ThiefRows

Every thief-sale payout row stored for runID, paid or not (a row a
failed write kept pending is written first): the boot gives them back to
the restored ledger (game/jobwar KeepThiefRows), since a row is written
through when issued and the ledger only at the next flush.
================
*/
func (s *Store) ThiefRows(runID string) ([]gamejobwar.Payout, error) {
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	if err := s.flushLocked(); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`SELECT char_id, seq, account_id, role, gold, job_exp, honor FROM job_war_payouts
WHERE run_id = ? AND kind = ? ORDER BY char_id, seq`, runID, string(gamejobwar.PayoutThiefSale))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []gamejobwar.Payout
	for rows.Next() {
		p := gamejobwar.Payout{RunID: runID, Kind: gamejobwar.PayoutThiefSale}
		var role int
		if err := rows.Scan(&p.CharID, &p.Seq, &p.Account, &role, &p.Reward.Gold, &p.Reward.JobExp, &p.Reward.Honor); err != nil {
			return nil, err
		}
		p.Role = gamejobwar.Role(role)
		out = append(out, p)
	}
	return out, rows.Err()
}

/*
================
Store::Unpaid

The character's unpaid rows, ordered by run, kind, sequence. A read
error returns nothing: the rows stay stored and the next call sees them.
================
*/
func (s *Store) Unpaid(charID int64) []gamejobwar.Payout {
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	if err := s.flushLocked(); err != nil {
		return nil
	}
	rows, err := s.db.Query(`SELECT run_id, kind, seq, account_id, role, gold, job_exp, honor FROM job_war_payouts
WHERE char_id = ? AND paid = 0 ORDER BY run_id, kind, seq`, charID)
	if err != nil {
		log.WithError(err).WithField("feature", "jobwar").Warn("job war: unpaid rows unreadable")
		return nil
	}
	defer rows.Close()
	var out []gamejobwar.Payout
	for rows.Next() {
		p := gamejobwar.Payout{CharID: charID}
		var kind string
		var role int
		if err := rows.Scan(&p.RunID, &kind, &p.Seq, &p.Account, &role, &p.Reward.Gold, &p.Reward.JobExp, &p.Reward.Honor); err != nil {
			log.WithError(err).WithField("feature", "jobwar").Warn("job war: unpaid row unreadable")
			return nil
		}
		p.Kind, p.Role = gamejobwar.PayoutKind(kind), gamejobwar.Role(role)
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		log.WithError(err).WithField("feature", "jobwar").Warn("job war: unpaid rows unreadable")
		return nil
	}
	return out
}

/*
================
Store::MarkPaid

Called after the credit. Writes through at once, creating the row when a
flush has not stored it yet, and records goldCredited (what the daily cap
counts) at time at. A row already paid is left alone and returns nil.
================
*/
func (s *Store) MarkPaid(p gamejobwar.Payout, goldCredited int64, at time.Time) error {
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := insertPayout(tx, p); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE job_war_payouts SET paid = 1, gold_credited = ?, paid_s = ?
WHERE run_id = ? AND char_id = ? AND kind = ? AND seq = ? AND paid = 0`,
		goldCredited, at.Unix(), p.RunID, p.CharID, string(p.Kind), p.Seq); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.mu.Lock()
	delete(s.pendingPayouts, keyOf(p))
	s.mu.Unlock()
	return nil
}

/*
================
Store::GoldPaidToday

The gold credited to the account on the calendar day of day, in day's own
location. A read error counts as 0; the cap is then looser for that one
call, and the next read sees the stored credits again.
================
*/
func (s *Store) GoldPaidToday(account string, day time.Time) int64 {
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	start := time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, day.Location())
	var gold sql.NullInt64
	err := s.db.QueryRow(`SELECT SUM(gold_credited) FROM job_war_payouts
WHERE account_id = ? AND paid = 1 AND paid_s >= ? AND paid_s < ?`,
		account, start.Unix(), start.AddDate(0, 0, 1).Unix()).Scan(&gold)
	if err != nil {
		log.WithError(err).WithField("feature", "jobwar").Warn("job war: daily gold unreadable, counted as 0")
		return 0
	}
	return gold.Int64
}

/*
================
Store::RunsRewardedOn

Per character, how many runs that ended on the calendar day of day (in
day's own location) hold a payout row of it: the runs it was rewarded
in that day, paid or not. Pending rows and runs are flushed first, so
the run that just settled counts.
================
*/
func (s *Store) RunsRewardedOn(day time.Time) (map[int64]int, error) {
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	if err := s.flushLocked(); err != nil {
		return nil, fmt.Errorf("jobwar: %w", err)
	}
	start := time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, day.Location())
	rows, err := s.db.Query(`SELECT p.char_id, COUNT(DISTINCT p.run_id) FROM job_war_payouts p
JOIN job_war_runs r ON r.run_id = p.run_id
WHERE r.ended_s >= ? AND r.ended_s < ?
GROUP BY p.char_id`, start.Unix(), start.AddDate(0, 0, 1).Unix())
	if err != nil {
		return nil, fmt.Errorf("jobwar: %w", err)
	}
	defer rows.Close()
	runs := map[int64]int{}
	for rows.Next() {
		var char int64
		var n int
		if err := rows.Scan(&char, &n); err != nil {
			return nil, fmt.Errorf("jobwar: %w", err)
		}
		runs[char] = n
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("jobwar: %w", err)
	}
	return runs, nil
}

/*
================
Store::Close

Flushes and closes; later writes are dropped.
================
*/
func (s *Store) Close() error {
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	flushErr := s.flushLocked()
	s.mu.Lock()
	s.closed = true
	s.mu.Unlock()
	if err := s.db.Close(); err != nil {
		return err
	}
	return flushErr
}
