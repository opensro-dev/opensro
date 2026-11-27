/*
===========================================================================

christmas_weekly_test.go - the winter event's gift of the week

===========================================================================
*/
package progression

import (
	"math"
	"testing"
	"time"
)

/*
================
weeklyTestEvent

A winter event from 2026-12-20 to 2027-01-17 UTC (four weeks), with the
gift of the week switched as asked.
================
*/
func weeklyTestEvent(t *testing.T, weekly string) ChristmasEvent {
	t.Helper()
	t.Setenv(EnvChristmasEvent, "on")
	t.Setenv(EnvChristmasEventMode, "")
	t.Setenv(EnvChristmasEventWindow, "2026-12-20T00:00:00Z/2027-01-17T00:00:00Z")
	t.Setenv(EnvChristmasWeeklyGifts, weekly)
	return ChristmasEventFromEnv()
}

/*
================
TestChristmasWeeksCountFromTheWindowStart

Week one opens at the window's start, each week is seven days, and
outside the window there is no week.
================
*/
func TestChristmasWeeksCountFromTheWindowStart(t *testing.T) {
	e := weeklyTestEvent(t, "on")
	start := time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		at   time.Time
		week int
	}{
		{start.Add(-time.Second), 0},
		{start, 1},
		{start.Add(7*24*time.Hour - time.Second), 1},
		{start.Add(7 * 24 * time.Hour), 2},
		{start.Add(14 * 24 * time.Hour), 3},
		{start.Add(21 * 24 * time.Hour), 4},
		{start.Add(28 * 24 * time.Hour), 0},
	} {
		if got := e.WeekAt(c.at); got != c.week {
			t.Fatalf("week at %v = %d, want %d", c.at, got, c.week)
		}
	}
}

/*
================
TestChristmasGiftOfTheWeekTakesItsExactShare

On, each week adds its own gift at exactly its percent of the table; the
fourth week adds none, and off adds none at all.
================
*/
func TestChristmasGiftOfTheWeekTakesItsExactShare(t *testing.T) {
	e := weeklyTestEvent(t, "on")
	start := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	base := len(e.Gifts())
	for week, want := range ChristmasWeeklyGifts() {
		gifts := e.GiftsAt(start.Add(time.Duration(week) * 7 * 24 * time.Hour))
		if len(gifts) != base+1 {
			t.Fatalf("week %d: %d gifts, want %d", week+1, len(gifts), base+1)
		}
		total := 0.0
		for _, gift := range gifts {
			total += gift.Weight
		}
		last := gifts[len(gifts)-1]
		if last.Codename != want.Gift.Codename || math.Abs(100*last.Weight/total-want.Percent) > 1e-9 {
			t.Fatalf("week %d: %s at %v%%, want %s at %v%%", week+1, last.Codename, 100*last.Weight/total, want.Gift.Codename, want.Percent)
		}
	}
	if got := len(e.GiftsAt(start.Add(21 * 24 * time.Hour))); got != base {
		t.Fatalf("week 4 rolls %d gifts, want the table's %d", got, base)
	}
	if got := len(weeklyTestEvent(t, "").GiftsAt(start)); got != base {
		t.Fatalf("switch off rolls %d gifts, want the table's %d", got, base)
	}
}

/*
================
TestChristmasWeekEmptiedByTheBootCheckAddsNothing

A week whose gift the boot check emptied adds nothing; the other weeks
keep their place.
================
*/
func TestChristmasWeekEmptiedByTheBootCheckAddsNothing(t *testing.T) {
	schedule := append([]ChristmasWeeklyGift(nil), ChristmasWeeklyGifts()...)
	schedule[0].Gift = HalloweenGift{}
	e := weeklyTestEvent(t, "on").WithWeeklyGifts(schedule)
	start := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	if got := len(e.GiftsAt(start)); got != len(e.Gifts()) {
		t.Fatalf("emptied week 1 rolls %d gifts", got)
	}
	week2 := e.GiftsAt(start.Add(7 * 24 * time.Hour))
	if week2[len(week2)-1].Codename != ChristmasSpiritStoneCodename {
		t.Fatal("week 2 lost its gift", week2[len(week2)-1])
	}
}
