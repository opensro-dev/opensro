/*
===========================================================================

earncaps_test.go - the daily earning caps and the unranked sources

Port-only, custom (wave 1, slice 2): a source stops at its own cap and
every source at the total, both over the 04:00 UTC honor day; the
achievement keys and the staff's grants never fill the total; empty
caps change nothing; the fixed unranked sources never reach the weekly
score.

===========================================================================
*/
package honor

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
)

// The test's numbers: the spec's proposed styria and total caps.
const (
	capTestStyria = 18
	capTestTotal  = 40
	capTestChar   = 7
	// What a status line shows (wire.StatusNotificationFrame).
	capTestLineMax = 100
)

// capDayLate is 03:59 UTC on Thursday: still Wednesday's honor day, which
// began at 04:00 UTC on Wednesday.
var capDayLate = time.Date(2026, 12, 3, 3, 59, 0, 0, time.UTC)

/*
================
capConfig
================
*/
func capConfig(caps map[string]int64) Config {
	config := defaultConfig()
	config.Caps = caps
	return config
}

/*
================
earn

One award of source through the engine, failing the test on an error.
================
*/
func (h *harness) earn(source, ref string, points int64) AwardResult {
	h.t.Helper()
	result, err := h.engine.Award(Award{CharacterID: capTestChar, Source: source, Ref: ref, Points: points})
	if err != nil {
		h.t.Fatalf("award %s %s: %v", source, ref, err)
	}
	return result
}

/*
================
TestSourceCapCutsAndStopsAnAward
================
*/
func TestSourceCapCutsAndStopsAnAward(t *testing.T) {
	h := newHarness(t, wednesday, capConfig(map[string]int64{SourceStyria: capTestStyria}))
	h.character(capTestChar, "acct")
	if r := h.earn(SourceStyria, "m1", 12); r.Granted != 12 || r.Capped {
		t.Fatalf("first match = %+v", r)
	}
	if r := h.earn(SourceStyria, "m2", 12); r.Granted != capTestStyria-12 || !r.Capped {
		t.Fatalf("second match = %+v, want cut to %d", r, capTestStyria-12)
	}
	if r := h.earn(SourceStyria, "m3", 6); r.Granted != 0 || !r.Capped {
		t.Fatalf("third match = %+v, want refused", r)
	}
	// Another source has no cap of its own and no total is set.
	if r := h.earn(SourceBattleArena, "a1", 5); r.Granted != 5 || r.Capped {
		t.Fatalf("uncapped source = %+v", r)
	}
	// The cap restarts at 04:00 UTC, not at midnight.
	h.now = capDayLate
	if r := h.earn(SourceStyria, "m4", 6); r.Granted != 0 {
		t.Fatalf("03:59 match = %+v, still the same honor day", r)
	}
	h.now = capDayLate.Add(time.Minute)
	if r := h.earn(SourceStyria, "m5", 6); r.Granted != 6 {
		t.Fatalf("04:00 match = %+v, a new honor day", r)
	}
}

/*
================
TestTotalCapSpansSourcesButNotAchievementsOrStaff
================
*/
func TestTotalCapSpansSourcesButNotAchievementsOrStaff(t *testing.T) {
	h := newHarness(t, wednesday, capConfig(map[string]int64{CapTotal: capTestTotal}))
	h.character(capTestChar, "acct")
	h.earn(SourceStyria, "m1", 30)
	if r := h.earn(SourceAchievementPrefix+"4", "ach", 25); r.Granted != 25 || r.Capped {
		t.Fatalf("achievement = %+v, never capped by the total", r)
	}
	if r := h.earn(SourceGM, "staff", 50); r.Granted != 50 || r.Capped {
		t.Fatalf("staff grant = %+v, never capped", r)
	}
	if r := h.earn(SourceCTF, "c1", 15); r.Granted != capTestTotal-30 || !r.Capped {
		t.Fatalf("ctf = %+v, want cut to %d", r, capTestTotal-30)
	}
	if r := h.earn(SourceAttendance, "d1", 2); r.Granted != 0 || !r.Capped {
		t.Fatalf("attendance past the total = %+v", r)
	}
}

