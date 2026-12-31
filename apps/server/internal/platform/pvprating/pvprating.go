/*
===========================================================================

pvprating.go - the ranked duel ledger: Elo ratings per character and mode

Port-only, custom (SRO_PVP_QUEUE, owner request 2026-12-11). Neither
original rates its players. The game side (game/action/pvpduel*.go)
settles each finished ranked duel here; this owner keeps the ratings and
ranks them for the in-game PvP Kings board and the public site's board.

  - Elo: every character starts at StartRating in each mode. K is
    ProvisionalK for the first ProvisionalMatches matches, then SettledK.
  - 2v2: the expected score is the team's average rating against the
    other team's; each member moves by that team delta scaled by their
    own K, so a newcomer's rating settles faster than a veteran's.
  - A void match (a restart, a draw) is never settled: nobody moves.

Locking follows platform/jobhonor: Settle runs inside the world's tick,
so it touches only memory (every rated row is loaded at Open; a shard
rates thousands, not millions). Flush swaps the dirty set out under the
short lock and writes it with the lock released, merging it back if the
write fails. flushMu single-flights the flushes and Close.

===========================================================================
*/
package pvprating

import (
	"context"
	"database/sql"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"
	_ "modernc.org/sqlite"
)

// FileName is the ledger database beside the shard authority state.
const FileName = "pvp-rating.db"

// The rated modes, as the wire names them.
const (
	Mode1v1 = 1
	Mode2v2 = 2
)

// The Elo numbers (owner request 2026-12-11, the approved plan).
const (
	// StartRating is every character's rating before its first match.
	StartRating = 1000
	// ProvisionalK moves a new character's rating for its first
	// ProvisionalMatches matches; SettledK after.
	ProvisionalK       = 32
	SettledK           = 24
	ProvisionalMatches = 30
	// RatingFloor and RatingCeiling bound a rating: a long losing streak
	// against ever lower opponents would otherwise sink it below zero,
	// and the duel's wire carries it in 16 bits.
	RatingFloor   = 0
	RatingCeiling = math.MaxUint16
	// eloScale is the Elo logistic's rating span for a 10x odds ratio.
	eloScale = 400.0
)

const (
	// flushInterval is how often Run writes the settled ratings.
	flushInterval = time.Minute
	// maxPageSize bounds one board page.
	maxPageSize = 100
)

/*
================
Rating

One character's standing in one mode.
================
*/
type Rating struct {
	CharacterID int64
	Mode        int
	Rating      int
	Wins        int
	Losses      int
	Matches     int
	UpdatedAt   int64
}

/*
================
Result

One finished ranked duel: the winning and losing sides' character ids
(one each in 1v1, two each in 2v2).
================
*/
type Result struct {
	Mode    int
	Winners []int64
	Losers  []int64
	At      time.Time
}

/*
================
Delta

One character's rating change from a settled match.
================
*/
type Delta struct {
	CharacterID int64
	Before      int
	After       int
}

// ratingKey keys the in-memory ratings.
type ratingKey struct {
	character int64
	mode      int
}

/*
================
Service

The ledger and its store. mu guards the ratings and the dirty set and is
never held across IO; flushMu single-flights the flush and Close.
================
*/
type Service struct {
	db      *sql.DB
	now     func() time.Time
	mu      sync.Mutex
	flushMu sync.Mutex
	ratings map[ratingKey]Rating
	dirty   map[ratingKey]struct{}
	closed  bool
}

