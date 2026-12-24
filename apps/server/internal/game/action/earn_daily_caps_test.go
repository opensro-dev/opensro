/*
===========================================================================

earn_daily_caps_test.go - the daily caps on items an activity pays

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/honor"
)

/*
================
TestEarnDailyCapsCountPerCharacterAndDay

A character takes the limit and no more; another character and another
source count apart; the next honor day starts again.
================
*/
func TestEarnDailyCapsCountPerCharacterAndDay(t *testing.T) {
	const limit = 3
	dayStart, nextDay := honor.EarnDayWindow(1_800_000_000_000)
	nowMs := dayStart + 1
	caps := &earnDailyCaps{now: func() int64 { return nowMs }}
	for i := range limit {
		if !caps.take(earnCapStyriaWinItems, "d", "Main", limit) {
			t.Fatalf("grant %d refused inside the limit", i+1)
		}
	}
	if caps.take(earnCapStyriaWinItems, "d", "Main", limit) {
		t.Fatal("a grant past the limit was taken")
	}
	if !caps.take(earnCapStyriaWinItems, "d", "Alt", limit) || !caps.take(earnCapFlagWarCards, "d", "Main", limit) {
		t.Fatal("another character or source shared the count")
	}
	nowMs = nextDay
	if !caps.take(earnCapStyriaWinItems, "d", "Main", limit) {
		t.Fatal("the next honor day did not start again")
	}
}
