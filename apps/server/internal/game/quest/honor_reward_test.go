/*
===========================================================================

honor_reward_test.go - a daily quest's Activity Honor at the turn-in (#6167)

The honor is paid once per completion, after the native rewards commit;
never for a turn-in the objective or the native commit refuses (a
level-capped character cannot farm it, a retry across midnight pays it
once); a schedule that is behind refuses the turn-in before anything
pays; a final refusal or Activity Honor off still pays EXP and skill
points; a row outside the overall cap pays under its own source.

===========================================================================
*/
package quest

import (
	"errors"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
fakeAwarder

Records every award; refuses with the queued errors first; answers a
repeated (source, ref) as the engine's duplicate guard does.
================
*/
type fakeAwarder struct {
	readyErrs []error
	errs      []error
	awards    []honor.Award
	granted   int64
	seen      map[string]bool
}

func (f *fakeAwarder) Ready() error {
	if len(f.readyErrs) == 0 {
		return nil
	}
	err := f.readyErrs[0]
	f.readyErrs = f.readyErrs[1:]
	return err
}

func (f *fakeAwarder) Award(a honor.Award) (honor.AwardResult, error) {
	f.awards = append(f.awards, a)
	if len(f.errs) > 0 {
		err := f.errs[0]
		f.errs = f.errs[1:]
		return honor.AwardResult{}, err
	}
	if f.seen == nil {
		f.seen = map[string]bool{}
	}
	if f.seen[a.Source+"|"+a.Ref] {
		return honor.AwardResult{Duplicate: true}, nil
	}
	f.seen[a.Source+"|"+a.Ref] = true
	f.granted += a.Points
	return honor.AwardResult{Granted: a.Points}, nil
}

/*
================
honorTurnIn

A runtime and a hunter holding the mock daily with n kills; exp and sp
count the native payments.
================
*/
type honorTurnIn struct {
	rt     *Runtime
	hunter *enterworld.Character
	exp    int64
	sp     int64
	spOK   bool
}

func newHonorTurnIn(t *testing.T, kills int, awarder HonorAwarder) *honorTurnIn {
	t.Helper()
	h := &honorTurnIn{rt: dailyQuestRuntime(t), hunter: questCharacter(), spOK: true}
	h.rt.ApplyExperience = func(_ *enterworld.Character, exp, _ int64, _ uint32) ([]wire.Frame, bool) {
		h.exp += exp
		return nil, true
	}
	h.rt.ApplySkillPoints = func(_ *enterworld.Character, sp int64) ([]wire.Frame, bool) {
		if !h.spOK {
			return nil, false
		}
		h.sp += sp
		return nil, true
	}
	h.rt.HonorAwards = awarder
	if _, err := h.rt.StartQuest(h.hunter, dailyMockCode); err != nil {
		t.Fatalf("start: %v", err)
	}
	huntMangyangs(h.rt, h.hunter, kills)
	return h
}

func (h *honorTurnIn) turnIn() error {
	_, err := h.rt.CompleteNpcQuest(h.hunter, dailyMockCode)
	return err
}

/*
================
TestDailyHonorPaidOnTurnIn
================
*/
func TestDailyHonorPaidOnTurnIn(t *testing.T) {
	awarder := &fakeAwarder{}
	h := newHonorTurnIn(t, dailyMockKills, awarder)
	if err := h.turnIn(); err != nil {
		t.Fatal(err)
	}
	if len(awarder.awards) != 1 {
		t.Fatalf("awards = %+v, want one", awarder.awards)
	}
	a := awarder.awards[0]
	if a.CharacterID != int64(h.hunter.ID) || a.Source != honor.SourceDailyQuest || a.Ref != "QSP_PORT_DAILY_CH_MANGNYANG:20261203" || a.Points != 20 || a.Unranked {
		t.Fatalf("award = %+v", a)
	}
	if h.exp != 20000 || h.sp != 100 {
		t.Fatalf("native rewards = exp %d sp %d", h.exp, h.sp)
	}
}

/*
================
TestDailyHonorNotPaidBeforeObjective

A turn-in the objective refuses pays no honor.
================
*/
func TestDailyHonorNotPaidBeforeObjective(t *testing.T) {
	awarder := &fakeAwarder{}
	h := newHonorTurnIn(t, dailyMockKills-2, awarder)
	if err := h.turnIn(); err == nil {
		t.Fatal("an unfinished daily turned in")
	}
	if len(awarder.awards) != 0 {
		t.Fatalf("honor paid for an unfinished daily: %+v", awarder.awards)
	}
}

/*
================
TestDailyHonorOffPaysNativeOnly
================
*/
func TestDailyHonorOffPaysNativeOnly(t *testing.T) {
	h := newHonorTurnIn(t, dailyMockKills, nil)
	if err := h.turnIn(); err != nil {
		t.Fatalf("turn-in with Activity Honor off: %v", err)
	}
	if h.exp != 20000 || h.sp != 100 {
		t.Fatalf("native rewards = exp %d sp %d", h.exp, h.sp)
	}
}

/*
================
TestDailyHonorScheduleBehindRefusesTurnIn

Review focus 1: the turn-in is refused, the quest stays under way and
complete, and the retry pays everything once.
================
*/
func TestDailyHonorScheduleBehindRefusesTurnIn(t *testing.T) {
	awarder := &fakeAwarder{readyErrs: []error{honor.ErrScheduleBehind}}
	h := newHonorTurnIn(t, dailyMockKills, awarder)
	if err := h.turnIn(); !errors.Is(err, honor.ErrScheduleBehind) {
		t.Fatalf("turn-in = %v, want the schedule refusal", err)
	}
	if activeQuestIndex(h.hunter, dailyMockID) < 0 || h.exp != 0 || len(awarder.awards) != 0 {
		t.Fatalf("refused turn-in changed the quest (active %v, exp %d)", activeQuestIndex(h.hunter, dailyMockID) >= 0, h.exp)
	}
	if err := h.turnIn(); err != nil {
		t.Fatalf("retry: %v", err)
	}
	if awarder.granted != 20 || h.exp != 20000 || h.sp != 100 {
		t.Fatalf("after retry honor %d exp %d sp %d", awarder.granted, h.exp, h.sp)
	}
}

/*
================
TestDailyHonorFinalRefusalStillPaysNative
================
*/
func TestDailyHonorFinalRefusalStillPaysNative(t *testing.T) {
	awarder := &fakeAwarder{errs: []error{honor.ErrAwardRefused}}
	h := newHonorTurnIn(t, dailyMockKills, awarder)
	if err := h.turnIn(); err != nil {
		t.Fatalf("turn-in after a final honor refusal: %v", err)
	}
	if h.exp != 20000 || h.sp != 100 {
		t.Fatalf("native rewards = exp %d sp %d", h.exp, h.sp)
	}
}

/*
================
TestDailyHonorNotPaidWhenCommitRefused

Review focus 2 (#6167 review): the native commit refuses (the skill
points, as a level-capped bar refuses the EXP): no honor; the retry
that commits pays it once.
================
*/
func TestDailyHonorNotPaidWhenCommitRefused(t *testing.T) {
	awarder := &fakeAwarder{}
	h := newHonorTurnIn(t, dailyMockKills, awarder)
	h.spOK = false
	for range 3 {
		if err := h.turnIn(); err == nil {
			t.Fatal("turn-in passed with the skill points refused")
		}
	}
	if len(awarder.awards) != 0 {
		t.Fatalf("honor paid for a refused turn-in: %+v", awarder.awards)
	}
	h.spOK = true
	if err := h.turnIn(); err != nil {
		t.Fatalf("retry: %v", err)
	}
	if len(awarder.awards) != 1 || awarder.granted != 20 || h.sp != 100 {
		t.Fatalf("awards %+v granted %d sp %d, want one award", awarder.awards, awarder.granted, h.sp)
	}
}

/*
================
TestDailyHonorRetryAcrossMidnightPaysOnce

A turn-in refused before midnight and retried after it pays the honor
once, under the day the completion is stamped with.
================
*/
func TestDailyHonorRetryAcrossMidnightPaysOnce(t *testing.T) {
	awarder := &fakeAwarder{}
	h := newHonorTurnIn(t, dailyMockKills, awarder)
	h.spOK = false
	if err := h.turnIn(); err == nil {
		t.Fatal("turn-in passed with the skill points refused")
	}
	h.rt.DailyNow = func() uint32 { return dailyTestDayOne + 1 }
	h.spOK = true
	if err := h.turnIn(); err != nil {
		t.Fatalf("retry after midnight: %v", err)
	}
	if len(awarder.awards) != 1 || awarder.awards[0].Ref != questHonorRef(&Definition{QuestSpec: QuestSpec{Codename: dailyMockCode}}, dailyTestDayOne+1) {
		t.Fatalf("awards = %+v, want one under the completion day", awarder.awards)
	}
}

/*
================
TestDailyHonorAwardSources

A row inside the overall cap pays under daily-quest; one outside it
(honorCapped false) under daily-quest-uncapped; honorRanked false is
unranked.
================
*/
func TestDailyHonorAwardSources(t *testing.T) {
	def := &Definition{QuestSpec: QuestSpec{Codename: "Q", RewardHonor: 7}}
	c := &enterworld.Character{}
	c.ID = 9
	if a := questHonorAward(c, def, 20261210); a.Source != honor.SourceDailyQuest || a.Ref != "Q:20261210" || a.Points != 7 || a.CharacterID != 9 || a.Unranked {
		t.Fatalf("capped ranked award = %+v", a)
	}
	def.RewardHonorUncapped, def.RewardHonorUnranked = true, true
	if a := questHonorAward(c, def, 20261210); a.Source != honor.SourceDailyQuestUncapped || !a.Unranked {
		t.Fatalf("uncapped unranked award = %+v", a)
	}
}

/*
================
TestHonorRewardOnlyOnUnstagedDailies

The honor's reference is per real day: a quest without the daily reset,
or a staged one, may not carry it.
================
*/
func TestHonorRewardOnlyOnUnstagedDailies(t *testing.T) {
	if err := validateHonorReward(QuestSpec{Codename: "Q", RewardHonor: 1}); err == nil {
		t.Fatal("a non-daily honor reward was accepted")
	}
	if err := validateHonorReward(QuestSpec{Codename: "Q", RewardHonor: 1, DailyReset: true, Stages: []QuestStage{{}}}); err == nil {
		t.Fatal("a staged honor reward was accepted")
	}
	if err := validateHonorReward(QuestSpec{Codename: "Q", RewardHonor: 1, DailyReset: true}); err != nil {
		t.Fatalf("a daily honor reward was refused: %v", err)
	}
}
