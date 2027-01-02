/*
===========================================================================

engine.go - the Activity Honor engine: awards, spending, ranking and
the scheduled evaluations

Port-only, not native (SRO_ACTIVITY_HONOR). One Engine per division owns:

  - Award: the one door every activity credits through. A credit raises
    the weekly score and the permanent balance together, in one
    character door that also notes its ledger row, so the two counters
    and the audit row are durable together. An Unranked credit raises
    the balance alone (the owner's ruling for unique kills, #5860; the
    unranked sources are fixed in earncaps.go). (Source, Ref, character)
    is the duplicate guard. The daily caps of SRO_ACTIVITY_HONOR_CAPS cut
    a credit to what the honor day still has room for (earncaps.go);
    each activity still decides who takes part and how much it awards.
  - SpendInDoor: a debit of the permanent balance only, made from inside
    the door that delivers the goods (the Honor Shop), so the payment
    and the item commit together or not at all.
  - The weekly ranking (Rankings), live: what players see moves with
    every award.
  - The schedule (Tick): every evaluation period the current ranking's
    top places become the honor buff entitlements (Entitlement), and
    every honor week boundary archives the finished week. Each step is
    stored with its mark in one transaction, so it runs exactly once,
    and a restart catches up on what downtime missed before any award
    is taken.

The weekly reset writes no record: a weekly score belongs to the week
in its WeekMs and reads as zero in any other, so Monday 00:00 needs no
pass over the characters, and the permanent balance is never touched.

Locking: mu serializes the awards and the schedule and is held across
the store calls and doors they make. SpendInDoor runs inside a door
that already holds the store lock, so it never takes mu. Entitlement is
read lock-free from the published set, because the honor buff
reconciler may ask from any lane.

===========================================================================
*/
package honor

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
)

// Ledger sources the engine writes itself.
const (
	SourceShop = "shop"
	SourceGM   = "gm"
)

const (
	// dedupeRetention is how long a reward's duplicate key is remembered:
	// a delivery repeated within it is refused. Activities name rewards by
	// event (a war, a run, a day), so a late repeat is far inside it.
	dedupeRetention = 35 * msPerDay
	// rankingCacheMs bounds how often a ranking request rebuilds the
	// rows: a spammed ranking window costs one scan per interval.
	rankingCacheMs = 2_000
	// awardDoorLabel names the award door in the commit log.
	awardDoorLabel = "activity-honor-award"
)

// Award refusals.
var (
	ErrInvalidAward     = errors.New("honor: an award needs a source, a reference and positive points")
	ErrUnknownCharacter = errors.New("honor: no such character")
	ErrAwardRefused     = errors.New("honor: the character's door refused the award")
	ErrScheduleBehind   = errors.New("honor: the schedule could not catch up; awards wait until it does")
)

