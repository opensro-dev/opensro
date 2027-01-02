/*
===========================================================================

engine_test.go - the Activity Honor engine against an in-memory store

Awards, duplicates, spending, the live ranking, the
scheduled evaluations, the weekly reset, downtime catch-up, restarts
and store failures, all on an injected UTC clock.

===========================================================================
*/
package honor

import (
	"errors"
	"slices"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
)

const testDivision = "global-official"

/*
================
fakeStore

The authority store's honor half in memory. A change's balances and
ledger row land together, as the real commit carries them.
================
*/
type fakeStore struct {
	chars     map[int64]*domain.Character
	balances  map[int64]domain.CharacterHonor
	ledger    []domain.HonorLedgerRow
	schedule  domain.HonorSchedule
	evals     map[int64][]domain.HonorPlacement
	archive   map[int64][]domain.HonorPlacement
	evalSaves int
	runs      []domain.HonorEvaluationRun
	fail      error
}

func newFakeStore() *fakeStore {
	return &fakeStore{chars: map[int64]*domain.Character{}, balances: map[int64]domain.CharacterHonor{}, evals: map[int64][]domain.HonorPlacement{}, archive: map[int64][]domain.HonorPlacement{}}
}

func (f *fakeStore) LoadHonorBalances(string) error { return nil }

func (f *fakeStore) HonorBalanceOf(_ string, charID int64) domain.CharacterHonor {
	return f.balances[charID]
}

func (f *fakeStore) UpdateHonor(division string, charID int64, _ string, change func(domain.CharacterHonor, string) (domain.CharacterHonor, domain.HonorLedgerRow, bool)) (domain.CharacterHonor, bool) {
	return f.UpdateHonorInDoor(division, charID, change)
}

func (f *fakeStore) UpdateHonorInDoor(division string, charID int64, change func(domain.CharacterHonor, string) (domain.CharacterHonor, domain.HonorLedgerRow, bool)) (domain.CharacterHonor, bool) {
	c := f.chars[charID]
	if c == nil || c.DeletePending {
		return domain.CharacterHonor{}, false
	}
	next, row, ok := change(f.balances[charID], c.AccountID)
	if !ok {
		return domain.CharacterHonor{}, false
	}
	row.Division, row.CharID, row.AccountID = division, charID, c.AccountID
	f.balances[charID] = next
	f.ledger = append(f.ledger, row)
	return next, true
}

func (f *fakeStore) HonorStandings(_ string, from, to int64) []domain.HonorStanding {
	var out []domain.HonorStanding
	for id, honor := range f.balances {
		c := f.chars[id]
		if c == nil || c.DeletePending || honor.Weekly <= 0 || honor.WeekMs < from || honor.WeekMs > to {
			continue
		}
		out = append(out, domain.HonorStanding{CharID: c.ID, AccountID: c.AccountID, Name: c.Name, Points: honor.Weekly, AtMs: honor.WeeklyAtMs, WeekMs: honor.WeekMs})
	}
	return out
}

func (f *fakeStore) HonorGuildNames(string, []int64) map[int64]string { return map[int64]string{} }

func (f *fakeStore) LoadHonorState(string) (domain.HonorSchedule, error) { return f.schedule, nil }

func (f *fakeStore) SaveHonorEvaluation(_ string, run domain.HonorEvaluationRun, placements []domain.HonorPlacement) (domain.HonorEvaluationRun, error) {
	if f.fail != nil {
		return run, f.fail
	}
	f.evalSaves++
	previous, rerun := f.evals[run.EpochMs]
	run.Rerun, run.Replaced, run.Placements = rerun, len(previous), len(placements)
	f.evals[run.EpochMs] = placements
	f.runs = append(f.runs, run)
	f.schedule.LastEvaluationMs = run.EpochMs
	return run, nil
}

func (f *fakeStore) LoadHonorEvaluation(_ string, epochMs int64) ([]domain.HonorPlacement, error) {
	return f.evals[epochMs], nil
}

func (f *fakeStore) SaveHonorWeekArchive(_ string, weeks map[int64][]domain.HonorPlacement, through int64) error {
	if f.fail != nil {
		return f.fail
	}
	for week, placements := range weeks {
		f.archive[week] = placements
	}
	f.schedule.LastWeekMs = through
	return nil
}

