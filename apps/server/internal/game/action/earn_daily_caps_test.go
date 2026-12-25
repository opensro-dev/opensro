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
TestTakeEarnedCountsPerCharacterAndDay

A character takes the limit and no more, also in one bigger ask; another
character and another source count apart; a restart keeps the count, and
the next honor day starts again.
================
*/
func TestTakeEarnedCountsPerCharacterAndDay(t *testing.T) {
	const limit = 3
	dayStart, nextDay := honor.EarnDayWindow(1_800_000_000_000)
	nowMs := dayStart + 1
	main, alt := instanceWorldTestCharacter(1, "Main"), instanceWorldTestCharacter(2, "Alt")
	rt, _ := newTestRuntime(main, testItems())
	other, _ := newTestRuntime(alt, testItems())
	take := func(rt *Runtime, name, source string, want, expect int) {
		t.Helper()
		rt.earnCaps.now = func() int64 { return nowMs }
		if got := rt.takeEarned(testDivision, name, source, want, limit); got != expect {
			t.Fatalf("%s took %d of %s, want %d", name, got, source, expect)
		}
	}
	take(rt, "Main", earnCapStyriaWinItems, 1, 1)
	take(rt, "Main", earnCapStyriaWinItems, 5, 2)
	take(rt, "Main", earnCapFlagWarCards, 1, 1)
	take(other, "Alt", earnCapStyriaWinItems, 1, 1)
	take(rt, "Nobody", earnCapStyriaWinItems, 1, 0)
	restarted, _ := newTestRuntime(main, testItems())
	take(restarted, "Main", earnCapStyriaWinItems, 1, 0)
	nowMs = nextDay
	take(restarted, "Main", earnCapStyriaWinItems, 1, 1)
}