/*
================
Store

What the engine needs of the authority store (store/activity_honor.go).
================
*/
type Store interface {
	LoadHonorBalances(division string) error
	HonorBalanceOf(division string, charID int64) domain.CharacterHonor
	UpdateHonor(division string, charID int64, label string, change func(domain.CharacterHonor, string) (domain.CharacterHonor, domain.HonorLedgerRow, bool)) (domain.CharacterHonor, bool)
	UpdateHonorInDoor(division string, charID int64, change func(domain.CharacterHonor, string) (domain.CharacterHonor, domain.HonorLedgerRow, bool)) (domain.CharacterHonor, bool)
	HonorStandings(division string, fromWeekMs, toWeekMs int64) []domain.HonorStanding
	HonorGuildNames(division string, charIDs []int64) map[int64]string
	LoadHonorState(division string) (domain.HonorSchedule, error)
	SaveHonorEvaluation(division string, run domain.HonorEvaluationRun, placements []domain.HonorPlacement) (domain.HonorEvaluationRun, error)
	LoadHonorEvaluation(division string, epochMs int64) ([]domain.HonorPlacement, error)
	SaveHonorWeekArchive(division string, weeks map[int64][]domain.HonorPlacement, throughWeekMs int64) error
	HonorRecentRewards(division string, sinceMs int64) ([]domain.HonorLedgerRow, error)
	// HonorSourceWindow sums one source's credited points for one
	// character over [fromMs, toMs): a source's own daily cap reads it
	// (the unique-kill cap, #5860), so the count survives restarts in
	// the ledger instead of in a character field.
	HonorSourceWindow(division, source string, charID, fromMs, toMs int64) (int64, error)
	// HonorAccountSourceWindow is the same sum over an account's
	// characters: the shop's per-account caps read it (spend.go).
	HonorAccountSourceWindow(division, source, accountID string, fromMs, toMs int64) (int64, error)
	// HonorRewardWritten reports a reward the ledger's table holds,
	// however old: an award that pays once for good reads it (Award.Once).
	HonorRewardWritten(division, source, ref string, charID int64) (bool, error)
	// HonorEarnedBySource sums one character's credits over [fromMs,
	// toMs) by source: the daily caps read it (earncaps.go).
	HonorEarnedBySource(division string, charID, fromMs, toMs int64) (map[string]int64, error)
}

/*
================
Deps

The engine's wiring. Character resolves a division character by ID
(for its notices); Notify tells an online character about its honor
(nil tells nobody).
================
*/
type Deps struct {
	Division  string
	Store     Store
	Character func(charID int64) *domain.Character
	Notify    func(c *domain.Character, text string)
	Now       func() time.Time
}

/*
================
Award

One activity reward: who, how many points, and the activity's own name
for this reward (Source + Ref), which makes a repeated delivery a no-op.
================
*/
type Award struct {
	CharacterID int64
	Source      string
	Ref         string
	Points      int64
	// Unranked credits the permanent balance only: the weekly score and
	// the ranking never see it (the owner's ruling for unique-kill honor,
	// #5860 decision 4). The ledger row records a zero weekly delta.
	Unranked bool
	// WeekLimit is the most this source pays the character in one honor
	// week; 0 sets no limit.
	WeekLimit int64
	// Once pays this Ref one time for good, past dedupeRetention, and whole:
	// where a limit leaves less than Points it pays nothing, so the caller
	// can ask again.
	Once bool
}

/*
================
AwardResult

What an award did: the points granted (none for a duplicate), whether
it was a duplicate, and the counters after it.
================
*/
type AwardResult struct {
	Granted   int64
	Duplicate bool
	// Capped: a daily cap cut the award (Granted may then be zero).
	Capped  bool
	Weekly  int64
	Balance int64
}

// rewardKey is the duplicate guard's key.
type rewardKey struct {
	source string
	ref    string
	charID int64
}

/*
================
entitlements

One evaluation's grants: the period it evaluated and each entitled
character's tier. Published whole; never mutated after.
================
*/
type entitlements struct {
	epochMs    int64
	generation uint64
	tiers      map[int64]uint8
}

/*
================
Engine
================
*/
type Engine struct {
	Observe func(source, outcome string, n int64)
	deps    Deps
	config  Config

	mu       sync.Mutex
	schedule domain.HonorSchedule
	seen     map[rewardKey]int64
	pruneDay int64

	entitled atomic.Pointer[entitlements]

	rankMu     sync.Mutex
	rankAtMs   int64
	rankWeekMs int64
	rankRows   []domain.TrainingCampHonorRanking
}