func (f *fakeStore) HonorRecentRewards(_ string, since int64) ([]domain.HonorLedgerRow, error) {
	var credits []domain.HonorLedgerRow
	for _, row := range f.ledger {
		if row.AtMs >= since && (row.WeeklyDelta > 0 || row.BalanceDelta > 0) {
			credits = append(credits, row)
		}
	}
	return credits, nil
}

func (f *fakeStore) HonorEarnedBySource(_ string, charID, fromMs, toMs int64) (map[string]int64, error) {
	out := map[string]int64{}
	for _, row := range f.ledger {
		if row.CharID == charID && row.BalanceDelta > 0 && row.AtMs >= fromMs && row.AtMs < toMs {
			out[row.Source] += row.BalanceDelta
		}
	}
	return out, nil
}

func (f *fakeStore) HonorSourceWindow(_ string, source string, charID, fromMs, toMs int64) (int64, error) {
	var total int64
	for _, row := range f.ledger {
		if row.Source == source && row.CharID == charID && row.AtMs >= fromMs && row.AtMs < toMs {
			total += row.BalanceDelta
		}
	}
	return total, nil
}

func (f *fakeStore) HonorRewardWritten(_, source, ref string, charID int64) (bool, error) {
	return slices.ContainsFunc(f.ledger, func(row domain.HonorLedgerRow) bool {
		return row.Source == source && row.Ref == ref && row.CharID == charID
	}), nil
}

func (f *fakeStore) HonorAccountSourceWindow(_ string, source, accountID string, fromMs, toMs int64) (int64, error) {
	var total int64
	for _, row := range f.ledger {
		if row.Source == source && row.AccountID == accountID && row.AtMs >= fromMs && row.AtMs < toMs {
			total += row.BalanceDelta
		}
	}
	return total, nil
}

/*
================
harness

One engine on a fake store and a settable clock.
================
*/
type harness struct {
	t      *testing.T
	store  *fakeStore
	now    time.Time
	config Config
	engine *Engine
	notes  []string
}

func newHarness(t *testing.T, start time.Time, config Config) *harness {
	h := &harness{t: t, store: newFakeStore(), now: start, config: config}
	h.reopen()
	return h
}

func (h *harness) reopen() {
	engine, err := Open(Deps{
		Division:  testDivision,
		Store:     h.store,
		Character: func(id int64) *domain.Character { return h.store.chars[id] },
		Notify:    func(_ *domain.Character, text string) { h.notes = append(h.notes, text) },
		Now:       func() time.Time { return h.now },
	}, h.config)
	if err != nil {
		h.t.Fatalf("open: %v", err)
	}
	h.engine = engine
}

func (h *harness) character(id int64, account string) *domain.Character {
	c := &domain.Character{ID: id, AccountID: account, Name: account + "-char"}
	h.store.chars[id] = c
	return c
}

func (h *harness) award(id int64, ref string, points int64) AwardResult {
	h.t.Helper()
	result, err := h.engine.Award(Award{CharacterID: id, Source: "test", Ref: ref, Points: points})
	if err != nil {
		h.t.Fatalf("award %d %s: %v", id, ref, err)
	}
	return result
}

func (h *harness) at(t time.Time) {
	h.t.Helper()
	h.now = t
	if err := h.engine.Tick(); err != nil {
		h.t.Fatalf("tick: %v", err)
	}
}

func defaultConfig() Config {
	return Config{Enabled: true, MinPoints: 1, EvaluationHours: 12, WeekDays: 7, Rewards: map[string]int64{}}
}

// wednesday is 2026-12-02 10:00 UTC; its honor week began Monday
// 2026-11-30 00:00 UTC.
var (
	wednesday   = time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	thisMonday  = time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC)
	nextMonday  = time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	thirdMonday = time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC)
)

/*
================
TestPeriodsAreUTC
================
*/
func TestPeriodsAreUTC(t *testing.T) {
	config := defaultConfig()
	if got := config.WeekStart(wednesday); got != thisMonday.UnixMilli() {
		t.Fatalf("week start = %v", time.UnixMilli(got).UTC())
	}
	if got := config.EvaluationStart(wednesday); got != time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC).UnixMilli() {
		t.Fatalf("evaluation start = %v", time.UnixMilli(got).UTC())
	}
	afternoon := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	if got := config.EvaluationStart(afternoon); got != afternoon.UnixMilli() {
		t.Fatalf("12:00 evaluation start = %v", time.UnixMilli(got).UTC())
	}
	if got := config.WeekStart(nextMonday.Add(-time.Millisecond)); got != thisMonday.UnixMilli() {
		t.Fatal("Sunday 23:59 left the week")
	}
}

