/*
===========================================================================

jobhonor.go - the job honor ledger: points, the account cap and tiers (#3530)

Port-only, not native (SRO_JOB_HONOR, owner-approved spec 2026-11-15). The
later reference server has no job honor: its only honor system is the
Academy's (the #3530 native check). The game side (game/action/jobhonor.go)
scores server-verified job events and hands the points here; this owner
keeps them and ranks them.

  - Points are kept per honor day, character and job. An honor day opens
    at TierHourUTC (05:00 UTC, the server clock) so the daily cap and the
    tier change share one boundary.
  - The cap is DailyCap points per account per honor day, shared by every
    character of the account: a per-character cap would multiply with alts.
  - At each boundary the last WindowDays honor days are ranked per job and
    the tiers written as one snapshot: King is the job's #1, Gold the top
    tenth, Silver the top three tenths.

Memory holds the whole ledger, the database only keeps it. This service is
the file's one writer, so Open loads the retained days and the newest
snapshot and every read after that is answered from memory. Award runs
inside a trade settlement, inside an authority store door, and the ranking
feed reads for every player online from inside the game tick: on the live
server (2027-01-02) those reads were two queries a player every ten
seconds, and each could first write the pending points to the disk.

mu guards the memory and is never held across IO. Flush swaps the pending
map out under it and writes with the lock released, merging the batch back
if the write fails. flushMu single-flights the writers, which all run on
the service's own goroutine (Run) or at shutdown.

===========================================================================
*/
package jobhonor

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"
	_ "modernc.org/sqlite"
)

// FileName is the ledger database beside the shard authority state.
const FileName = "job-honor.db"

// The owner's numbers (#3530 spec).
const (
	// DailyCap is the points one account may earn in one honor day.
	DailyCap = 1000
	// TierHourUTC opens each honor day and changes the tiers.
	TierHourUTC = 5
	// WindowDays is the rolling ranking window, in honor days.
	WindowDays = 7
)

// Jobs the ledger ranks, by their domain job type values.
const (
	JobTrader = 1
	JobThief  = 2
	JobHunter = 3
)

// Tiers, lowest first.
const (
	TierNone   = 0
	TierSilver = 1
	TierGold   = 2
	TierKing   = 3
)

const (
	// retainedDays bounds the stored points and snapshots.
	retainedDays = 35
	// flushInterval is how often Run writes the pending points; the
	// boundary check runs on the same ticker.
	flushInterval = time.Minute
	// lastPeriodKey keys the newest snapshot's period in the meta table.
	lastPeriodKey = "last_period"

	// The statements after Open's schema.
	selectPoints = `SELECT day_s, character_id, job, account_id, points FROM job_honor_points`
	selectMeta   = `SELECT value FROM job_honor_meta WHERE key = ?`
	selectTiers  = `SELECT character_id, job, points, rank, tier FROM job_honor_tiers
WHERE period_s = ? ORDER BY job, rank`
	upsertPoints = `INSERT INTO job_honor_points (day_s, character_id, job, account_id, points)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT (day_s, character_id, job) DO UPDATE SET points = points + excluded.points`
	insertTier = `INSERT OR REPLACE INTO job_honor_tiers (period_s, character_id, job, points, rank, tier)
VALUES (?, ?, ?, ?, ?, ?)`
	upsertMeta  = `INSERT OR REPLACE INTO job_honor_meta (key, value) VALUES (?, ?)`
	prunePoints = `DELETE FROM job_honor_points WHERE day_s < ?`
	pruneTiers  = `DELETE FROM job_honor_tiers WHERE period_s < ?`

	// The tier cuts, as fractions of the ranked characters, rounded up.
	goldShare   = 0.10
	silverShare = 0.30
)

/*
================
Award

One scored job event. Points are what the rules gave it before the cap;
Award returns what the cap let through.
================
*/
type Award struct {
	Account     string
	CharacterID int64
	Job         int
	Points      int
	At          time.Time
}

/*
================
Standing

One character's points for one job over a window, its place among the
job's ranked characters and the tier that place earns. Held is the tier
the newest snapshot gave it (TierNone when it was not ranked).
================
*/
type Standing struct {
	CharacterID int64
	Job         int
	Points      int64
	Rank        int
	Tier        int
	Held        int
}

