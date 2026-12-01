/*
===========================================================================

jobwar_thiefsales_test.go - the Job War thief sales through a run

A thief's marked-goods sales are settled with the hunters when the
caravan leaves; the fakes and helpers come from jobwar_test.go.

===========================================================================
*/
package main

import (
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/game/jobwar"
)

// jobWarTestSaleRewards is the owner's thief sale table (2026-12-01).
const jobWarTestSaleRewards = `"thiefSale": {"goldPerStar": 12000000, "honorPerStar": 2, "goldCap": 160000000, "honorCap": 20},`

/*
================
thiefSaleRows

The thief-sale rows the store holds unpaid for the test thief in runID.
================
*/
func thiefSaleRows(war *jobWar, runID string) []jobwar.Payout {
	var out []jobwar.Payout
	for _, row := range war.store.Unpaid(jobWarTestThief) {
		if row.RunID == runID && row.Kind == jobwar.PayoutThiefSale {
			out = append(out, row)
		}
	}
	return out
}

/*
================
TestJobWarThiefSalesPaidWhenTheCaravanLeaves

A thief sells two stars of the live run's goods: no notice of its own,
written through, paid nothing yet. When the caravan leaves, the settlement issues its row
(24,000,000 gold, 4 honor) beside the hunters' and pays it online. A sale
after that, inside the window, issues and pays at once only what it
adds.
================
*/
func TestJobWarThiefSalesPaidWhenTheCaravanLeaves(t *testing.T) {
	config := strings.Replace(jobWarTestConfig, `"rewards": {`, `"rewards": {`+jobWarTestSaleRewards, 1)
	file := jobWarTestFiles(t, config)
	clock := &jobWarTestClock{at: time.Date(2026, time.November, 24, 12, 0, 0, 0, time.UTC)}
	war, _, world := jobWarTestController(t, file, t.TempDir(), clock)
	world.online = map[int64]bool{jobWarTestThief: true}
	jobWarGMSays(t, war, clock, jobWarOpStart, 0)
	thief := jobWarTestThiefEngaged(t, war)
	hooks := jobWarHooks{war: war}
	runID := war.run.ID
	if frames := hooks.GoodsSold(thief, runID, 2*jobwar.MicroStarsPerStar, clock.at); len(frames) != 0 {
		t.Fatalf("sale: frames %d, want no notice of its own", len(frames))
	}
	war.work()
	if rows := thiefSaleRows(war, runID); len(rows) != 0 || len(world.paid) != 0 {
		t.Fatalf("before the end: rows %+v paid %+v", rows, world.paid)
	}
	jobWarRunToEnd(t, war, clock)
	war.work()
	rows := thiefSaleRows(war, runID)
	if len(rows) != 1 || rows[0].Seq != 1 || rows[0].Reward != (jobwar.Reward{Gold: 24_000_000, Honor: 4}) {
		t.Fatalf("settled thief rows %+v", rows)
	}
	if len(world.paid) == 0 || world.paid[len(world.paid)-1].Kind != jobwar.PayoutThiefSale {
		t.Fatalf("paid %+v, want the thief's row paid online", world.paid)
	}
	world.paid = nil
	clock.at = clock.at.Add(5 * time.Minute)
	hooks.GoodsSold(thief, runID, jobwar.MicroStarsPerStar, clock.at)
	war.work()
	rows = thiefSaleRows(war, runID)
	if len(rows) != 2 || rows[1].Seq != 2 || rows[1].Reward != (jobwar.Reward{Gold: 12_000_000, Honor: 2}) {
		t.Fatalf("late thief rows %+v", rows)
	}
	late := false
	for _, p := range world.paid {
		late = late || p.Kind == jobwar.PayoutThiefSale && p.Seq == 2
	}
	if !late {
		t.Fatalf("paid %+v, want the late row paid at once", world.paid)
	}
}
