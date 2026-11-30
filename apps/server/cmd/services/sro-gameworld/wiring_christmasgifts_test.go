/*
===========================================================================

wiring_christmasgifts_test.go - the gift report's lines

===========================================================================
*/
package main

import (
	"reflect"
	"testing"
	"time"

	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/platform/economy"
)

/*
================
TestChristmasGiftLinesDedupeAndKeepTheFemaleRow

Two table rows of one codename make one line, a sexed gift keeps its
female row, and the weekly gifts follow the table.
================
*/
func TestChristmasGiftLinesDedupeAndKeepTheFemaleRow(t *testing.T) {
	gifts := []progression.HalloweenGift{
		{Codename: "ITEM_A", Count: 1, Weight: 5},
		{Codename: "ITEM_GLOVE_M", FemaleCodename: "ITEM_GLOVE_F", Count: 1, Weight: 1},
		{Codename: "ITEM_A", Count: 3, Weight: 2},
	}
	weekly := []progression.ChristmasWeeklyGift{
		{Gift: progression.HalloweenGift{Codename: "ITEM_FLAG_M", FemaleCodename: "ITEM_FLAG_F", Count: 1}, Percent: 1},
		{Gift: progression.HalloweenGift{Codename: "ITEM_A", Count: 1}, Percent: 1},
	}
	want := []economy.ChristmasGiftLine{
		{Item: "ITEM_A"},
		{Item: "ITEM_GLOVE_M", Female: "ITEM_GLOVE_F"},
		{Item: "ITEM_FLAG_M", Female: "ITEM_FLAG_F"},
	}
	if got := christmasGiftLines(gifts, weekly); !reflect.DeepEqual(got, want) {
		t.Fatalf("lines %v, want %v", got, want)
	}
}

/*
================
TestChristmasGiftReportOutlivesTheSwitch

The owner reads the report after Christmas, once the event is switched
off: a valid window in the winter mode opens it, the switch does not.
================
*/
func TestChristmasGiftReportOutlivesTheSwitch(t *testing.T) {
	const window = "2026-12-01T00:00:00Z/2027-01-01T00:00:00Z"
	t.Setenv(progression.EnvChristmasEvent, "off")
	t.Setenv(progression.EnvChristmasEventWindow, window)
	t.Setenv(progression.EnvChristmasEventMode, "")
	report, open := christmasGiftReportFromEnv()
	if !open || report.From.Format(time.RFC3339) != "2026-12-01T00:00:00Z" || len(report.Lines) == 0 {
		t.Fatalf("switched-off report = %v %+v, want open over the window", open, report)
	}
	t.Setenv(progression.EnvChristmasEventMode, "so_ok_2006")
	if _, open := christmasGiftReportFromEnv(); open {
		t.Fatal("report open in the So-Ok 2006 mode")
	}
	t.Setenv(progression.EnvChristmasEventMode, "")
	t.Setenv(progression.EnvChristmasEventWindow, "")
	if _, open := christmasGiftReportFromEnv(); open {
		t.Fatal("report open without a window")
	}
}