/*
================
Open

Opens (or creates) the ledger in dir and loads every rated row.
================
*/
func Open(dir string, now func() time.Time) (*Service, error) {
	if dir == "" {
		return nil, fmt.Errorf("pvprating: no directory")
	}
	if now == nil {
		now = time.Now
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("pvprating: %w", err)
	}
	db, err := sql.Open("sqlite", filepath.Join(dir, FileName))
	if err != nil {
		return nil, fmt.Errorf("pvprating: %w", err)
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS pvp_ratings (
	character_id INTEGER NOT NULL,
	mode         INTEGER NOT NULL,
	rating       INTEGER NOT NULL,
	wins         INTEGER NOT NULL,
	losses       INTEGER NOT NULL,
	matches      INTEGER NOT NULL,
	updated_at   INTEGER NOT NULL,
	PRIMARY KEY (character_id, mode)
);`); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("pvprating: %w", err)
	}
	service := &Service{db: db, now: now, ratings: map[ratingKey]Rating{}, dirty: map[ratingKey]struct{}{}}
	if err := service.load(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return service, nil
}

/*
================
Service::load
================
*/
func (s *Service) load() error {
	rows, err := s.db.Query(`SELECT character_id, mode, rating, wins, losses, matches, updated_at FROM pvp_ratings`)
	if err != nil {
		return fmt.Errorf("pvprating: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var r Rating
		if err := rows.Scan(&r.CharacterID, &r.Mode, &r.Rating, &r.Wins, &r.Losses, &r.Matches, &r.UpdatedAt); err != nil {
			return fmt.Errorf("pvprating: %w", err)
		}
		s.ratings[ratingKey{r.CharacterID, r.Mode}] = r
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("pvprating: %w", err)
	}
	return nil
}

/*
================
ValidMode
================
*/
func ValidMode(mode int) bool {
	return mode == Mode1v1 || mode == Mode2v2
}

/*
================
Expected

The Elo expected score of a side rated a against a side rated b.
================
*/
func Expected(a, b float64) float64 {
	return 1 / (1 + math.Pow(10, (b-a)/eloScale))
}

/*
================
KFactor
================
*/
func KFactor(matches int) float64 {
	if matches < ProvisionalMatches {
		return ProvisionalK
	}
	return SettledK
}

/*
================
Service::Get

A character's standing in a mode; an unrated character stands at
StartRating with no matches.
================
*/
func (s *Service) Get(characterID int64, mode int) Rating {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.getLocked(characterID, mode)
}

/*
================
Service::getLocked
================
*/
func (s *Service) getLocked(characterID int64, mode int) Rating {
	if r, ok := s.ratings[ratingKey{characterID, mode}]; ok {
		return r
	}
	return Rating{CharacterID: characterID, Mode: mode, Rating: StartRating}
}

/*
================
Service::average

The side's average rating, under mu.
================
*/
func (s *Service) average(side []int64, mode int) float64 {
	total := 0
	for _, id := range side {
		total += s.getLocked(id, mode).Rating
	}
	return float64(total) / float64(len(side))
}

/*
================
Service::Settle

Applies a finished match and returns every member's change, winners
first. A result with an empty side or an unknown mode settles nothing.
Memory only.
================
*/
func (s *Service) Settle(r Result) []Delta {
	if !ValidMode(r.Mode) || len(r.Winners) == 0 || len(r.Losers) == 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return nil
	}
	winners, losers := s.average(r.Winners, r.Mode), s.average(r.Losers, r.Mode)
	at := r.At.Unix()
	deltas := make([]Delta, 0, len(r.Winners)+len(r.Losers))
	for _, id := range r.Winners {
		deltas = append(deltas, s.moveLocked(id, r.Mode, 1-Expected(winners, losers), true, at))
	}
	for _, id := range r.Losers {
		deltas = append(deltas, s.moveLocked(id, r.Mode, 0-Expected(losers, winners), false, at))
	}
	return deltas
}

/*
================
Service::moveLocked

One member's move: their own K times the team's surprise, rounded, at
least one point either way so a win always counts, kept between
RatingFloor and RatingCeiling.
================
*/
func (s *Service) moveLocked(id int64, mode int, surprise float64, won bool, at int64) Delta {
	r := s.getLocked(id, mode)
	before := r.Rating
	step := int(math.Round(KFactor(r.Matches) * surprise))
	if won && step < 1 {
		step = 1
	}
	if !won && step > -1 {
		step = -1
	}
	r.Rating = min(max(r.Rating+step, RatingFloor), RatingCeiling)
	r.Matches++
	if won {
		r.Wins++
	} else {
		r.Losses++
	}
	r.UpdatedAt = at
	key := ratingKey{id, mode}
	s.ratings[key] = r
	s.dirty[key] = struct{}{}
	return Delta{CharacterID: id, Before: before, After: r.Rating}
}

/*
================
Service::Board

The mode's rated characters (at least one match), best first: rating,
then wins, then the earlier update, then the lower id.
================
*/
func (s *Service) Board(mode int) []Rating {
	s.mu.Lock()
	out := make([]Rating, 0, len(s.ratings))
	for _, r := range s.ratings {
		if r.Mode == mode && r.Matches > 0 {
			out = append(out, r)
		}
	}
	s.mu.Unlock()
	sort.Slice(out, func(i, j int) bool { return better(out[i], out[j]) })
	return out
}

/*
================
Visible

The board without the rows keep refuses (a deleted or public-hidden
character), in the same order. The in-game board and the public one
both rank this list, so the two never disagree.
================
*/
func Visible(board []Rating, keep func(characterID int64) bool) []Rating {
	out := make([]Rating, 0, len(board))
	for _, r := range board {
		if keep(r.CharacterID) {
			out = append(out, r)
		}
	}
	return out
}

/*
================
better
================
*/
func better(a, b Rating) bool {
	if a.Rating != b.Rating {
		return a.Rating > b.Rating
	}
	if a.Wins != b.Wins {
		return a.Wins > b.Wins
	}
	if a.UpdatedAt != b.UpdatedAt {
		return a.UpdatedAt < b.UpdatedAt
	}
	return a.CharacterID < b.CharacterID
}

/*
================
Page

One page of a board (page counts from 0, size bounded by maxPageSize),
and the board's length.
================
*/
func Page(board []Rating, page, size int) ([]Rating, int) {
	if size < 1 || size > maxPageSize {
		size = maxPageSize
	}
	start := page * size
	if page < 0 || start >= len(board) {
		return nil, len(board)
	}
	end := min(start+size, len(board))
	return board[start:end], len(board)
}

/*
================
RankOf

A character's 1-based place on a board, 0 when unrated.
================
*/
func RankOf(board []Rating, characterID int64) int {
	for i, r := range board {
		if r.CharacterID == characterID {
			return i + 1
		}
	}
	return 0
}

/*
================
Service::Flush

Writes the settled ratings. A failed write keeps them for the next one.
================
*/
func (s *Service) Flush() error {
	s.flushMu.Lock()
	defer s.flushMu.Unlock()
	return s.flushLocked()
}

/*
================
Service::flushLocked
================
*/
func (s *Service) flushLocked() error {
	s.mu.Lock()
	if len(s.dirty) == 0 || s.closed {
		s.mu.Unlock()
		return nil
	}
	batch := make([]Rating, 0, len(s.dirty))
	for key := range s.dirty {
		batch = append(batch, s.ratings[key])
	}
	s.dirty = map[ratingKey]struct{}{}
	s.mu.Unlock()
	if err := s.write(batch); err != nil {
		s.mu.Lock()
		for _, r := range batch {
			s.dirty[ratingKey{r.CharacterID, r.Mode}] = struct{}{}
		}
		s.mu.Unlock()
		return err
	}
	return nil
}

/*
================
Service::write
================
*/
func (s *Service) write(batch []Rating) error {
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("pvprating: %w", err)
	}
	for _, r := range batch {
		if _, err := tx.Exec(`INSERT INTO pvp_ratings (character_id, mode, rating, wins, losses, matches, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (character_id, mode) DO UPDATE SET rating = excluded.rating, wins = excluded.wins,
	losses = excluded.losses, matches = excluded.matches, updated_at = excluded.updated_at`,
			r.CharacterID, r.Mode, r.Rating, r.Wins, r.Losses, r.Matches, r.UpdatedAt); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("pvprating: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("pvprating: %w", err)
	}
	return nil
}

/*
================
Service::Run

Flushes every flushInterval until ctx ends, then once more.
================
*/
func (s *Service) Run(ctx context.Context) {
	ticker := time.NewTicker(flushInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			if err := s.Flush(); err != nil {
				log.WithError(err).Warn("pvp rating: final flush failed")
			}
			return
		case <-ticker.C:
			if err := s.Flush(); err != nil {
				log.WithError(err).Warn("pvp rating: flush failed; ratings kept for the next one")
			}
		}
	}
}

/*
================
Service::Close

Flushes and closes; later settlements move nothing.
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
