/*
===========================================================================

attendance.go - the attendance ledger: monthly check-ins per account (#3255)

Port-only, not native (SRO_ATTENDANCE). Neither the v1.150 client nor the
v1.188 reference server has an attendance calendar; the owner's ask
(2026-11-12) comes from a v2.355 third-party client's screenshots. This
owner keeps each account's month: which days it checked in, which
reward tiers it has received, and what each tier pays.

  - The month belongs to the account, not the character (owner's
    decision, 2026-12-05): every character of one account shares one
    row, so a second character neither checks in again nor claims a
    tier the first already received.
  - An attendance day opens at ResetHourUTC (04:00 UTC, the server
    clock), so a session that plays past midnight UTC checks in once.
  - A month is the calendar month of its attendance days: the 1st opens
    at 04:00 UTC on the 1st and the month closes at 04:00 UTC on the
    1st of the next. Every month starts empty.
  - Continuity is the longest run of consecutive checked days in the
    month, accumulation the count of checked days. The longest run, not
    the run ending today, so a reached tier stays claimable after a
    missed day (confirmed by the owner on 2026-12-05).
  - Each track pays each of its tiers at most once per month; the claim
    bits live beside the day bits. A tier pays a list of items with
    counts (the owner's tables, 2026-12-05), granted in one plan.
  - The store is attendance_account_months, keyed by account id. The
    first schema (attendance_months, keyed by character id) was live
    (the shard turned SRO_ATTENDANCE on in #4830), so its rows are
    folded into their accounts once at boot (FoldCharacterMonths, given
    the character store's lookup): the checked days of every character
    of one account are OR-ed, so no streak is lost, and the old claim
    bits are dropped, so every tier can be claimed again with the new
    rewards (owner's decision, 2026-12-05: start December fresh). A row
    whose character the store no longer knows stays behind for the
    next boot.

Check-ins are rare (one per account per day), so they are written
through, not batched. Every read and write holds mu across its IO; no
caller may hold an authority store door while calling in. The current
month's rows are cached once read, so the feed's polls stay in memory.

===========================================================================
*/
package attendance