// pointKey is the pending rollup's key, a row of job_honor_points.
type pointKey struct {
	day       int64
	character int64
	job       int
	account   string
}

// dayJob is one of a character's point totals: the honor day's opening in
// unix seconds and the job.
type dayJob struct {
	day int64
	job int
}

// holder is one character in one job, as a tier is held.
type holder struct {
	character int64
	job       int
}

/*
================
Service

The ledger and its store. mu guards the in-memory state and is never held
across IO; flushMu single-flights the writers.
================
*/
type Service struct {
	db      *sql.DB
	now     func() time.Time
	flushMu sync.Mutex
	mu      sync.Mutex
	pending map[pointKey]int64
	// points is every retained total by character, the pending ones
	// included.
	points map[int64]map[dayJob]int64
	// The newest snapshot: its rows by job and rank, its boundary (zero
	// before the first one) and each holder's tier.
	snapshot []Standing
	period   time.Time
	tiers    map[holder]int
	// day and used are the current honor day's account totals, flushed
	// and pending together.
	day    int64
	used   map[string]int
	closed bool
}

/*
================
DayStart

The 05:00 UTC opening the honor day that contains t.
================
*/
func DayStart(t time.Time) time.Time {
	t = t.UTC()
	start := time.Date(t.Year(), t.Month(), t.Day(), TierHourUTC, 0, 0, 0, time.UTC)
	if t.Before(start) {
		start = start.AddDate(0, 0, -1)
	}
	return start
}

/*
================
NextChange

When the tiers next change after t.
================
*/
func NextChange(t time.Time) time.Time {
	return DayStart(t).AddDate(0, 0, 1)
}

