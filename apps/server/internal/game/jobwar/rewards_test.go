/*
===========================================================================

rewards_test.go - reward settlement: what each engaged character is paid

Runs are driven through the ledger (presence steps, kill hooks) and then
settled; the payout rows are checked by kind, sequence and amount.

===========================================================================
*/
package jobwar_test

import (
	"testing"

	"opensro.online/server/internal/game/jobwar"
)

const (
	rwHunter  = int64(1)
	rwThief   = int64(2)
	rwKillGap = 301 * 1000
)

/*
================
testRewards

A distinct triple per row so a mixed-up kind shows in the amount.
================
*/
func testRewards() jobwar.Rewards {
	return jobwar.Rewards{
		HunterBase:  jobwar.Reward{Gold: 100, JobExp: 10, Honor: 1},
		HunterBonus: jobwar.Reward{Gold: 200, JobExp: 20, Honor: 2},
		HunterKill:  jobwar.Reward{Gold: 300, JobExp: 30, Honor: 3},
		ThiefKill:   jobwar.Reward{Gold: 400, JobExp: 40, Honor: 4},
		ThiefSale:   jobwar.ThiefSaleReward{GoldPerStar: 12_000_000, HonorPerStar: 2, GoldCap: 160_000_000, HonorCap: 20},
	}
}

/*
================
presenceRun

A ledger where hunter 1 stays minutes near the Behemoth.
================
*/
func presenceRun(minutes int) (*jobwar.Ledger, int64) {
	l := newTestLedger()
	var now int64
	sampleSteps(l, &now, minutes*stepsPerMin, false, member(rwHunter, "h", jobwar.RoleHunter))
	return l, now
}

/*
================
killsBy

Credits n kills by killer on distinct victim accounts.
================
*/
func killsBy(l *jobwar.Ledger, killer jobwar.Sample, victimRole jobwar.Role, n int, now int64) {
	for i := 0; i < n; i++ {
		v := member(int64(100+i), "v"+string(rune('a'+i)), victimRole)
		l.CreditKill(jobwar.Kill{Killer: killer, Victim: v}, now+int64(i)*rwKillGap)
	}
}

/*
================
rowsOf

The payouts of one kind.
================
*/
func rowsOf(ps []jobwar.Payout, kind jobwar.PayoutKind) []jobwar.Payout {
	var out []jobwar.Payout
	for _, p := range ps {
		if p.Kind == kind {
			out = append(out, p)
		}
	}
	return out
}

/*
================
TestSettleHunter
================
*/
func TestSettleHunter(t *testing.T) {
	l, now := presenceRun(14)
	killsBy(l, member(rwHunter, "h", jobwar.RoleHunter), jobwar.RoleThief, 3, now)
	rw := testRewards()
	ps := jobwar.Settle(l, rw)
	if len(ps) != 5 {
		t.Fatalf("got %d rows, want 5: %+v", len(ps), ps)
	}
	if b := rowsOf(ps, jobwar.PayoutHunterBase); len(b) != 1 || b[0].Reward != rw.HunterBase || b[0].Seq != 1 {
		t.Fatalf("base = %+v", b)
	}
	if b := rowsOf(ps, jobwar.PayoutHunterBonus); len(b) != 1 || b[0].Reward != rw.HunterBonus || b[0].Seq != 1 {
		t.Fatalf("bonus = %+v", b)
	}
	k := rowsOf(ps, jobwar.PayoutHunterKill)
	if len(k) != 3 {
		t.Fatalf("kills = %+v", k)
	}
	for i, p := range k {
		if p.Seq != i+1 || p.Reward != rw.HunterKill || p.CharID != rwHunter || p.Account != "h" ||
			p.Role != jobwar.RoleHunter || p.RunID != ledgerRunID {
			t.Fatalf("kill row %d = %+v", i, p)
		}
	}
}

/*
================
TestSettleNoThiefStillPaysBase

D4: a hunter's presence pays whether or not any thief took part.
================
*/
func TestSettleNoThiefStillPaysBase(t *testing.T) {
	l, _ := presenceRun(12)
	ps := jobwar.Settle(l, testRewards())
	if len(ps) != 1 || ps[0].Kind != jobwar.PayoutHunterBase {
		t.Fatalf("rows = %+v", ps)
	}
}

/*
================
TestSettleInterruptedPaysAcquiredOnly
================
*/
func TestSettleInterruptedPaysAcquiredOnly(t *testing.T) {
	l, _ := presenceRun(9)
	if ps := jobwar.Settle(l, testRewards()); len(ps) != 0 {
		t.Fatalf("9 min rows = %+v", ps)
	}
	l, _ = presenceRun(12)
	ps := jobwar.Settle(l, testRewards())
	if len(ps) != 1 || ps[0].Kind != jobwar.PayoutHunterBase {
		t.Fatalf("12 min rows = %+v", ps)
	}
}

/*
================
TestSettleZeroRewardSkipped
================
*/
func TestSettleZeroRewardSkipped(t *testing.T) {
	l, now := presenceRun(14)
	killsBy(l, member(rwHunter, "h", jobwar.RoleHunter), jobwar.RoleThief, 2, now)
	rw := testRewards()
	rw.HunterBonus = jobwar.Reward{}
	rw.HunterKill = jobwar.Reward{}
	ps := jobwar.Settle(l, rw)
	if len(ps) != 1 || ps[0].Kind != jobwar.PayoutHunterBase {
		t.Fatalf("rows = %+v", ps)
	}
}

/*
================
TestSettleThiefKillsOnly

A thief is paid thief kills, never hunter base or bonus.
================
*/
func TestSettleThiefKillsOnly(t *testing.T) {
	l := newTestLedger()
	killsBy(l, member(rwThief, "t", jobwar.RoleThief), jobwar.RoleHunter, 2, 0)
	ps := jobwar.Settle(l, testRewards())
	if len(ps) != 2 {
		t.Fatalf("rows = %+v", ps)
	}
	for i, p := range ps {
		if p.Kind != jobwar.PayoutThiefKill || p.Seq != i+1 || p.Reward != testRewards().ThiefKill || p.Role != jobwar.RoleThief {
			t.Fatalf("row %d = %+v", i, p)
		}
	}
}

/*
================
TestSettleKeysUnique

Two characters, many rows: (RunID, CharID, Kind, Seq) never repeats.
================
*/
func TestSettleKeysUnique(t *testing.T) {
	l, now := presenceRun(14)
	killsBy(l, member(rwHunter, "h", jobwar.RoleHunter), jobwar.RoleThief, 3, now)
	killsBy(l, member(rwThief, "t", jobwar.RoleThief), jobwar.RoleHunter, 3, now)
	type key struct {
		run  string
		char int64
		kind jobwar.PayoutKind
		seq  int
	}
	seen := map[key]bool{}
	for _, p := range jobwar.Settle(l, testRewards()) {
		k := key{p.RunID, p.CharID, p.Kind, p.Seq}
		if seen[k] {
			t.Fatalf("duplicate key %+v", k)
		}
		seen[k] = true
	}
	if len(seen) != 5+3 {
		t.Fatalf("got %d rows, want 8", len(seen))
	}
}