/*
================
Open

Builds the division's engine: reloads the scheduler marks, the last
evaluation's grants and the duplicate keys, then catches up on
every scheduled step the downtime missed. A store read failure is
returned: an engine that cannot see its history must not take awards.
================
*/
func Open(deps Deps, config Config) (*Engine, error) {
	if deps.Store == nil || deps.Character == nil {
		return nil, errors.New("honor: the engine needs a store and a character lookup")
	}
	if deps.Now == nil {
		deps.Now = time.Now
	}
	e := &Engine{deps: deps, config: config, seen: map[rewardKey]int64{}}
	if err := deps.Store.LoadHonorBalances(deps.Division); err != nil {
		return nil, err
	}
	schedule, err := deps.Store.LoadHonorState(deps.Division)
	if err != nil {
		return nil, err
	}
	e.schedule = schedule
	granted, err := deps.Store.LoadHonorEvaluation(deps.Division, schedule.LastEvaluationMs)
	if err != nil {
		return nil, err
	}
	e.publish(schedule.LastEvaluationMs, granted)
	nowMs := deps.Now().UnixMilli()
	credits, err := deps.Store.HonorRecentRewards(deps.Division, nowMs-dedupeRetention)
	if err != nil {
		return nil, err
	}
	for _, row := range credits {
		e.seen[rewardKey{source: row.Source, ref: row.Ref, charID: row.CharID}] = row.AtMs
	}
	e.pruneDay = DayStart(nowMs)
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.catchUpLocked(deps.Now()); err != nil {
		return nil, err
	}
	return e, nil
}

/*
================
Config
================
*/
func (e *Engine) Config() Config {
	return e.config
}

//============================================================================

/*
================
Ready

Catches the schedule up, as Award does first: an error wraps
ErrScheduleBehind. A caller that must refuse before it commits work an
award pays for asks here, then awards after the commit (the daily
quests' turn-in, #6167).
================
*/
func (e *Engine) Ready() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.catchUpLocked(e.deps.Now()); err != nil {
		return fmt.Errorf("%w: %v", ErrScheduleBehind, err)
	}
	return nil
}

/*
================
Award

Credits both counters of one character, once per (Source, Ref). The
schedule catches up first, so a score of a finished week is archived
before an award of the new week resets it.
================
*/
func (e *Engine) Award(a Award) (AwardResult, error) {
	result, err := e.award(a)
	e.observeAward(a, result, err)
	return result, err
}

// observeAward records the same outcomes for direct and in-door credits.
func (e *Engine) observeAward(a Award, result AwardResult, err error) {
	if e.Observe != nil {
		outcome := "granted"
		switch {
		case err != nil:
			outcome = "error"
		case result.Duplicate:
			outcome = "duplicate"
		case result.Capped && result.Granted == 0:
			outcome = "capped"
		case result.Capped:
			outcome = "partial"
		}
		e.Observe(a.Source, outcome, 1)
		if result.Capped {
			e.Observe(a.Source, "points-clipped", a.Points-result.Granted)
		}
	}
}

/*
================
paidLocked

Whether a reward was paid: the remembered ones, and for an award that
pays once for good every one the ledger holds. Called with e.mu held.
================
*/
func (e *Engine) paidLocked(key rewardKey, once bool) (bool, error) {
	if _, seen := e.seen[key]; seen || !once {
		return seen, nil
	}
	paid, err := e.deps.Store.HonorRewardWritten(e.deps.Division, key.source, key.ref, key.charID)
	if err != nil {
		return false, fmt.Errorf("honor: read an earlier reward: %w", err)
	}
	return paid, nil
}