import (
	"database/sql"
	"errors"
	"fmt"
	"math/bits"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

// FileName is the ledger database beside the shard authority state.
const FileName = "attendance.db"

// ResetHourUTC opens each attendance day (owner's choice, #3255).
const ResetHourUTC = 4

/*
================
RewardItem

One item a tier pays: the item codename and how many. The planner
splits a count past the item's stack size into several stacks.
================
*/
type RewardItem struct {
	Codename string
	Count    int
}

/*
================
Tier

One reward tier: the days that earn it and the items it pays.
================
*/
type Tier struct {
	Days    int
	Rewards []RewardItem
}

// ContinuityTiers are the longest-run tiers, lowest first (#3255; the
// owner's final reward table, 2026-12-05 16:23 UTC). Every codename is a
// Service=1 row of the 1.150 itemdata that the planner grants as an
// ordinary item: the Berserk item (ITEM_MALL_HWAN, 3/3/13/13, stack 50)
// is used through itemUseBerserk; a count past an item's stack size
// (the 30-day boxes, stack 10) is split into several stacks.
var ContinuityTiers = [...]Tier{
	{Days: 3, Rewards: []RewardItem{{"ITEM_ETC_E060517_SUMMON_PARTY_SCROLL", 5}}},
	{Days: 8, Rewards: []RewardItem{{"ITEM_ETC_E060517_MON_GENERATION_BOX", 6}}},
	{Days: 16, Rewards: []RewardItem{{"ITEM_MALL_HWAN", 6}}},
	{Days: 23, Rewards: []RewardItem{{"ITEM_COS_P_EXTENSION", 1}}},
	{Days: 30, Rewards: []RewardItem{{"ITEM_ETC_E060517_MON_GENERATION_BOX", 12}}},
}

// AccumulationTiers are the checked-day tiers, lowest first (#3255;
// the owner's reward table, 2026-12-05 16:23 UTC; the 27-day tier moved to
// Premium Gold Time PLUS at 18:24 UTC). The Gacha Card
// (ITEM_MALL_GACHA_CARD, 3/3/14/1, stack 1) is the item the Magic POP
// draw consumes (gacha.CardCodename); Premium Gold Time PLUS (4 weeks,
// ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS, 3/3/13/14, stack 1) is the
// composite package itemUseComposite runs, opening ITEM_PRE_GOLTAM_4W_PLUS
// with its duration from the item's own params; the
// Trigger Scroll is ITEM_ETC_E051123_AGILITY_SCROLL (stack 10).
var AccumulationTiers = [...]Tier{
	{Days: 5, Rewards: []RewardItem{{"ITEM_MALL_GACHA_CARD", 3}}},
	{Days: 10, Rewards: []RewardItem{{"ITEM_MALL_REVERSE_RETURN_SCROLL", 11}}},
	{Days: 15, Rewards: []RewardItem{{"ITEM_ETC_E051123_AGILITY_SCROLL", 10}}},
	{Days: 21, Rewards: []RewardItem{{"ITEM_ETC_E060517_MON_GENERATION_BOX", 6}}},
	{Days: 27, Rewards: []RewardItem{{"ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS", 1}}},
}

// retainedMonths bounds the stored months; older rows are pruned at Open.
const retainedMonths = 13

// legacyTable is the first schema's per-character table (#4756).
const legacyTable = "attendance_months"

var (
	// ErrClosed is returned by a ledger that has been closed.
	ErrClosed = errors.New("attendance: closed")
	// ErrNoAccount is a call without an account id.
	ErrNoAccount = errors.New("attendance: no account")
	// ErrBadTier is a claim for an unknown tier index.
	ErrBadTier = errors.New("attendance: bad tier")
	// ErrNotEarned is a claim whose days are not yet reached.
	ErrNotEarned = errors.New("attendance: not earned")
	// ErrAlreadyClaimed is a claim for a tier already received this month.
	ErrAlreadyClaimed = errors.New("attendance: already claimed")
)

/*
================
tiersOf

The tier table of one track.
================
*/
func tiersOf(continuity bool) []Tier {
	if continuity {
		return ContinuityTiers[:]
	}
	return AccumulationTiers[:]
}

/*
================
Rewards

A copy of the items tier tierIndex of a track pays; nil for an unknown
tier. A copy, so a caller cannot edit the table.
================
*/
func Rewards(continuity bool, tierIndex int) []RewardItem {
	tiers := tiersOf(continuity)
	if tierIndex < 0 || tierIndex >= len(tiers) {
		return nil
	}
	return slices.Clone(tiers[tierIndex].Rewards)
}

/*
================
Month

One account's month: Key is YYYYMM, Checked has bit d-1 set for each
checked day d, and the claim masks have bit i set for each received
tier i of ContinuityTiers / AccumulationTiers.
================
*/
type Month struct {
	Key                 int
	Checked             uint32
	ContinuityClaimed   uint8
	AccumulationClaimed uint8
}

/*
================
Month::CheckedOn
================
*/
func (m Month) CheckedOn(day int) bool {
	return day >= 1 && day <= 31 && m.Checked&(1<<(day-1)) != 0
}

/*
================
Month::Accumulation

The checked days.
================
*/
func (m Month) Accumulation() int {
	return bits.OnesCount32(m.Checked)
}

/*
================
Month::Continuity

The longest run of consecutive checked days.
================
*/
func (m Month) Continuity() int {
	longest, run := 0, 0
	for day := 1; day <= 31; day++ {
		if m.CheckedOn(day) {
			run++
			longest = max(longest, run)
		} else {
			run = 0
		}
	}
	return longest
}

/*
================
attendanceDate

The calendar date an instant's attendance day carries.
================
*/
func attendanceDate(t time.Time) (int, time.Month, int) {
	return t.UTC().Add(-ResetHourUTC * time.Hour).Date()
}

/*
================
Today

The month key (YYYYMM) and day of the month of the attendance day that
contains t.
================
*/
func Today(t time.Time) (monthKey, day int) {
	year, month, day := attendanceDate(t)
	return year*100 + int(month), day
}

/*
================
DayStart

The 04:00 UTC opening the attendance day that contains t.
================
*/
func DayStart(t time.Time) time.Time {
	year, month, day := attendanceDate(t)
	return time.Date(year, month, day, ResetHourUTC, 0, 0, 0, time.UTC)
}

/*
================
NextReset

When the attendance day after t's opens.
================
*/
func NextReset(t time.Time) time.Time {
	return DayStart(t).AddDate(0, 0, 1)
}

/*
================
DaysIn

The days of the month a key (YYYYMM) names.
================
*/
func DaysIn(monthKey int) int {
	first := time.Date(monthKey/100, time.Month(monthKey%100), 1, 0, 0, 0, 0, time.UTC)
	return first.AddDate(0, 1, -1).Day()
}

/*
================
Service

The ledger and its store. mu guards the cache and the database.
================
*/
type Service struct {
	db  *sql.DB
	now func() time.Time
	mu  sync.Mutex
	// month is the key the cache holds; a new month empties it.
	month  int
	cache  map[string]Month
	closed bool
}

/*
================
Open

Opens (creating on first use) attendance.db in dir and prunes months
past retention. now is the clock, injected for tests.
================
*/
func Open(dir string, now func() time.Time) (*Service, error) {
	if dir == "" {
		return nil, fmt.Errorf("attendance: no directory")
	}
	if now == nil {
		now = time.Now
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("attendance: %w", err)
	}
	db, err := sql.Open("sqlite", filepath.Join(dir, FileName))
	if err != nil {
		return nil, fmt.Errorf("attendance: %w", err)
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS attendance_account_months (
	account_id           TEXT    NOT NULL,
	month_key            INTEGER NOT NULL,
	checked_bits         INTEGER NOT NULL DEFAULT 0,
	continuity_claimed   INTEGER NOT NULL DEFAULT 0,
	accumulation_claimed INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (account_id, month_key)
);`); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("attendance: %w", err)
	}
	if _, err := db.Exec(`DELETE FROM attendance_account_months WHERE month_key < ?`, horizonKey(now())); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("attendance: %w", err)
	}
	return &Service{db: db, now: now, cache: map[string]Month{}}, nil
}

/*
================
horizonKey

The oldest month key (YYYYMM) retention keeps as of t.
================
*/
func horizonKey(t time.Time) int {
	year, month, _ := attendanceDate(t)
	horizon := time.Date(year, month-retainedMonths, 1, 0, 0, 0, 0, time.UTC)
	return horizon.Year()*100 + int(horizon.Month())
}

/*
================
FoldResult

What one FoldCharacterMonths pass did: rows folded into an account,
and rows left behind because their character resolved to no account.
================
*/
type FoldResult struct {
	Folded int
	Kept   int
}

/*
================
legacyRow

One row of the first schema: its character and checked days.
================
*/
type legacyRow struct {
	characterID int64
	month       Month
}

/*
================
Service::FoldCharacterMonths

Folds the first schema's per-character rows into their accounts, in one
transaction: each row's day bits are OR-ed into its account's month (so
two characters of one account become one month that counts every day
either checked), its claim bits are dropped (the old claims paid the
placeholder reward; the owner chose on 2026-12-05 to let every tier be
claimed again with the new items), the folded rows are deleted, and the
old table is dropped once empty. Rows past retention are dropped
unread. accountOf resolves a character id; "" keeps the row for a later
pass. OR is idempotent and the claims are never read, so a pass that
fails halfway and runs again changes nothing twice. A file without the
old table folds nothing.
================
*/
func (s *Service) FoldCharacterMonths(accountOf func(characterID int64) string) (FoldResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return FoldResult{}, ErrClosed
	}
	var present int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?`, legacyTable).
		Scan(&present); err != nil {
		return FoldResult{}, fmt.Errorf("attendance: %w", err)
	}
	if present == 0 {
		return FoldResult{}, nil
	}
	rows, err := s.legacyRowsLocked()
	if err != nil {
		return FoldResult{}, err
	}
	result, err := s.foldLocked(rows, accountOf)
	if err != nil {
		return FoldResult{}, err
	}
	// The cache may hold a month read before the fold.
	s.month, s.cache = 0, map[string]Month{}
	return result, nil
}

/*
================
Service::legacyRowsLocked

The first schema's rows still inside retention.
================
*/
func (s *Service) legacyRowsLocked() ([]legacyRow, error) {
	if _, err := s.db.Exec(`DELETE FROM `+legacyTable+` WHERE month_key < ?`, horizonKey(s.now())); err != nil {
		return nil, fmt.Errorf("attendance: %w", err)
	}
	rows, err := s.db.Query(`SELECT character_id, month_key, checked_bits FROM ` + legacyTable)
	if err != nil {
		return nil, fmt.Errorf("attendance: %w", err)
	}
	defer rows.Close()
	var out []legacyRow
	for rows.Next() {
		var row legacyRow
		if err := rows.Scan(&row.characterID, &row.month.Key, &row.month.Checked); err != nil {
			return nil, fmt.Errorf("attendance: %w", err)
		}
		out = append(out, row)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("attendance: %w", err)
	}
	return out, nil
}

/*
================
Service::foldLocked

The fold's writes, all or nothing.
================
*/
func (s *Service) foldLocked(rows []legacyRow, accountOf func(characterID int64) string) (FoldResult, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return FoldResult{}, fmt.Errorf("attendance: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	var result FoldResult
	for _, row := range rows {
		account := ""
		if accountOf != nil {
			account = accountOf(row.characterID)
		}
		if account == "" {
			result.Kept++
			continue
		}
		if _, err := tx.Exec(`INSERT INTO attendance_account_months (account_id, month_key, checked_bits)
VALUES (?, ?, ?)
ON CONFLICT (account_id, month_key) DO UPDATE SET checked_bits = checked_bits | excluded.checked_bits`,
			account, row.month.Key, row.month.Checked); err != nil {
			return FoldResult{}, fmt.Errorf("attendance: %w", err)
		}
		if _, err := tx.Exec(`DELETE FROM `+legacyTable+` WHERE character_id = ? AND month_key = ?`,
			row.characterID, row.month.Key); err != nil {
			return FoldResult{}, fmt.Errorf("attendance: %w", err)
		}
		result.Folded++
	}
	if result.Kept == 0 {
		if _, err := tx.Exec(`DROP TABLE ` + legacyTable); err != nil {
			return FoldResult{}, fmt.Errorf("attendance: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return FoldResult{}, fmt.Errorf("attendance: %w", err)
	}
	return result, nil
}

/*
================
loadLocked

The account's row for monthKey, from the cache when it is the
cache's month. A missing row is an empty month.
================
*/
func (s *Service) loadLocked(accountID string, monthKey int) (Month, error) {
	if s.closed {
		return Month{}, ErrClosed
	}
	if monthKey != s.month {
		s.month, s.cache = monthKey, map[string]Month{}
	}
	if m, ok := s.cache[accountID]; ok {
		return m, nil
	}
	m := Month{Key: monthKey}
	err := s.db.QueryRow(`SELECT checked_bits, continuity_claimed, accumulation_claimed
FROM attendance_account_months WHERE account_id = ? AND month_key = ?`, accountID, monthKey).
		Scan(&m.Checked, &m.ContinuityClaimed, &m.AccumulationClaimed)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Month{}, fmt.Errorf("attendance: %w", err)
	}
	s.cache[accountID] = m
	return m, nil
}

/*
================
Service::Current

The account's month as of the clock.
================
*/
func (s *Service) Current(accountID string) (Month, error) {
	if accountID == "" {
		return Month{}, ErrNoAccount
	}
	key, _ := Today(s.now())
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.loadLocked(accountID, key)
}

/*
================
Service::CheckIn

Marks today checked for the account. checked is false when today was
already checked (by any of its characters), and nothing is written.
================
*/
func (s *Service) CheckIn(accountID string) (month Month, checked bool, err error) {
	if accountID == "" {
		return Month{}, false, ErrNoAccount
	}
	key, day := Today(s.now())
	s.mu.Lock()
	defer s.mu.Unlock()
	m, err := s.loadLocked(accountID, key)
	if err != nil {
		return Month{}, false, err
	}
	if m.CheckedOn(day) {
		return m, false, nil
	}
	bit := uint32(1) << (day - 1)
	if _, err := s.db.Exec(`INSERT INTO attendance_account_months (account_id, month_key, checked_bits)
VALUES (?, ?, ?)
ON CONFLICT (account_id, month_key) DO UPDATE SET checked_bits = checked_bits | excluded.checked_bits`,
		accountID, key, bit); err != nil {
		return Month{}, false, fmt.Errorf("attendance: %w", err)
	}
	m.Checked |= bit
	s.cache[accountID] = m
	return m, true, nil
}

/*
================
Service::Now

The ledger's clock.
================
*/
func (s *Service) Now() time.Time {
	if s == nil || s.now == nil {
		return time.Now()
	}
	return s.now()
}

/*
================
Service::ClaimContinuity

Marks continuity tier tierIndex claimed for this month when the
account has reached it and has not claimed it yet.
================
*/
func (s *Service) ClaimContinuity(accountID string, tierIndex int) (Month, error) {
	return s.claim(accountID, tierIndex, true)
}

/*
================
Service::ClaimAccumulation

Marks accumulation tier tierIndex claimed for this month when the
account has reached it and has not claimed it yet.
================
*/
func (s *Service) ClaimAccumulation(accountID string, tierIndex int) (Month, error) {
	return s.claim(accountID, tierIndex, false)
}

/*
================
Service::UnclaimContinuity

Clears a continuity claim bit of monthKey, the month the claim marked
(used to roll back a failed item grant).
================
*/
func (s *Service) UnclaimContinuity(accountID string, monthKey, tierIndex int) error {
	return s.unclaim(accountID, monthKey, tierIndex, true)
}

/*
================
Service::UnclaimAccumulation

Clears an accumulation claim bit of monthKey, the month the claim
marked (used to roll back a failed item grant).
================
*/
func (s *Service) UnclaimAccumulation(accountID string, monthKey, tierIndex int) error {
	return s.unclaim(accountID, monthKey, tierIndex, false)
}

/*
================
Service::claim

Sets one claim bit in the current month's row when the track has
reached the tier and the bit is clear.
================
*/
func (s *Service) claim(accountID string, tierIndex int, continuity bool) (Month, error) {
	tiers := tiersOf(continuity)
	if accountID == "" {
		return Month{}, ErrNoAccount
	}
	if tierIndex < 0 || tierIndex >= len(tiers) {
		return Month{}, ErrBadTier
	}
	key, _ := Today(s.now())
	s.mu.Lock()
	defer s.mu.Unlock()
	m, err := s.loadLocked(accountID, key)
	if err != nil {
		return Month{}, err
	}
	reached := m.Accumulation()
	claimed := m.AccumulationClaimed
	column := "accumulation_claimed"
	if continuity {
		reached, claimed, column = m.Continuity(), m.ContinuityClaimed, "continuity_claimed"
	}
	if reached < tiers[tierIndex].Days {
		return m, ErrNotEarned
	}
	bit := uint8(1) << tierIndex
	if claimed&bit != 0 {
		return m, ErrAlreadyClaimed
	}
	next := claimed | bit
	if _, err := s.db.Exec(`INSERT INTO attendance_account_months (account_id, month_key, `+column+`)
VALUES (?, ?, ?)
ON CONFLICT (account_id, month_key) DO UPDATE SET `+column+` = excluded.`+column,
		accountID, key, next); err != nil {
		return Month{}, fmt.Errorf("attendance: %w", err)
	}
	if continuity {
		m.ContinuityClaimed = next
	} else {
		m.AccumulationClaimed = next
	}
	s.cache[accountID] = m
	return m, nil
}

/*
================
Service::unclaim

Clears one claim bit in monthKey's row. The month is the claim's, not
the clock's: a grant refused across the 04:00 UTC turn of the 1st
still rolls back the month it marked. The cache is touched only when it
holds that month.
================
*/
func (s *Service) unclaim(accountID string, monthKey, tierIndex int, continuity bool) error {
	tiers := tiersOf(continuity)
	if accountID == "" {
		return ErrNoAccount
	}
	if tierIndex < 0 || tierIndex >= len(tiers) {
		return ErrBadTier
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return ErrClosed
	}
	column := "accumulation_claimed"
	if continuity {
		column = "continuity_claimed"
	}
	bit := uint8(1) << tierIndex
	if _, err := s.db.Exec(`UPDATE attendance_account_months SET `+column+` = `+column+` & ? WHERE account_id = ? AND month_key = ?`,
		^bit, accountID, monthKey); err != nil {
		return fmt.Errorf("attendance: %w", err)
	}
	if m, ok := s.cache[accountID]; ok && monthKey == s.month {
		if continuity {
			m.ContinuityClaimed &^= bit
		} else {
			m.AccumulationClaimed &^= bit
		}
		s.cache[accountID] = m
	}
	return nil
}

/*
================
Service::Close

Closes the store; later calls return ErrClosed.
================
*/
func (s *Service) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return nil
	}
	s.closed = true
	return s.db.Close()
}