/*
================
TestAwardRaisesBothCountersOnce

A credit raises the weekly score and the balance by the same points,
leaves one ledger row and a notice; the same (source, ref) again is a
duplicate that changes nothing.
================
*/
func TestAwardRaisesBothCountersOnce(t *testing.T) {
	h := newHarness(t, wednesday, defaultConfig())
	c := h.character(1, "acc1")
	result := h.award(1, "war-1", 20)
	if result.Granted != 20 || h.store.balances[c.ID].Weekly != 20 || h.store.balances[c.ID].Balance != 20 || h.store.balances[c.ID].WeekMs != thisMonday.UnixMilli() {
		t.Fatalf("after award: %+v, record %+v", result, c)
	}
	if again := h.award(1, "war-1", 20); !again.Duplicate || h.store.balances[c.ID].Balance != 20 {
		t.Fatalf("duplicate award = %+v, balance %d", again, h.store.balances[c.ID].Balance)
	}
	if len(h.store.ledger) != 1 || h.store.ledger[0].WeeklyDelta != 20 || h.store.ledger[0].BalanceAfter != 20 {
		t.Fatalf("ledger = %+v", h.store.ledger)
	}
	if len(h.notes) != 1 {
		t.Fatalf("notices = %v", h.notes)
	}
	if _, err := h.engine.Award(Award{CharacterID: 1, Source: "test", Ref: "", Points: 5}); !errors.Is(err, ErrInvalidAward) {
		t.Fatalf("award without a reference = %v", err)
	}
	if _, err := h.engine.Award(Award{CharacterID: 99, Source: "test", Ref: "x", Points: 5}); !errors.Is(err, ErrUnknownCharacter) {
		t.Fatalf("award to nobody = %v", err)
	}
}

/*
================
TestUnrankedAwardRaisesOnlyTheBalance

An Unranked award (the Devil's Spirit fold's unique kills, #5860
decision 4) credits the permanent balance and lands in the source's
window, but the weekly score — and so the ranking — never moves.
================
*/
func TestUnrankedAwardRaisesOnlyTheBalance(t *testing.T) {
	h := newHarness(t, wednesday, defaultConfig())
	c := h.character(1, "acc1")
	result, err := h.engine.Award(Award{CharacterID: 1, Source: "nasrun-unique", Ref: "unique:MOB:1:1", Points: 7, Unranked: true})
	if err != nil || result.Granted != 7 {
		t.Fatalf("unranked award = %+v, %v", result, err)
	}
	if got := h.store.balances[c.ID]; got.Balance != 7 || got.Weekly != 0 {
		t.Fatalf("after unranked award: %+v, want balance 7, weekly 0", got)
	}
	if len(h.store.ledger) != 1 || h.store.ledger[0].WeeklyDelta != 0 || h.store.ledger[0].BalanceDelta != 7 {
		t.Fatalf("ledger = %+v", h.store.ledger)
	}
	if len(h.engine.Rankings()) != 0 {
		t.Fatalf("rankings = %v, want none from an unranked source", h.engine.Rankings())
	}
	from, to := wednesday.Add(-time.Hour).UnixMilli(), wednesday.Add(time.Hour).UnixMilli()
	if total, err := h.engine.AwardedBetween("nasrun-unique", 1, from, to); err != nil || total != 7 {
		t.Fatalf("AwardedBetween = %d, %v; want 7", total, err)
	}
	if total, err := h.engine.AwardedBetween("other-source", 1, from, to); err != nil || total != 0 {
		t.Fatalf("AwardedBetween other source = %d, %v; want 0", total, err)
	}
}