/*
================
award
================
*/
func (e *Engine) award(a Award) (AwardResult, error) {
	a.Source = strings.ToLower(strings.TrimSpace(a.Source))
	a.Ref = strings.TrimSpace(a.Ref)
	if a.Source == "" || a.Ref == "" || a.Points <= 0 || a.CharacterID <= 0 {
		return AwardResult{}, ErrInvalidAward
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	now := e.deps.Now()
	if err := e.catchUpLocked(now); err != nil {
		return AwardResult{}, fmt.Errorf("%w: %v", ErrScheduleBehind, err)
	}
	e.pruneLocked(now.UnixMilli())
	key := rewardKey{source: a.Source, ref: a.Ref, charID: a.CharacterID}
	if dup, err := e.paidLocked(key, a.Once); dup || err != nil {
		return AwardResult{Duplicate: dup}, err
	}
	nowMs := now.UnixMilli()
	a.Unranked = a.Unranked || UnrankedSource(a.Source)
	room, err := e.earnableLocked(a, nowMs)
	if err != nil {
		return AwardResult{}, err
	}
	if room.points <= 0 || a.Once && room.points < a.Points {
		e.tellLocked(a.CharacterID, room.notice())
		return AwardResult{Capped: true}, nil
	}
	capped := room.points < a.Points
	a.Points = room.points
	weekMs := e.config.WeekStart(now)
	var result AwardResult
	_, committed := e.deps.Store.UpdateHonor(e.deps.Division, a.CharacterID, awardDoorLabel,
		func(current domain.CharacterHonor, _ string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
			granted := a.Points
			weeklyGranted := granted
			if a.Unranked {
				weeklyGranted = 0
			}
			next := domain.CharacterHonor{
				Balance:    addClamped(current.Balance, granted),
				Weekly:     addClamped(weeklyIn(current, weekMs), weeklyGranted),
				WeekMs:     weekMs,
				WeeklyAtMs: nowMs,
			}
			if a.Unranked {
				next.WeeklyAtMs = current.WeeklyAtMs
			}
			result = AwardResult{Granted: granted, Capped: capped, Weekly: next.Weekly, Balance: next.Balance}
			return next, domain.HonorLedgerRow{
				AtMs: nowMs, Source: a.Source, Ref: a.Ref, WeeklyDelta: weeklyGranted, BalanceDelta: granted,
				WeeklyAfter: next.Weekly, BalanceAfter: next.Balance, WeekMs: weekMs,
			}, true
		})
	if !committed {
		if e.deps.Character(a.CharacterID) == nil {
			return AwardResult{}, ErrUnknownCharacter
		}
		return AwardResult{}, ErrAwardRefused
	}
	e.seen[key] = nowMs
	e.dropRankingCache()
	message := fmt.Sprintf(awardNotice, result.Granted, pointUnit(uint64(result.Granted)), result.Weekly, result.Balance)
	if label := participation(a.Source); label != "" {
		message = fmt.Sprintf("You earned %d %s. %s | Balance %d.", result.Granted, pointUnit(uint64(result.Granted)), label, result.Balance)
	}
	e.tellLocked(a.CharacterID, wire.FittingNotice(message+room.earnedSuffix(result.Granted, capped), message))
	return result, nil
}

/*
================
tellLocked

One line about an award to its own character, when it is in the world.
================
*/
func (e *Engine) tellLocked(charID int64, message string) {
	if e.deps.Notify == nil {
		return
	}
	if c := e.deps.Character(charID); c != nil {
		e.deps.Notify(c, message)
	}
}

// The notices an award and a purchase leave (port-only: the native
// client never shows an honor balance outside the Academy window). They
// reach the one character concerned as a status line in the message log
// (wire.StatusNotificationFrame), never chat or a shard notice.
const (
	awardNotice = "You earned %d %s. This week: %d, balance: %d."
	spendNotice = "You spent %d %s. Balance: %d."
)

/*
================
pointUnit
================
*/
func pointUnit(amount uint64) string {
	if amount == 1 {
		return "Activity Honor Point"
	}
	return "Activity Honor Points"
}

/*
================
addClamped

Adds without wrapping: a balance saturates at the int64 ceiling.
================
*/
func addClamped(value, delta int64) int64 {
	if delta > 0 && value > math.MaxInt64-delta {
		return math.MaxInt64
	}
	return value + delta
}

/*
================
weeklyIn

A weekly score in the honor week weekMs: a score of another week is
zero there.
================
*/
func weeklyIn(honor domain.CharacterHonor, weekMs int64) int64 {
	if honor.WeekMs != weekMs {
		return 0
	}
	return honor.Weekly
}

/*
================
pruneLocked

Forgets duplicate keys past their window, once a day.
================
*/
func (e *Engine) pruneLocked(nowMs int64) {
	day := DayStart(nowMs)
	if day == e.pruneDay {
		return
	}
	e.pruneDay = day
	for key, at := range e.seen {
		if at < nowMs-dedupeRetention {
			delete(e.seen, key)
		}
	}
}

//============================================================================

/*
================
Balance

The permanent currency of c, read inside or outside its door.
================
*/
func (e *Engine) Balance(c *domain.Character) uint64 {
	if c == nil {
		return 0
	}
	if balance := e.deps.Store.HonorBalanceOf(e.deps.Division, c.ID).Balance; balance > 0 {
		return uint64(balance)
	}
	return 0
}

/*
================
Weekly

The weekly score of c in the current honor week.
================
*/
func (e *Engine) Weekly(c *domain.Character) int64 {
	if c == nil {
		return 0
	}
	return weeklyIn(e.deps.Store.HonorBalanceOf(e.deps.Division, c.ID), e.config.WeekStart(e.deps.Now()))
}

// Today is a character's honor day: what counts toward the overall daily
// limit so far, the limit (one of 0 pays nothing) while Limited, and the
// time until the next day.
type Today struct {
	Earned  int64
	Limit   int64
	Limited bool
	ResetIn time.Duration
}

/*
================
Today

The honor day of c, as the overall limit counts it. False when the ledger
cannot be read.
================
*/
func (e *Engine) Today(c *domain.Character) (Today, bool) {
	if c == nil {
		return Today{}, false
	}
	nowMs := e.deps.Now().UnixMilli()
	fromMs, toMs := EarnDayWindow(nowMs)
	earned, err := e.deps.Store.HonorEarnedBySource(e.deps.Division, c.ID, fromMs, toMs)
	if err != nil {
		return Today{}, false
	}
	limit, limited := e.config.CapFor(CapTotal)
	return Today{Earned: totalEarned(earned), Limit: limit, Limited: limited, ResetIn: time.Duration(toMs-nowMs) * time.Millisecond}, true
}

//============================================================================

/*
================
rankedStandings

The standings that may be ranked (at least MinPoints), best first:
more points, then the earlier latest gain (the native ranking's
LatestEvaluationDate ASC), then the lower character ID.
================
*/
func (e *Engine) rankedStandings(standings []domain.HonorStanding) []domain.HonorStanding {
	ranked := make([]domain.HonorStanding, 0, len(standings))
	for _, standing := range standings {
		if standing.Points >= e.config.MinPoints {
			ranked = append(ranked, standing)
		}
	}
	slices.SortFunc(ranked, func(a, b domain.HonorStanding) int {
		if a.Points != b.Points {
			return cmp.Compare(b.Points, a.Points)
		}
		if a.AtMs != b.AtMs {
			return cmp.Compare(a.AtMs, b.AtMs)
		}
		return cmp.Compare(a.CharID, b.CharID)
	})
	return ranked
}

/*
================
placementsOf

Places a ranked list: the first HonorRankingLimit get their tier, any
further place keeps its ranking with no tier (a week archive keeps them
all; an evaluation keeps only the tiered ones).
================
*/
func placementsOf(ranked []domain.HonorStanding) []domain.HonorPlacement {
	placements := make([]domain.HonorPlacement, 0, len(ranked))
	for i, standing := range ranked {
		tier := domain.HonorTierNone
		if i < domain.HonorRankingLimit {
			tier = domain.HonorTierForIndex(i)
		}
		placements = append(placements, domain.HonorPlacement{CharID: standing.CharID, Ranking: i + 1, Points: standing.Points, Tier: tier})
	}
	return placements
}

/*
================
Rankings

The current week's ranking as the native Honor Ranking window shows it
(0xB2D0): up to 50 rows, the live place and weekly points (in the row's
graduate-count field), and the badge of the tier the last evaluation
granted (none when it granted nothing), so the badge always matches the
honor buffs the character actually carries until the next evaluation.
Rebuilt at most every rankingCacheMs, whenever an award lands and
whenever an evaluation publishes new grants.
================
*/
func (e *Engine) Rankings() []domain.TrainingCampHonorRanking {
	now := e.deps.Now()
	nowMs, weekMs := now.UnixMilli(), e.config.WeekStart(now)
	e.rankMu.Lock()
	defer e.rankMu.Unlock()
	if e.rankRows != nil && e.rankWeekMs == weekMs && nowMs-e.rankAtMs < rankingCacheMs {
		return e.rankRows
	}
	ranked := e.rankedStandings(e.deps.Store.HonorStandings(e.deps.Division, weekMs, weekMs))
	if len(ranked) > domain.HonorRankingLimit {
		ranked = ranked[:domain.HonorRankingLimit]
	}
	ids := make([]int64, len(ranked))
	for i, standing := range ranked {
		ids[i] = standing.CharID
	}
	guilds := e.deps.Store.HonorGuildNames(e.deps.Division, ids)
	rows := make([]domain.TrainingCampHonorRanking, 0, len(ranked))
	for i, standing := range ranked {
		maxLevel := max(standing.MaxLevel, standing.Level)
		rows = append(rows, domain.TrainingCampHonorRanking{
			Ranking:       uint32(i + 1),
			Rank:          e.Entitlement(standing.CharID),
			MasterCharID:  standing.CharID,
			MasterName:    standing.Name,
			Level:         standing.Level,
			MaxLevel:      maxLevel,
			GraduateCount: uint32(min(standing.Points, math.MaxUint32)),
			GuildName:     guilds[standing.CharID],
		})
	}
	e.rankRows, e.rankAtMs, e.rankWeekMs = rows, nowMs, weekMs
	return rows
}

/*
================
dropRankingCache
================
*/
func (e *Engine) dropRankingCache() {
	e.rankMu.Lock()
	e.rankRows = nil
	e.rankMu.Unlock()
}

//============================================================================

/*
================
Entitlement

The honor buff tier the last scheduled evaluation granted the character
(0: none). Lock-free.
================
*/
func (e *Engine) Entitlement(charID int64) uint8 {
	set := e.entitled.Load()
	if set == nil {
		return domain.HonorTierNone
	}
	return set.tiers[charID]
}

/*
================
EntitlementEpoch

The period of the evaluation whose grants are in force.
================
*/
func (e *Engine) EntitlementEpoch() int64 {
	set := e.entitled.Load()
	if set == nil {
		return 0
	}
	return set.epochMs
}

/*
================
EntitlementGeneration

Counts every publication of grants, a GM's re-run of the same period
included: when it moves, every online character's buffs are reconciled
once.
================
*/
func (e *Engine) EntitlementGeneration() uint64 {
	set := e.entitled.Load()
	if set == nil {
		return 0
	}
	return set.generation
}

/*
================
publish
================
*/
func (e *Engine) publish(epochMs int64, placements []domain.HonorPlacement) {
	tiers := make(map[int64]uint8, len(placements))
	for _, p := range placements {
		if p.Tier != domain.HonorTierNone {
			tiers[p.CharID] = p.Tier
		}
	}
	var generation uint64 = 1
	if previous := e.entitled.Load(); previous != nil {
		generation = previous.generation + 1
	}
	e.entitled.Store(&entitlements{epochMs: epochMs, generation: generation, tiers: tiers})
	// The badges follow the grants: the next ranking request rebuilds.
	e.dropRankingCache()
}

/*
================
Tick

The schedule's frame: catches up on any step that came due. Cheap when
nothing did (two clock comparisons). Returns the error of a step that
failed; it is retried on the next tick, and awards wait for it.
================
*/
func (e *Engine) Tick() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.catchUpLocked(e.deps.Now())
}