/*
================
TestReachedCapTellsThePlayer

The line names the limit that cut the award: the activity's own, or the
overall one when nothing else pays either. An award that fits says how far
the day is, unless it does not count toward the day.
================
*/
func TestReachedCapTellsThePlayer(t *testing.T) {
	h := newHarness(t, wednesday, capConfig(map[string]int64{SourceSurvivalArena: 20, CapTotal: capTestTotal}))
	h.character(capTestChar, "acct")
	steps := []struct {
		source, ref string
		points      int64
		want        string
	}{
		{SourceSurvivalArena, "run-1", 20, "You earned 20 Activity Honor Points. This week: 20, balance: 20. Today: 20 of 40."},
		{SourceSurvivalArena, "run-2", 20, "No Activity Honor: this activity's daily limit of 20 is reached. It resets at 04:00 UTC."},
		{SourceNasrunUnique, "kill-1", 13, "You earned 13 Activity Honor Points. This week: 20, balance: 33. Today: 33 of 40."},
		{SourceNasrunUnique, "kill-2", 10, "You earned 7 Activity Honor Points. This week: 20, balance: 40. Daily limit reached."},
		{SourceSurvivalArena, "run-3", 20, "No Activity Honor: today's limit of 40 is reached. It resets at 04:00 UTC."},
		{SourceGM, "gift", 5, "You earned 5 Activity Honor Points. This week: 25, balance: 45."},
	}
	for i, step := range steps {
		h.earn(step.source, step.ref, step.points)
		if len(h.notes) != i+1 || h.notes[i] != step.want {
			t.Fatalf("%s: lines = %q, want one more: %q", step.ref, h.notes, step.want)
		}
	}
	for _, note := range h.notes {
		if len(note) > capTestLineMax {
			t.Fatalf("%q is cut on screen after %d characters", note, capTestLineMax)
		}
	}
	// The same reward again is no news.
	h.earn(SourceSurvivalArena, "run-1", 20)
	if len(h.notes) != len(steps) {
		t.Fatalf("a repeated award told the player again: %q", h.notes)
	}
}

/*
================
TestWideAwardLineLeavesTodayOut

Numbers too wide for one status line cost the line its day, never its end.
================
*/
func TestWideAwardLineLeavesTodayOut(t *testing.T) {
	const million10 = 10_000_000
	h := newHarness(t, wednesday, capConfig(map[string]int64{CapTotal: million10}))
	h.character(capTestChar, "acct")
	h.earn(SourceStyria, "m1", million10)
	want := "You earned 10000000 Activity Honor Points. This week: 10000000, balance: 10000000."
	if len(h.notes) != 1 || h.notes[0] != want {
		t.Fatalf("lines = %q, want %q", h.notes, want)
	}
}

/*
================
TestTodayCountsWhatTheLimitCounts

The day a player reads is the one the limit cuts by: without achievements
and staff gifts, with the time to the next 04:00 UTC, and empty again after
it.
================
*/
func TestTodayCountsWhatTheLimitCounts(t *testing.T) {
	h := newHarness(t, wednesday, capConfig(map[string]int64{CapTotal: capTestTotal}))
	c := h.character(capTestChar, "acct")
	h.earn(SourceStyria, "m1", 30)
	h.earn(SourceAchievementPrefix+"4", "ach", 25)
	h.earn(SourceGM, "staff", 50)
	_, next := EarnDayWindow(wednesday.UnixMilli())
	resetIn := time.UnixMilli(next).Sub(wednesday)
	if got, ok := h.engine.Today(c); !ok || got != (Today{Earned: 30, Limit: capTestTotal, Limited: true, ResetIn: resetIn}) {
		t.Fatalf("today = %+v (%v)", got, ok)
	}
	h.now = time.UnixMilli(next)
	if got, _ := h.engine.Today(c); got.Earned != 0 || got.ResetIn != 24*time.Hour {
		t.Fatalf("the next day starts at %+v", got)
	}
	for _, limited := range []bool{true, false} {
		caps := map[string]int64{}
		if limited {
			caps[CapTotal] = 0
		}
		other := newHarness(t, wednesday, capConfig(caps))
		if got, ok := other.engine.Today(other.character(capTestChar, "acct")); !ok || got.Limited != limited || got.Limit != 0 {
			t.Fatalf("limited %v reads %+v (%v)", limited, got, ok)
		}
	}
	if _, ok := h.engine.Today(nil); ok {
		t.Fatal("nobody has an honor day")
	}
}