/*
================
TestSpendTouchesOnlyTheBalance

A debit lowers the permanent balance and leaves its row; the weekly
score and the ranking do not move; a short balance changes nothing.
================
*/
func TestSpendTouchesOnlyTheBalance(t *testing.T) {
	h := newHarness(t, wednesday, defaultConfig())
	c := h.character(1, "acc1")
	h.award(1, "a", 50)
	before := h.engine.Rankings()
	spent := h.engine.SpendInDoor(c, 30, SourceShop, "shop-1")
	if !spent || h.store.balances[c.ID].Balance != 20 || h.store.balances[c.ID].Weekly != 50 {
		t.Fatalf("after spend: %v, %+v", spent, c)
	}
	if after := h.engine.Rankings(); len(after) != 1 || after[0].GraduateCount != before[0].GraduateCount {
		t.Fatalf("ranking moved: %+v", after)
	}
	if h.engine.SpendInDoor(c, 21, SourceShop, "shop-2") || h.store.balances[c.ID].Balance != 20 {
		t.Fatalf("a short balance was spent: %+v", c)
	}
	last := h.store.ledger[len(h.store.ledger)-1]
	if last.Source != SourceShop || last.BalanceDelta != -30 || last.WeeklyDelta != 0 || last.WeeklyAfter != 50 {
		t.Fatalf("spend row = %+v", last)
	}
}

/*
================
TestRankingOrdersThePointsLive

More points first, then the earlier gain; the minimum keeps a score
off; rows carry the points and the place's tier; the view moves with
every award, before any evaluation.
================
*/
func TestRankingOrdersThePointsLive(t *testing.T) {
	config := defaultConfig()
	config.MinPoints = 10
	h := newHarness(t, wednesday, config)
	for id := int64(1); id <= 4; id++ {
		h.character(id, "acc")
	}
	h.award(1, "a", 30)
	h.now = h.now.Add(time.Minute)
	h.award(2, "b", 40)
	h.now = h.now.Add(time.Minute)
	h.award(3, "c", 30)
	h.award(4, "d", 5)
	rows := h.engine.Rankings()
	if len(rows) != 3 || rows[0].MasterCharID != 2 || rows[1].MasterCharID != 1 || rows[2].MasterCharID != 3 {
		t.Fatalf("ranking = %+v", rows)
	}
	if rows[0].GraduateCount != 40 || rows[0].Ranking != 1 || rows[0].Rank != domain.HonorTierNone {
		t.Fatalf("first row = %+v, want place 1 with no badge before any evaluation", rows[0])
	}
	if h.engine.Entitlement(2) != domain.HonorTierNone {
		t.Fatal("a live ranking granted a buff before an evaluation")
	}
}

/*
================
TestEvaluationsChangeBuffsOnlyOnSchedule

Grants change only at the 00:00 and 12:00 UTC evaluations; a ranking
change in between shows in the ranking but not in the grants; the next
evaluation moves the tiers.
================
*/
func TestEvaluationsChangeBuffsOnlyOnSchedule(t *testing.T) {
	h := newHarness(t, wednesday, defaultConfig())
	for id := int64(1); id <= 6; id++ {
		h.character(id, "acc")
		h.award(id, "first", 100-id)
	}
	h.at(wednesday.Add(time.Hour))
	if h.engine.Entitlement(1) != domain.HonorTierNone {
		t.Fatal("grants moved between evaluations")
	}
	noon := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	h.at(noon)
	if h.engine.Entitlement(1) != domain.HonorTierKing || h.engine.Entitlement(5) != domain.HonorTierKing || h.engine.Entitlement(6) != domain.HonorTierGold {
		t.Fatalf("noon tiers: 1=%d 5=%d 6=%d", h.engine.Entitlement(1), h.engine.Entitlement(5), h.engine.Entitlement(6))
	}
	h.now = noon.Add(time.Hour)
	h.award(6, "surge", 50)
	rows := h.engine.Rankings()
	if rows[0].MasterCharID != 6 || rows[0].GraduateCount != 144 {
		t.Fatalf("the live ranking did not move: %+v", rows[0])
	}
	// The place moved at once; the badge keeps the evaluated tier.
	if rows[0].Rank != domain.HonorTierGold || rows[5].MasterCharID != 5 || rows[5].Rank != domain.HonorTierKing {
		t.Fatalf("badges between evaluations: first %+v, sixth %+v", rows[0], rows[5])
	}
	if h.engine.Entitlement(6) != domain.HonorTierGold || h.engine.Entitlement(5) != domain.HonorTierKing {
		t.Fatal("grants moved before the next evaluation")
	}
	h.at(time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC))
	if h.engine.Entitlement(6) != domain.HonorTierKing || h.engine.Entitlement(5) != domain.HonorTierGold {
		t.Fatalf("midnight tiers: 6=%d 5=%d", h.engine.Entitlement(6), h.engine.Entitlement(5))
	}
	if rows := h.engine.Rankings(); rows[0].Rank != domain.HonorTierKing || rows[5].Rank != domain.HonorTierGold {
		t.Fatalf("badges after the evaluation: first %+v, sixth %+v", rows[0], rows[5])
	}
	if last := h.store.runs[len(h.store.runs)-1]; last.Actor != "" || last.Rerun {
		t.Fatalf("a scheduled run's audit row = %+v", last)
	}
	saves := h.store.evalSaves
	h.at(time.Date(2026, 12, 3, 5, 0, 0, 0, time.UTC))
	h.at(time.Date(2026, 12, 3, 11, 59, 0, 0, time.UTC))
	if h.store.evalSaves != saves {
		t.Fatalf("an evaluation ran twice in one period: %d -> %d", saves, h.store.evalSaves)
	}

	// A GM re-run replaces the period's grants and says so.
	run, err := h.engine.EvaluateNow("GameMaster")
	if err != nil || run.Actor != "GameMaster" || !run.Rerun || run.Replaced != 6 || run.Placements != 6 {
		t.Fatalf("GM re-run = %+v, %v", run, err)
	}
}

