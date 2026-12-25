/*
===========================================================================

character_dailyearned.go - what a character's matches paid it today

Port-only, custom (owner 2026-12-25, schema 106). The items a match pays
have daily limits. The day's counts live on the character's record, so
neither a server restart nor a new name opens a second allowance.
game/action/earn_daily_caps.go owns the limits and the day.

===========================================================================
*/
package domain

import "maps"

/*
================
DailyEarned

One honor day's counts by source. DayMs is the moment the day began. A
change replaces the value and never edits it in place: a staged copy may
still read the old one.
================
*/
type DailyEarned struct {
	DayMs  int64          `json:"dayMs"`
	Counts map[string]int `json:"counts"`
}

/*
================
Character.TakeDaily

Counts up to want grants of a source on the day that began at dayMs and
answers how many the limit still allowed. A new day starts every count
again.
================
*/
func (c *Character) TakeDaily(source string, dayMs int64, want, limit int) int {
	next := DailyEarned{DayMs: dayMs, Counts: map[string]int{}}
	if c.DailyEarned != nil && c.DailyEarned.DayMs == dayMs {
		maps.Copy(next.Counts, c.DailyEarned.Counts)
	}
	taken := min(want, limit-next.Counts[source])
	if taken <= 0 {
		return 0
	}
	next.Counts[source] += taken
	c.DailyEarned = &next
	return taken
}

/*
================
cloneDailyEarned
================
*/
func cloneDailyEarned(source *DailyEarned) *DailyEarned {
	if source == nil {
		return nil
	}
	return &DailyEarned{DayMs: source.DayMs, Counts: cloneMapValue(source.Counts)}
}