/*
================
TestEmptyCapsChangeNothing
================
*/
func TestEmptyCapsChangeNothing(t *testing.T) {
	h := newHarness(t, wednesday, defaultConfig())
	h.character(capTestChar, "acct")
	for i, ref := range []string{"m1", "m2", "m3"} {
		if r := h.earn(SourceStyria, ref, 30); r.Granted != 30 || r.Capped {
			t.Fatalf("award %d = %+v with no caps", i, r)
		}
	}
}

/*
================
TestFixedUnrankedSourcesSkipTheWeeklyScore

The unranked sources are code: an award of one never moves the weekly
score, even when its caller forgot the flag; a ranked source does.
================
*/
func TestFixedUnrankedSourcesSkipTheWeeklyScore(t *testing.T) {
	h := newHarness(t, wednesday, defaultConfig())
	h.character(capTestChar, "acct")
	for _, source := range []string{SourceNasrunUnique, SourceFortressHolder, SourceAchievementPrefix + "1", SourceServerMission} {
		r := h.earn(source, "x", 5)
		if r.Granted != 5 || r.Weekly != 0 {
			t.Fatalf("%s = %+v, want balance only", source, r)
		}
	}
	if r := h.earn(SourceFortressParticipant, "x", 8); r.Weekly != 8 || r.Balance != 28 {
		t.Fatalf("fortress participant = %+v, want ranked", r)
	}
	// An Enraged unique's ranks compete for their honor (owner,
	// 2026-12-22): it reaches the weekly ranking.
	if r := h.earn(SourceEnragedUnique, "y", 4); r.Weekly != 12 || r.Balance != 32 {
		t.Fatalf("enraged unique = %+v, want ranked", r)
	}
}

/*
================
TestCapsSettingParses
================
*/
func TestCapsSettingParses(t *testing.T) {
	env := map[string]string{EnvEnabled: "on", EnvCaps: "Styria=18, total=40"}
	config, err := ConfigFromEnv(func(k string) string { return env[k] })
	if err != nil {
		t.Fatal(err)
	}
	if got, ok := config.CapFor(SourceStyria); !ok || got != capTestStyria {
		t.Fatalf("styria cap = %d, %v", got, ok)
	}
	if got, ok := config.CapFor(CapTotal); !ok || got != capTestTotal {
		t.Fatalf("total cap = %d, %v", got, ok)
	}
	env[EnvCaps] = "styria"
	if _, err := ConfigFromEnv(func(k string) string { return env[k] }); err == nil {
		t.Fatal("a malformed caps setting was accepted")
	}
}

/*
================
TestUncappedAwardSkipsTotalCap

Port-only, custom (#6167): a daily quest row with honorCapped false pays
past the overall cap; the same award without the exemption is refused.
================
*/
func TestUncappedAwardSkipsTotalCap(t *testing.T) {
	h := newHarness(t, wednesday, capConfig(map[string]int64{CapTotal: capTestTotal}))
	h.character(capTestChar, "acct")
	h.earn(SourceAttendance, "d1", capTestTotal)
	free, err := h.engine.Award(Award{CharacterID: capTestChar, Source: SourceDailyQuestUncapped, Ref: "q:20261210", Points: 20})
	if err != nil || free.Granted != 20 || free.Capped {
		t.Fatalf("uncapped daily = %+v, %v; want 20 past the total", free, err)
	}
	if r := h.earn(SourceDailyQuest, "q2:20261210", 20); r.Granted != 0 || !r.Capped {
		t.Fatalf("capped daily = %+v, want refused by the total", r)
	}
}

/*
================
TestUncappedAwardKeepsSourceCap

The exemption is from the overall cap only: the uncapped source's own
cap, when set, still cuts the award.
================
*/
func TestUncappedAwardKeepsSourceCap(t *testing.T) {
	h := newHarness(t, wednesday, capConfig(map[string]int64{SourceDailyQuestUncapped: 5}))
	h.character(capTestChar, "acct")
	r, err := h.engine.Award(Award{CharacterID: capTestChar, Source: SourceDailyQuestUncapped, Ref: "q:20261210", Points: 20})
	if err != nil || r.Granted != 5 || !r.Capped {
		t.Fatalf("uncapped daily under its source cap = %+v, %v; want 5", r, err)
	}
}