/*
================
TestWeeklyResetArchivesAndKeepsTheBalance

Monday 00:00 UTC archives the week, the weekly score reads zero, the
grants are revoked (a ranking of zeros grants nothing), and the
permanent balance is untouched.
================
*/
func TestWeeklyResetArchivesAndKeepsTheBalance(t *testing.T) {
	h := newHarness(t, wednesday, defaultConfig())
	c := h.character(1, "acc1")
	h.character(2, "acc2")
	h.award(1, "a", 70)
	h.award(2, "b", 40)
	h.at(time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC))
	if h.engine.Entitlement(1) != domain.HonorTierKing {
		t.Fatal("no grant before the reset")
	}
	h.at(nextMonday)
	archived := h.store.archive[thisMonday.UnixMilli()]
	if len(archived) != 2 || archived[0].CharID != 1 || archived[0].Points != 70 || archived[1].Ranking != 2 {
		t.Fatalf("archive = %+v", archived)
	}
	if h.engine.Weekly(c) != 0 || h.store.balances[c.ID].Balance != 70 {
		t.Fatalf("after reset: weekly %d, balance %d", h.engine.Weekly(c), h.store.balances[c.ID].Balance)
	}
	if h.engine.Entitlement(1) != domain.HonorTierNone || len(h.engine.Rankings()) != 0 {
		t.Fatal("the reset kept a grant or a ranking row")
	}
	if got := h.award(1, "next-week", 5); got.Weekly != 5 || got.Balance != 75 {
		t.Fatalf("first award of the new week = %+v", got)
	}
}

/*
================
TestDowntimeArchivesEveryMissedWeek

A shard down across two Mondays archives the week its scores belong to
when it comes back, starts the current week, and evaluates the current
period once; nobody keeps a grant from before the downtime.
================
*/
func TestDowntimeArchivesEveryMissedWeek(t *testing.T) {
	h := newHarness(t, wednesday, defaultConfig())
	h.character(1, "acc1")
	h.award(1, "a", 90)
	h.at(time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC))

	h.now = thirdMonday.Add(36 * time.Hour)
	h.reopen()
	if archived := h.store.archive[thisMonday.UnixMilli()]; len(archived) != 1 || archived[0].Points != 90 {
		t.Fatalf("the missed week's archive = %+v", archived)
	}
	if _, kept := h.store.archive[nextMonday.UnixMilli()]; kept {
		t.Fatal("an empty week was archived with rows")
	}
	schedule := h.engine.Schedule()
	if schedule.LastWeekMs != thirdMonday.UnixMilli() || schedule.LastEvaluationMs != thirdMonday.Add(36*time.Hour).UnixMilli() {
		t.Fatalf("schedule after catch-up = %+v", schedule)
	}
	if h.engine.Entitlement(1) != domain.HonorTierNone {
		t.Fatal("a grant survived the downtime's weekly resets")
	}
}

