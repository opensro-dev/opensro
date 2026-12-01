/*
===========================================================================

wiring_christmas_test.go - the boot check of the winter gift table

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
)

/*
================
christmasItemSource

An item source holding the named codenames only.
================
*/
type christmasItemSource map[string]bool

func (s christmasItemSource) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	if !s[codename] {
		return nil, false
	}
	return &enterworld.ItemRef{Codename: codename}, true
}

func (s christmasItemSource) ItemRefByID(uint32) (*enterworld.ItemRef, bool) { return nil, false }

/*
================
TestChristmasGiftsInDataLeaveOutTheMissingBalloons

A data build without the later balloons keeps every other gift, at its
weight; one with them keeps the whole table.
================
*/
func TestChristmasGiftsInDataLeaveOutTheMissingBalloons(t *testing.T) {
	gifts := progression.ChristmasGifts()
	native := christmasItemSource{}
	full := christmasItemSource{}
	for _, gift := range gifts {
		full[gift.Codename] = true
		native[gift.Codename] = true
	}
	for _, codename := range progression.ChristmasLaterGifts {
		delete(native, codename)
	}
	if kept := christmasGiftsInData(full, gifts); len(kept) != len(gifts) {
		t.Fatal("full data lost gifts", kept)
	}
	kept := christmasGiftsInData(native, gifts)
	if len(kept) != len(gifts)-len(progression.ChristmasLaterGifts) {
		t.Fatal("native data kept", kept)
	}
	for _, gift := range kept {
		if !native[gift.Codename] {
			t.Fatal("a missing gift stayed", gift.Codename)
		}
	}
}

/*
================
TestChristmasWeeklyGiftsInDataEmptyTheMissingWeeks

A week whose gift, or its female row, the data lacks is emptied in place;
the other weeks keep their gift and their order.
================
*/
func TestChristmasWeeklyGiftsInDataEmptyTheMissingWeeks(t *testing.T) {
	schedule := progression.ChristmasWeeklyGifts()
	data := christmasItemSource{schedule[0].Gift.Codename: true, schedule[2].Gift.Codename: true}
	kept := christmasWeeklyGiftsInData(data, schedule)
	if len(kept) != len(schedule) {
		t.Fatal("weeks lost their place", kept)
	}
	if kept[0].Gift.Codename != "" || kept[1].Gift.Codename != "" {
		t.Fatal("a week missing its gift or female row kept it", kept[0].Gift, kept[1].Gift)
	}
	if kept[2].Gift.Codename != schedule[2].Gift.Codename {
		t.Fatal("a held week lost its gift", kept[2].Gift)
	}
	if schedule[0].Gift.Codename == "" {
		t.Fatal("the default schedule was changed in place")
	}
}
