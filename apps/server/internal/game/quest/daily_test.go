/*
===========================================================================

daily_test.go - the calendar-day reset and the shared day stamps

A daily quest completed today refuses a second run today and offers
again on the next real day; a quest without the daily flag never
comes back. The game-day supply stamp the instance programmes share
spends and reads through the same owner (daily.go).

===========================================================================
*/
package quest

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/calendar"
)

// Two packed real days (daily.go's YYYYMMDD) and the daily definition
// the reset reads: an achievement limit of 1 per day.
const (
	dailyTestDayOne = 20261203
	dailyTestDayTwo = 20261204
)

func dailyTestRuntime(day *uint32) *Runtime {
	return &Runtime{
		DailyNow:    func() uint32 { return *day },
		CalendarNow: func() calendar.Value { return calendar.Value{Day: 7} },
	}
}

func dailyTestDef() *Definition {
	return &Definition{
		QuestSpec: QuestSpec{
			Codename: "QNO_DAILY_TEST", MaxCompletions: 1,
			DailyReset: true, CountLimitSymbol: "SN_TALK_DAILY_LIMIT",
		},
		RefID: 4242,
	}
}

/*
================
TestDailyQuestResetsOnNewRealDay
================
*/
func TestDailyQuestResetsOnNewRealDay(t *testing.T) {
	day := uint32(dailyTestDayOne)
	rt := dailyTestRuntime(&day)
	def := dailyTestDef()
	c := &enterworld.Character{}

	if !rt.canAcceptAgain(c, def) {
		t.Fatal("fresh character cannot take the daily quest")
	}
	rt.recordDailyCompletion(c, def)
	c.CompletedQuestIds = append(c.CompletedQuestIds, def.RefID)
	if c.QuestCompletionCounts[def.RefID] != 1 || c.DailyCompletionDays[def.RefID] != dailyTestDayOne {
		t.Fatalf("after completion count/stamp = %d/%d, want 1/%d",
			c.QuestCompletionCounts[def.RefID], c.DailyCompletionDays[def.RefID], dailyTestDayOne)
	}
	if rt.canAcceptAgain(c, def) {
		t.Fatal("daily quest offered again on the same day")
	}
	if !rt.dailySpentToday(c, def) {
		t.Fatal("daily quest not spent on its completion day")
	}

	day = dailyTestDayTwo
	if !rt.canAcceptAgain(c, def) {
		t.Fatal("daily quest not offered on the next real day")
	}
	if rt.dailySpentToday(c, def) {
		t.Fatal("daily quest still spent on the next real day")
	}
	rt.recordDailyCompletion(c, def)
	if c.QuestCompletionCounts[def.RefID] != 1 || c.DailyCompletionDays[def.RefID] != dailyTestDayTwo {
		t.Fatalf("after the new day's completion count/stamp = %d/%d, want 1/%d",
			c.QuestCompletionCounts[def.RefID], c.DailyCompletionDays[def.RefID], dailyTestDayTwo)
	}
	if rt.canAcceptAgain(c, def) {
		t.Fatal("daily quest offered twice on the new day")
	}
}

/*
================
TestDailyResetCoversLegacyCompletion

A completion recorded before daily stamps existed (a count and a
completed row, no day) reads as a past day: the reset is due.
================
*/
func TestDailyResetCoversLegacyCompletion(t *testing.T) {
	day := uint32(dailyTestDayOne)
	rt := dailyTestRuntime(&day)
	def := dailyTestDef()
	c := &enterworld.Character{
		CompletedQuestIds:     []uint32{def.RefID},
		QuestCompletionCounts: map[uint32]uint32{def.RefID: 1},
	}
	if !rt.canAcceptAgain(c, def) {
		t.Fatal("legacy once-only completion never resets")
	}
}

/*
================
TestNonDailyQuestNeverResets
================
*/
func TestNonDailyQuestNeverResets(t *testing.T) {
	day := uint32(dailyTestDayOne)
	rt := dailyTestRuntime(&day)
	def := dailyTestDef()
	def.DailyReset = false
	c := &enterworld.Character{}
	recordCompletion(c, def.RefID)
	c.CompletedQuestIds = append(c.CompletedQuestIds, def.RefID)

	day = dailyTestDayTwo
	if rt.canAcceptAgain(c, def) {
		t.Fatal("once-only quest offered again on a later day")
	}
	if rt.dailySpentToday(c, def) {
		t.Fatal("once-only quest reads as a spent daily")
	}
}

/*
================
TestDailySupplyStampOwner

The game-day stamp the programmes share: unstamped reads unspent,
stamped reads spent on the same game day only.
================
*/
func TestDailySupplyStampOwner(t *testing.T) {
	rt := dailyTestRuntime(new(uint32))
	c := &enterworld.Character{}
	if rt.supplyDaySpent(c, 4242) {
		t.Fatal("unstamped allowance reads spent")
	}
	rt.stampSupplyDay(c, 4242)
	if !rt.supplyDaySpent(c, 4242) {
		t.Fatal("stamped allowance does not read spent")
	}
	rt.CalendarNow = func() calendar.Value { return calendar.Value{Day: 8} }
	if rt.supplyDaySpent(c, 4242) {
		t.Fatal("allowance still spent on the next game day")
	}
}