/*
================
catchUpLocked

First every finished honor week is archived and the current week
marked (the weekly reset), then the current evaluation period is
evaluated if it was not. After downtime that is all the missed weeks'
archives, each from the scores its own week left, and one evaluation:
only the latest period's grants are ever in force.
================
*/
func (e *Engine) catchUpLocked(now time.Time) error {
	weekMs, epochMs := e.config.WeekStart(now), e.config.EvaluationStart(now)
	if e.schedule.LastWeekMs < weekMs {
		if err := e.finalizeWeeksLocked(weekMs); err != nil {
			return err
		}
	}
	if e.schedule.LastEvaluationMs < epochMs {
		if _, err := e.evaluateLocked(epochMs, ""); err != nil {
			return err
		}
	}
	return nil
}

/*
================
finalizeWeeksLocked

Archives every week before currentWeekMs that still holds scores, each
ranked on its own, and moves the mark to currentWeekMs in the same
transaction. Scores are read where they live (the balances' WeekMs),
so the archive is right however late it runs: no award can reset a
finished week's score before this ran (Award catches up first).
================
*/
func (e *Engine) finalizeWeeksLocked(currentWeekMs int64) error {
	byWeek := map[int64][]domain.HonorStanding{}
	for _, standing := range e.deps.Store.HonorStandings(e.deps.Division, e.schedule.LastWeekMs, currentWeekMs-1) {
		byWeek[standing.WeekMs] = append(byWeek[standing.WeekMs], standing)
	}
	weeks := make(map[int64][]domain.HonorPlacement, len(byWeek))
	for weekMs, standings := range byWeek {
		weeks[weekMs] = placementsOf(e.rankedStandings(standings))
	}
	if err := e.deps.Store.SaveHonorWeekArchive(e.deps.Division, weeks, currentWeekMs); err != nil {
		return err
	}
	e.schedule.LastWeekMs = currentWeekMs
	e.dropRankingCache()
	return nil
}

