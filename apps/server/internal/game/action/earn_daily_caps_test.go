/*
===========================================================================

earn_daily_caps_test.go - the daily caps on items an activity pays

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
)

const earnTestPerDay = 3

/*
================
earnTestReward

One bound card a payment, want payments, under a source's limit.
================
*/
func earnTestReward(source string, want int) matchReward {
	return matchReward{grants: heldTestReward()[:1], source: "test", label: "Test",
		limit: earnLimit{source: source, want: want, perDay: earnTestPerDay}}
}

/*
================
TestDailyLimitCountsPerSourceAndDay

A character is paid the limit and no more, also in one bigger ask; another
source counts apart; a restart keeps the count, and the next honor day
starts again.
================
*/
func TestDailyLimitCountsPerSourceAndDay(t *testing.T) {
	rt, c, _ := heldTestRig(t)
	heldTestFree(c, 2*earnTestPerDay+1)
	dayStart, nextDay := honor.EarnDayWindow(1_800_000_000_000)
	nowMs := dayStart + 1
	restart := func() { rt.earnCaps = earnDailyCaps{now: func() int64 { return nowMs }} }
	restart()
	pay := func(source string, want int, cards int64) {
		t.Helper()
		rt.grantOrHoldReward(testDivision, c.Name, earnTestReward(source, want))
		if got, _ := earnedCards(c); got != cards {
			t.Fatalf("%d cards after %s, want %d", got, source, cards)
		}
	}
	pay(earnCapStyriaWinItems, 1, 1)
	pay(earnCapStyriaWinItems, 5, 3)
	pay(earnCapStyriaOtherItems, 1, 4)
	restart()
	pay(earnCapStyriaWinItems, 1, 4)
	nowMs = nextDay
	pay(earnCapStyriaWinItems, 1, 5)
}

/*
================
TestARewardKeptForLaterCountsOnce

A reward that waits for bag room takes its share of the day when it is
kept, and none when it arrives.
================
*/
func TestARewardKeptForLaterCountsOnce(t *testing.T) {
	rt, c, _ := heldTestRig(t)
	for range earnTestPerDay + 1 {
		rt.grantOrHoldReward(testDivision, c.Name, earnTestReward(earnCapStyriaWinItems, 1))
	}
	if got := heldTestWaiting(c); got != earnTestPerDay {
		t.Fatalf("%d rewards wait, want the day's %d", got, earnTestPerDay)
	}
	counted := *c.DailyEarned
	heldTestFree(c, earnTestPerDay)
	for look := range earnTestPerDay {
		rt.advanceHeldRewards(int64(look+1) * heldRewardRetryMs)
	}
	if got, _ := earnedCards(c); got != earnTestPerDay || c.DailyCount(earnCapStyriaWinItems, counted.DayMs) != earnTestPerDay {
		t.Fatalf("%d cards arrived and the day counts %+v", got, *c.DailyEarned)
	}
}

/*
================
TestALostRewardCostsNoAllowance

The count and the reward are one commit: a store that refuses it, a full
waiting list and an unknown item leave the day as it was.
================
*/
func TestALostRewardCostsNoAllowance(t *testing.T) {
	reward := earnTestReward(earnCapStyriaWinItems, 1)
	cases := map[string]func(rt *Runtime, c *enterworld.Character) matchReward{
		"grant refused": func(rt *Runtime, c *enterworld.Character) matchReward {
			heldTestFree(c, 1)
			rt.deps = refusingDeps{rt.deps}
			return reward
		},
		"hold refused": func(rt *Runtime, _ *enterworld.Character) matchReward {
			rt.deps = refusingDeps{rt.deps}
			return reward
		},
		"list full": func(_ *Runtime, c *enterworld.Character) matchReward {
			for range domain.MaxHeldRewards {
				c.HoldReward(heldRewardOf(reward.grants, reward.source))
			}
			return reward
		},
		"unknown item": func(_ *Runtime, _ *enterworld.Character) matchReward {
			unknown := reward
			unknown.grants = heldTestReward()[:1]
			unknown.grants[0].Codename = "ITEM_MISSING"
			return unknown
		},
	}
	for name, arrange := range cases {
		t.Run(name, func(t *testing.T) {
			rt, c, _ := heldTestRig(t)
			rt.grantOrHoldReward(testDivision, c.Name, arrange(rt, c))
			if c.DailyEarned != nil {
				t.Fatalf("a lost reward counted: %+v", *c.DailyEarned)
			}
		})
	}
}