/*
================
TestUncappedAwardLeavesTotalRoom

An award outside the overall cap does not fill it: every other
activity keeps the whole room (#6167 review).
================
*/
func TestUncappedAwardLeavesTotalRoom(t *testing.T) {
	h := newHarness(t, wednesday, capConfig(map[string]int64{CapTotal: capTestTotal}))
	h.character(capTestChar, "acct")
	free, err := h.engine.Award(Award{CharacterID: capTestChar, Source: SourceDailyQuestUncapped, Ref: "q:20261210", Points: 60})
	if err != nil || free.Granted != 60 {
		t.Fatalf("uncapped daily = %+v, %v; want 60", free, err)
	}
	if r := h.earn(SourceAttendance, "d1", capTestTotal); r.Granted != capTestTotal || r.Capped {
		t.Fatalf("attendance after an uncapped daily = %+v, want the whole %d", r, capTestTotal)
	}
}

/*
================
TestDeliveryRoomFollowsTheCaps
================
*/
func TestDeliveryRoomFollowsTheCaps(t *testing.T) {
	h := newHarness(t, wednesday, capConfig(map[string]int64{SourceDelivery: 10, CapTotal: 25}))
	trader := h.character(capTestChar, "acct")
	room := func(want uint64) {
		t.Helper()
		if got, err := h.engine.DeliveryRoom(trader); err != nil || got != want {
			t.Fatalf("room = %d, %v, want %d", got, err, want)
		}
	}
	room(10)
	if !h.engine.CreditDeliveryInDoor(trader, domain.DeliveryResult{Honor: 7, Serial: 7}) {
		t.Fatal("delivery refused")
	}
	room(3)
	h.earn(SourceStyria, "m1", 17)
	room(1)
	h.now = h.now.Add(24 * time.Hour)
	room(10)
}

/*
================
TestWeekLimitOutlastsTheDay

An award with a weekly limit stops at it, says so in one readable line,
and pays again from Monday 00:00 UTC. The day's own limit still counts.
================
*/
func TestWeekLimitOutlastsTheDay(t *testing.T) {
	const weekLimit = 15
	h := newHarness(t, wednesday, capConfig(map[string]int64{CapTotal: capTestTotal}))
	h.character(capTestChar, "acct")
	pay := func(ref string) AwardResult {
		t.Helper()
		result, err := h.engine.Award(Award{CharacterID: capTestChar, Source: SourceAcademy, Ref: ref, Points: 5, WeekLimit: weekLimit, Once: true})
		if err != nil {
			t.Fatalf("award %s: %v", ref, err)
		}
		return result
	}
	// Three points of room are too few for a reward paid whole or not at all.
	h.earn(SourceStyria, "m0", capTestTotal-3)
	if r := pay("student:1"); r.Granted != 0 || !r.Capped {
		t.Fatalf("a student with 3 points of room = %+v, want nothing", r)
	}
	h.now = h.now.AddDate(0, 0, 1)
	h.earn(SourceStyria, "m1", capTestTotal-5)
	if r := pay("student:1"); r.Granted != 5 || r.Weekly != 2*capTestTotal-8 {
		t.Fatalf("first student = %+v, want 5 and no weekly score", r)
	}
	if r := pay("student:2"); r.Granted != 0 {
		t.Fatalf("a student past the day's limit = %+v, want nothing", r)
	}
	h.now = h.now.AddDate(0, 0, 1)
	for _, ref := range []string{"student:2", "student:3"} {
		if r := pay(ref); r.Granted != 5 {
			t.Fatalf("%s the next day = %+v, want 5", ref, r)
		}
	}
	if r := pay("student:4"); r.Granted != 0 || !r.Capped {
		t.Fatalf("a fourth student in the week = %+v, want nothing", r)
	}
	want := "No Activity Honor: this activity's weekly limit of 15 is reached. It resets on Monday, 00:00 UTC."
	if last := h.notes[len(h.notes)-1]; last != want || len(last) > capTestLineMax {
		t.Fatalf("line = %q (%d characters), want %q", last, len(last), want)
	}
	h.now = time.Date(2026, 12, 7, 0, 1, 0, 0, time.UTC)
	if r := pay("student:4"); r.Granted != 5 {
		t.Fatalf("the fourth student on Monday = %+v, want 5", r)
	}
	// The engine forgets ordinary rewards after dedupeRetention; this one
	// stays paid for good.
	h.now = h.now.AddDate(0, 0, 40)
	if r := pay("student:1"); !r.Duplicate {
		t.Fatalf("the first student 40 days later = %+v, want a duplicate", r)
	}
}
