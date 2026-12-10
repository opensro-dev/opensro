/*
===========================================================================

gapexchange_test.go - the level gap and the event exchanges

The export publishes the native level-gap admission row by row, and
each seasonal exchange's token, price and gifts, the gift of the week
included while its switch runs.

===========================================================================
*/
package catalogue

import (
	"testing"

	"opensro.online/server/internal/game/progression"
)

// winterWindow is a four-week window, so the three weekly gifts fit.
const winterWindow = "2026-11-27T00:00:00Z/2027-01-07T00:00:00Z"

/*
================
TestLevelGapRuleRowByRow

Rows run from gap 7 to the last that keeps anything (25 keeps 1 in 101);
gap 26 keeps nothing and is past the table.
================
*/
func TestLevelGapRuleRowByRow(t *testing.T) {
	rule := levelGapRule()
	first, last := rule.Kept[0], rule.Kept[len(rule.Kept)-1]
	if rule.FreeLevels != 6 || first.Gap != 7 || first.Chance != 73.0/101 || last.Gap != 25 || last.Chance != 1.0/101 {
		t.Fatalf("rule = free %d, first %+v, last %+v; want 6, gap 7 at 73/101, gap 25 at 1/101", rule.FreeLevels, first, last)
	}
}

/*
================
TestWinterExchangePublishesTheWeeks

The winter row names So-Ok's flake exchange at ten flakes a gift, the
table, and with the weekly switch the three gifts of the week, week one
from the window's start.
================
*/
func TestWinterExchangePublishesTheWeeks(t *testing.T) {
	t.Setenv(progression.EnvChristmasEvent, "on")
	t.Setenv(progression.EnvChristmasEventMode, "winter")
	t.Setenv(progression.EnvChristmasEventWindow, winterWindow)
	t.Setenv(progression.EnvChristmasWeeklyGifts, "on")
	row := winterEventRow(func(string) uint32 { return 1 })
	if row == nil || row.Exchange == nil || row.Exchange.PerGift != progression.ChristmasSnowflakesPerGift || len(row.Gifts) == 0 {
		t.Fatalf("winter row = %+v, want the flake exchange and its gifts", row)
	}
	if len(row.WeeklyGifts) != 3 || row.WeeklyGifts[0].StartsAt != "2026-11-27T00:00:00Z" || row.WeeklyGifts[0].EndsAt != "2026-12-04T00:00:00Z" {
		t.Fatalf("weekly gifts = %+v, want three, week one Nov 27 to Dec 4", row.WeeklyGifts)
	}
	t.Setenv(progression.EnvChristmasWeeklyGifts, "off")
	if row := winterEventRow(func(string) uint32 { return 1 }); len(row.WeeklyGifts) != 0 {
		t.Fatalf("weekly gifts off published %+v", row.WeeklyGifts)
	}
}

/*
================
TestHalloweenExchangeOneBoxAGift
================
*/
func TestHalloweenExchangeOneBoxAGift(t *testing.T) {
	t.Setenv(progression.EnvHalloweenEvent, "on")
	t.Setenv(progression.EnvHalloweenEventWindow, "2026-11-01T00:00:00Z/2026-11-15T00:00:00Z")
	row := halloweenEventRow(func(string) uint32 { return 1 })
	if row == nil || row.Exchange == nil || row.Exchange.PerGift != 1 || row.Exchange.Host != exchangeHost {
		t.Fatalf("halloween row = %+v, want So-Ok's one-box exchange", row)
	}
}
