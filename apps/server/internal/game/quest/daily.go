/*
===========================================================================

daily.go - the one owner of per-day quest allowances and daily resets

Two day clocks stand side by side here. The game calendar
(calendar.Current) stamps the quest-supply allowances: the entry and
grant rows that come back "tomorrow" in game time. Real-time quests -
the script's LuaSetRealTime, projected as QuestSpec.DailyReset - read
the server's real calendar instead: the reference server's start-
condition check compares the stored completion date (month and
day-of-month, in local time) with today's, and on a new day writes the
quest's completion count back to 0 at the first offer. Nothing resets
on a timer and nothing carries an hour offset.

The daily reset here is the same shape: an offer or acceptance read
sees a count of 0 once the completion day is not today, and the
completion that follows stamps the new day. A quest still active at
midnight is untouched, as the native check only resets a quest
standing completed.

===========================================================================
*/
package quest

import (
	"time"

	"opensro.online/server/internal/game/enterworld"
)

// A real calendar date packed as YYYYMMDD: the year rides the ten-
// thousands, the month the hundreds. Only equality is ever tested.
const (
	dailyDateYearFactor  = 10000
	dailyDateMonthFactor = 100
)

/*
================
realToday

The server's real calendar day, packed as a daily date.
================
*/
func realToday() uint32 {
	year, month, day := time.Now().Date()
	return uint32(year)*dailyDateYearFactor + uint32(month)*dailyDateMonthFactor + uint32(day)
}

/*
================
dailyToday

The real calendar day the daily reset reads (Runtime.DailyNow in
production, a fixed day in tests).
================
*/
func (rt *Runtime) dailyToday() uint32 {
	if rt.DailyNow != nil {
		return rt.DailyNow()
	}
	return realToday()
}

/*
================
supplyDaySpent

Whether the quest-supply allowance under a quest's reference id was
already spent on the current game day (the capture supplies and the
instance programmes stamp through stampSupplyDay).
================
*/
func (rt *Runtime) supplyDaySpent(c *enterworld.Character, refID uint32) bool {
	state, exists := c.QuestSupplies[refID]
	return exists && state.Day == rt.CalendarNow().Day
}

/*
================
stampSupplyDay

Spends the quest-supply allowance under a quest's reference id for
the current game day.
================
*/
func (rt *Runtime) stampSupplyDay(c *enterworld.Character, refID uint32) {
	setCaptureSupply(c, refID, rt.CalendarNow().Day, false)
}

/*
================
dailyCompletionCount

A quest's completion count as the offer reads it: a daily quest whose
last completion day is not today counts as never completed (the
native reset). Other quests read the persisted count unchanged.
================
*/
func (rt *Runtime) dailyCompletionCount(c *enterworld.Character, def *Definition) uint32 {
	if def.DailyReset && c.DailyCompletionDays[def.RefID] != rt.dailyToday() {
		return 0
	}
	return completionCount(c, def.RefID)
}

/*
================
dailySpentToday

Whether a daily quest's completions for today are spent: completed on
the current real day and at its limit, so its NPC answers with the
count-limit line instead of the offer.
================
*/
func (rt *Runtime) dailySpentToday(c *enterworld.Character, def *Definition) bool {
	if !def.DailyReset || c.DailyCompletionDays[def.RefID] != rt.dailyToday() {
		return false
	}
	return completionCount(c, def.RefID) >= max(1, def.MaxCompletions)
}

/*
================
recordDailyCompletion

Records a daily quest's completion: the count the offer read (0 on a
new day) plus this one, and the completion day stamped. The caller
owns the character mutation, as recordCompletion's caller does.
================
*/
func (rt *Runtime) recordDailyCompletion(c *enterworld.Character, def *Definition) {
	count := rt.dailyCompletionCount(c, def)
	if count < ^uint32(0) {
		count++
	}
	if c.QuestCompletionCounts == nil {
		c.QuestCompletionCounts = make(map[uint32]uint32)
	}
	c.QuestCompletionCounts[def.RefID] = count
	if c.DailyCompletionDays == nil {
		c.DailyCompletionDays = make(map[uint32]uint32)
	}
	c.DailyCompletionDays[def.RefID] = rt.dailyToday()
}