/*
================
Open

Opens (creating on first use) job-honor.db in dir and loads the current
honor day's account totals. now is the clock, injected for tests.
================
*/
func Open(dir string, now func() time.Time) (*Service, error) {
	if dir == "" {
		return nil, fmt.Errorf("jobhonor: no directory")
	}
	if now == nil {
		now = time.Now
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("jobhonor: %w", err)
	}
	db, err := sql.Open("sqlite", filepath.Join(dir, FileName))
	if err != nil {
		return nil, fmt.Errorf("jobhonor: %w", err)
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS job_honor_points (
	day_s        INTEGER NOT NULL,
	character_id INTEGER NOT NULL,
	job          INTEGER NOT NULL,
	account_id   TEXT NOT NULL,
	points       INTEGER NOT NULL,
	PRIMARY KEY (day_s, character_id, job)
);
CREATE INDEX IF NOT EXISTS job_honor_points_account ON job_honor_points (day_s, account_id);
CREATE TABLE IF NOT EXISTS job_honor_tiers (
	period_s     INTEGER NOT NULL,
	character_id INTEGER NOT NULL,
	job          INTEGER NOT NULL,
	points       INTEGER NOT NULL,
	rank         INTEGER NOT NULL,
	tier         INTEGER NOT NULL,
	PRIMARY KEY (period_s, character_id, job)
);
CREATE TABLE IF NOT EXISTS job_honor_meta (
	key   TEXT PRIMARY KEY,
	value TEXT NOT NULL
);`); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("jobhonor: %w", err)
	}
	service := &Service{db: db, now: now, pending: map[pointKey]int64{}, used: map[string]int{},
		points: map[int64]map[dayJob]int64{}, tiers: map[holder]int{}}
	service.day = DayStart(now()).Unix()
	if err := errors.Join(service.loadPoints(), service.loadSnapshot()); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("jobhonor: %w", err)
	}
	return service, nil
}

/*
================
Service::loadPoints

Open's read of the kept points, and of the current day's account totals.
================
*/
func (s *Service) loadPoints() error {
	rows, err := s.db.Query(selectPoints)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var key pointKey
		var points int64
		if err := rows.Scan(&key.day, &key.character, &key.job, &key.account, &points); err != nil {
			return err
		}
		s.addPoints(key, points)
		if key.day == s.day {
			s.used[key.account] += int(points)
		}
	}
	return rows.Err()
}

/*
================
Service::loadSnapshot

Open's read of the newest snapshot; none has run on a new ledger.
================
*/
func (s *Service) loadSnapshot() error {
	var value string
	err := s.db.QueryRow(selectMeta, lastPeriodKey).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	period, err := strconv.ParseInt(value, 10, 64)
	if err != nil {
		return err
	}
	rows, err := s.db.Query(selectTiers, period)
	if err != nil {
		return err
	}
	defer rows.Close()
	var out []Standing
	for rows.Next() {
		var row Standing
		if err := rows.Scan(&row.CharacterID, &row.Job, &row.Points, &row.Rank, &row.Tier); err != nil {
			return err
		}
		out = append(out, row)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	s.publishSnapshot(out, time.Unix(period, 0).UTC())
	return nil
}

/*
================
Service::publishSnapshot

Makes standings the newest snapshot. A snapshot's tier is the one held.
Called under mu, or by Open before anyone else has the service.
================
*/
func (s *Service) publishSnapshot(standings []Standing, period time.Time) {
	s.snapshot, s.period = standings, period
	s.tiers = make(map[holder]int, len(standings))
	for i := range standings {
		row := &standings[i]
		row.Held = row.Tier
		s.tiers[holder{row.CharacterID, row.Job}] = row.Tier
	}
}

/*
================
Service::addPoints

Adds to a character's total for one day and job. Called like
publishSnapshot.
================
*/
func (s *Service) addPoints(key pointKey, points int64) {
	days := s.points[key.character]
	if days == nil {
		days = map[dayJob]int64{}
		s.points[key.character] = days
	}
	days[dayJob{key.day, key.job}] += points
}

/*
================
Service::Award

Records an event's points under the account's daily cap and returns how
many it kept (0 when the cap is spent). Memory only.
================
*/
func (s *Service) Award(a Award) int {
	if s == nil || a.Points <= 0 || a.Account == "" || a.CharacterID <= 0 || a.Job < JobTrader || a.Job > JobHunter {
		return 0
	}
	day := DayStart(a.At).Unix()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return 0
	}
	if day != s.day {
		if day < s.day {
			// A late event from the day before scores nothing: its
			// day's cap is no longer tracked.
			return 0
		}
		s.day, s.used = day, map[string]int{}
	}
	kept := min(a.Points, DailyCap-s.used[a.Account])
	if kept <= 0 {
		return 0
	}
	s.used[a.Account] += kept
	key := pointKey{day: day, character: a.CharacterID, job: a.Job, account: a.Account}
	s.pending[key] += int64(kept)
	s.addPoints(key, int64(kept))
	return kept
}

/*
================
Service::Used

The points the account kept today so far.
================
*/
func (s *Service) Used(account string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.day != DayStart(s.now()).Unix() {
		return 0
	}
	return s.used[account]
}

/*
================
Service::Flush

Writes the pending points. A failed write merges them back.
================
*/
func (s *Service) Flush() error {
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	return s.flushLocked()
}

/*
================
flushLocked
================
*/
func (s *Service) flushLocked() error {
	s.mu.Lock()
	batch := s.pending
	s.pending = map[pointKey]int64{}
	s.mu.Unlock()
	if len(batch) == 0 {
		return nil
	}
	if err := s.write(batch); err != nil {
		s.mu.Lock()
		for key, points := range batch {
			s.pending[key] += points
		}
		s.mu.Unlock()
		return err
	}
	return nil
}

/*
================
write
================
*/
func (s *Service) write(batch map[pointKey]int64) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	for key, points := range batch {
		if _, err := tx.Exec(upsertPoints,
			key.day, key.character, key.job, key.account, points); err != nil {
			return err
		}
	}
	return tx.Commit()
}

/*
================
Service::Recompute

Writes the snapshot for the newest boundary at or before the clock, when
it has not been written yet, and prunes what is past retention. True when
a snapshot was written.
================
*/
func (s *Service) Recompute() (bool, error) {
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	period := DayStart(s.now())
	s.mu.Lock()
	done := !s.period.Before(period)
	s.mu.Unlock()
	if done {
		return false, nil
	}
	// The snapshot ranks only points the file holds.
	if err := s.flushLocked(); err != nil {
		return false, err
	}
	s.mu.Lock()
	standings := s.rank(period.AddDate(0, 0, -WindowDays), period)
	s.mu.Unlock()
	horizon := period.AddDate(0, 0, -retainedDays).Unix()
	if err := s.writeSnapshot(standings, period, horizon); err != nil {
		return false, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.publishSnapshot(standings, period)
	s.prune(horizon)
	return true, nil
}

/*
================
Service::writeSnapshot
================
*/
func (s *Service) writeSnapshot(standings []Standing, period time.Time, horizon int64) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	for _, row := range standings {
		if _, err := tx.Exec(insertTier, period.Unix(), row.CharacterID, row.Job, row.Points, row.Rank, row.Tier); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(prunePoints, horizon); err != nil {
		return err
	}
	if _, err := tx.Exec(pruneTiers, horizon); err != nil {
		return err
	}
	if _, err := tx.Exec(upsertMeta, lastPeriodKey, strconv.FormatInt(period.Unix(), 10)); err != nil {
		return err
	}
	return tx.Commit()
}

/*
================
Service::prune

Drops the days before horizon from memory, as writeSnapshot did from the
file. Called under mu.
================
*/
func (s *Service) prune(horizon int64) {
	for character, days := range s.points {
		maps.DeleteFunc(days, func(key dayJob, _ int64) bool { return key.day < horizon })
		if len(days) == 0 {
			delete(s.points, character)
		}
	}
}

/*
================
sumPerJob

The points per job over the honor days [from, to).
================
*/
func sumPerJob(days map[dayJob]int64, from, to time.Time) map[int]int64 {
	first, end := from.Unix(), to.Unix()
	sums := map[int]int64{}
	for key, points := range days {
		if key.day >= first && key.day < end {
			sums[key.job] += points
		}
	}
	return sums
}

/*
================
Service::rank

Every character's points per job over [from, to) of honor days, ranked
per job with their tiers. Called under mu.
================
*/
func (s *Service) rank(from, to time.Time) []Standing {
	var out []Standing
	for character, days := range s.points {
		for job, points := range sumPerJob(days, from, to) {
			out = append(out, Standing{CharacterID: character, Job: job, Points: points})
		}
	}
	AssignTiers(out)
	return out
}

/*
================
AssignTiers

Ranks standings per job (points down, then character id up, so a tie
never reshuffles between reads) and sets each one's rank and tier. The
slice is reordered: job, then rank.
================
*/
func AssignTiers(standings []Standing) {
	sort.Slice(standings, func(i, j int) bool {
		a, b := standings[i], standings[j]
		if a.Job != b.Job {
			return a.Job < b.Job
		}
		if a.Points != b.Points {
			return a.Points > b.Points
		}
		return a.CharacterID < b.CharacterID
	})
	counts := map[int]int{}
	for _, row := range standings {
		counts[row.Job]++
	}
	place := map[int]int{}
	for i := range standings {
		row := &standings[i]
		place[row.Job]++
		row.Rank = place[row.Job]
		row.Tier = tierFor(row.Rank, counts[row.Job])
	}
}

/*
================
tierFor

King is #1; Gold the top goldShare and Silver the top silverShare of the
ranked characters, each rounded up so a small job still has them.
================
*/
func tierFor(rank, ranked int) int {
	switch {
	case rank == 1:
		return TierKing
	case rank <= ceilShare(ranked, goldShare):
		return TierGold
	case rank <= ceilShare(ranked, silverShare):
		return TierSilver
	}
	return TierNone
}

/*
================
ceilShare
================
*/
func ceilShare(n int, share float64) int {
	cut := int(float64(n) * share)
	if float64(cut) < float64(n)*share {
		cut++
	}
	return cut
}

/*
================
Service::Current

The live ranking: the window that the next change will rank (the last
WindowDays-1 honor days and today so far), its tiers ("after tonight's
change") and the tiers each character holds now.
================
*/
func (s *Service) Current() ([]Standing, error) {
	next := NextChange(s.now())
	s.mu.Lock()
	defer s.mu.Unlock()
	standings := s.rank(next.AddDate(0, 0, -WindowDays), next)
	for i := range standings {
		standings[i].Held = s.tiers[holder{standings[i].CharacterID, standings[i].Job}]
	}
	return standings, nil
}

/*
================
Service::Previous

The newest snapshot (the ranking that set today's tiers) and its period;
the zero time when no change has run yet. The rows are the caller's own.
================
*/
func (s *Service) Previous() ([]Standing, time.Time, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.snapshot), s.period, nil
}

/*
================
Service::HeldTier

The tier a character holds for one job: the newest snapshot's tier for
it, TierNone when the snapshot never ranked it (or none has run yet).
The tier's honor buff reads it - it is the grant "for the day" the
05:00 change wrote.
================
*/
func (s *Service) HeldTier(characterID int64, job int) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.tiers[holder{characterID, job}]
}

/*
================
Service::CharacterPoints

One character's kept points per job over [from, to) of honor days: the
honor window's "today" and "this month" for one character, and whether
a job-kill victim had points at stake today.
================
*/
func (s *Service) CharacterPoints(characterID int64, from, to time.Time) (map[int]int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return sumPerJob(s.points[characterID], from, to), nil
}

/*
================
BoardRow

One visible board row: a standing joined to its job alias. Tier is the
tier held now; Tonight is the tier the next change would give (the
same tier on a previous-period row, whose snapshot already landed).
================
*/
type BoardRow struct {
	CharacterID int64
	Alias       string
	Job         int
	Points      int64
	Rank        int
	Tier        int
	Tonight     int
}

/*
================
BoardRows

The visible rows of one job (wanted) or of every job (0), points down:
each row is named by the alias the character wore in the row's job, and
standings the alias source does not show (deleted, public-hidden or
alias-less in that job) drop out, the rest rank across jobs while each row keeps
its own job's tier, and at most limit rows survive (a limit of 0 or
less keeps them all). The public board and the in-game feed share this
composition so the two can never disagree.
================
*/
func BoardRows(standings []Standing, wanted int, limit int, alias func(characterID int64, job int) (string, bool)) []BoardRow {
	visible := make([]BoardRow, 0, len(standings))
	for _, row := range standings {
		if wanted != 0 && row.Job != wanted {
			continue
		}
		name, ok := alias(row.CharacterID, row.Job)
		if !ok || name == "" {
			continue
		}
		visible = append(visible, BoardRow{CharacterID: row.CharacterID, Alias: name, Job: row.Job,
			Points: row.Points, Tier: row.Held, Tonight: row.Tier})
	}
	sort.SliceStable(visible, func(i, j int) bool {
		if visible[i].Points != visible[j].Points {
			return visible[i].Points > visible[j].Points
		}
		return visible[i].Alias < visible[j].Alias
	})
	if limit > 0 && len(visible) > limit {
		visible = visible[:limit]
	}
	for i := range visible {
		visible[i].Rank = i + 1
	}
	return visible
}

/*
================
Service::Run

Flushes every flushInterval and writes the snapshot when a boundary has
passed, until ctx ends; a final flush follows.
================
*/
func (s *Service) Run(ctx context.Context) {
	ticker := time.NewTicker(flushInterval)
	defer ticker.Stop()
	for {
		if _, err := s.Recompute(); err != nil {
			log.WithError(err).Warn("job honor: tier change failed; retried next minute")
		}
		select {
		case <-ctx.Done():
			if err := s.Flush(); err != nil {
				log.WithError(err).Warn("job honor: final flush failed")
			}
			return
		case <-ticker.C:
			if err := s.Flush(); err != nil {
				log.WithError(err).Warn("job honor: flush failed; points kept for the next one")
			}
		}
	}
}

/*
================
Service::Close

Flushes and closes; later awards score nothing.
================
*/
func (s *Service) Close() error {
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

/*
================
Service::AwardJobHonor

The game runtime's sink (action.JobHonorSink): Award by its fields.
================
*/
func (s *Service) AwardJobHonor(account string, characterID int64, job int, points int, at time.Time) int {
	return s.Award(Award{Account: account, CharacterID: characterID, Job: job, Points: points, At: at})
}