/*
================
TestRestartRestoresGrantsAndGuard

A reopened engine serves the last evaluation's grants and still
refuses a delivered reward; a new reward pays in full (the engine sets
no earning limit).
================
*/
func TestRestartRestoresGrantsAndGuard(t *testing.T) {
	h := newHarness(t, wednesday, defaultConfig())
	h.character(1, "acc1")
	h.award(1, "a", 40)
	h.at(time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC))
	h.now = h.now.Add(time.Hour)
	h.reopen()
	if h.engine.Entitlement(1) != domain.HonorTierKing {
		t.Fatal("the grant was lost across the restart")
	}
	if got := h.award(1, "a", 40); !got.Duplicate {
		t.Fatalf("a delivered reward paid again after the restart: %+v", got)
	}
	if got := h.award(1, "b", 40); got.Granted != 40 || got.Balance != 80 {
		t.Fatalf("a new reward after the restart = %+v", got)
	}
}

/*
================
TestStoreFailureHoldsAwards

A weekly archive that cannot be written keeps the old week's scores:
awards wait (they would reset the unarchived score) and the step is
retried on the next tick.
================
*/
func TestStoreFailureHoldsAwards(t *testing.T) {
	h := newHarness(t, wednesday, defaultConfig())
	c := h.character(1, "acc1")
	h.award(1, "a", 25)
	h.store.fail = errors.New("disk full")
	h.now = nextMonday.Add(time.Hour)
	if err := h.engine.Tick(); err == nil {
		t.Fatal("a failed archive reported success")
	}
	if _, err := h.engine.Award(Award{CharacterID: 1, Source: "test", Ref: "b", Points: 5}); !errors.Is(err, ErrScheduleBehind) {
		t.Fatalf("award during a failed archive = %v", err)
	}
	// Ready answers what an award would meet (#6167: the daily quests
	// refuse their turn-in on it before the native commit).
	if err := h.engine.Ready(); !errors.Is(err, ErrScheduleBehind) {
		t.Fatalf("Ready during a failed archive = %v", err)
	}
	if h.store.balances[c.ID].Weekly != 25 || h.store.balances[c.ID].WeekMs != thisMonday.UnixMilli() {
		t.Fatalf("the unarchived score moved: %+v", c)
	}
	h.store.fail = nil
	h.at(h.now)
	if err := h.engine.Ready(); err != nil {
		t.Fatalf("Ready after recovery = %v", err)
	}
	if archived := h.store.archive[thisMonday.UnixMilli()]; len(archived) != 1 {
		t.Fatalf("archive after recovery = %+v", archived)
	}
	if got := h.award(1, "b", 5); got.Weekly != 5 || got.Balance != 30 {
		t.Fatalf("award after recovery = %+v", got)
	}
}

/*
================
TestConfigFromEnv
================
*/
func TestConfigFromEnv(t *testing.T) {
	env := func(values map[string]string) func(string) string {
		return func(name string) string { return values[name] }
	}
	off, err := ConfigFromEnv(env(nil))
	if err != nil || off.Enabled {
		t.Fatalf("unset = %+v, %v", off, err)
	}
	if zero, _ := ConfigFromEnv(env(map[string]string{EnvEnabled: "0"})); zero.Enabled {
		t.Fatal("SRO_ACTIVITY_HONOR=0 turned activity on")
	}
	on, err := ConfigFromEnv(env(map[string]string{EnvEnabled: "1", EnvRewards: "Fortress=100, caravan=50"}))
	if err != nil || !on.Enabled || on.EvaluationHours != 12 || on.WeekDays != 7 || on.MinPoints != 1 {
		t.Fatalf("defaults = %+v, %v", on, err)
	}
	if on.RewardFor("Fortress") != 100 || on.RewardFor("caravan") != 50 || on.RewardFor("dungeon") != 0 {
		t.Fatalf("rewards = %+v", on)
	}
	for _, bad := range []map[string]string{
		{EnvEnabled: "on", EnvEvaluationHours: "5"},
		{EnvEnabled: "on", EnvWeekDays: "0"},
		{EnvEnabled: "on", EnvMinPoints: "x"},
		{EnvEnabled: "on", EnvRewards: "fortress"},
	} {
		if _, err := ConfigFromEnv(env(bad)); err == nil {
			t.Fatalf("%v was accepted", bad)
		}
	}
}