/*
================
evaluateLocked

Grants the period starting at epochMs its honor buff entitlements from
the current week's ranking: the top places at or above MinPoints, tiered
as the native ranking tiers them. Stored with the period's mark in one
transaction, then published; the previous grants are revoked by being
replaced. An empty ranking grants nothing. actor names who ran it in
the audit row ("" for the schedule).
================
*/
func (e *Engine) evaluateLocked(epochMs int64, actor string) (domain.HonorEvaluationRun, error) {
	weekMs := floorTo(epochMs, mondayAnchorMs, int64(e.config.WeekDays)*msPerDay)
	ranked := e.rankedStandings(e.deps.Store.HonorStandings(e.deps.Division, weekMs, weekMs))
	if len(ranked) > domain.HonorRankingLimit {
		ranked = ranked[:domain.HonorRankingLimit]
	}
	placements := placementsOf(ranked)
	run, err := e.deps.Store.SaveHonorEvaluation(e.deps.Division,
		domain.HonorEvaluationRun{EpochMs: epochMs, AtMs: e.deps.Now().UnixMilli(), Actor: actor}, placements)
	if err != nil {
		return run, err
	}
	e.schedule.LastEvaluationMs = epochMs
	e.publish(epochMs, placements)
	return run, nil
}

/*
================
EvaluateNow

The GM's evaluation: re-runs the current period's evaluation from the
ranking as it stands (the stored period's grants are replaced), so a
test needs no twelve-hour wait. The run's audit row names gm and what
it replaced. The schedule is otherwise untouched.
================
*/
func (e *Engine) EvaluateNow(gm string) (domain.HonorEvaluationRun, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	now := e.deps.Now()
	if err := e.catchUpLocked(now); err != nil {
		return domain.HonorEvaluationRun{}, err
	}
	if strings.TrimSpace(gm) == "" {
		gm = SourceGM
	}
	return e.evaluateLocked(e.config.EvaluationStart(now), gm)
}

/*
================
Schedule

The scheduler's marks, for the GM status line and tests.
================
*/
func (e *Engine) Schedule() domain.HonorSchedule {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.schedule
}
