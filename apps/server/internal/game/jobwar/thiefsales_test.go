/*
===========================================================================

thiefsales_test.go - the thieves' sale rewards: party shares and rows

The ledger is sampled the way the controller samples it (party keys
included) and sold to the way the sale hook sells: micro-stars per sale,
rows only after the run's end. Rewards are the owner's 2026-12-01 table:
12,000,000 gold and 2 honor per star, capped at 160,000,000 and 20.

===========================================================================
*/
package jobwar_test

import (
	"testing"

	"opensro.online/server/internal/game/jobwar"
)

const (
	star       = jobwar.MicroStarsPerStar
	partyKey   = 77
	otherParty = 78
)

/*
================
saleRewards
================
*/
func saleRewards() jobwar.ThiefSaleReward {
	return jobwar.ThiefSaleReward{GoldPerStar: 12_000_000, HonorPerStar: 2, GoldCap: 160_000_000, HonorCap: 20}
}

/*
================
inParty

s seated in party.
================
*/
func inParty(s jobwar.Sample, party uint64) jobwar.Sample {
	s.Party = party
	return s
}

/*
================
sellStars

SellMarked at the shipped rewards, failing the test when the sale's
acceptance is not want. Returns the rows it issued.
================
*/
func sellStars(t *testing.T, l *jobwar.Ledger, label string, s jobwar.Sample, micro int64, nowMs int64, want bool) []jobwar.Payout {
	t.Helper()
	_, rows, ok := l.SellMarked(s, micro, saleRewards(), nowMs)
	if ok != want {
		t.Fatalf("%s: SellMarked accepted = %v, want %v", label, ok, want)
	}
	return rows
}

/*
================
thiefRows

The thief-sale rows of a settlement, by character.
================
*/
func thiefRows(rows []jobwar.Payout) map[int64][]jobwar.Payout {
	out := map[int64][]jobwar.Payout{}
	for _, p := range rows {
		if p.Kind == jobwar.PayoutThiefSale {
			out[p.CharID] = append(out[p.CharID], p)
		}
	}
	return out
}

/*
================
paid

The gold and honor a character's rows credit in all.
================
*/
func paid(rows []jobwar.Payout) (gold, honor int64) {
	for _, p := range rows {
		gold += p.Reward.Gold
		honor += p.Reward.Honor
	}
	return gold, honor
}

/*
================
TestThiefSalesSplitAddsNothing

The same goods sold in one sale, in seven, or in seven hundred credit
the same reward: the micro-stars add up and the reward rounds down once
on the total (1.5 stars: 3 honor, 18,000,000 gold), so splitting a load
over sales or transports gains nothing.
================
*/
func TestThiefSalesSplitAddsNothing(t *testing.T) {
	split := func(parts int) (int64, int64) {
		l := newTestLedger()
		var now int64
		th := engagedThief(l, &now, 1, "acc-t")
		for i := 0; i < parts; i++ {
			sellStars(t, l, "part", th, 3*star/2/int64(parts), now, true)
		}
		return paid(thiefRows(jobwar.Settle(l, jobwar.Rewards{ThiefSale: saleRewards()}))[1])
	}
	for _, parts := range []int{1, 3, 300} {
		gold, honor := split(parts)
		if gold != 18_000_000 || honor != 3 {
			t.Fatalf("%d parts: gold %d honor %d, want 18,000,000 and 3", parts, gold, honor)
		}
	}
	// Fractions: half a star sold three times is 1.5 stars, not three
	// rounded halves.
	l := newTestLedger()
	var now int64
	th := engagedThief(l, &now, 1, "acc-t")
	for i := 0; i < 3; i++ {
		sellStars(t, l, "half", th, star/2, now, true)
	}
	if gold, honor := paid(thiefRows(jobwar.Settle(l, jobwar.Rewards{ThiefSale: saleRewards()}))[1]); gold != 18_000_000 || honor != 3 {
		t.Fatalf("three halves: gold %d honor %d", gold, honor)
	}
}

/*
================
TestThiefSalesPartyShares

A sale is shared whole with the seller and every thief seated in the
seller's party for five minutes and engaged as a thief: not with a
member who joined four minutes ago, a hunter of the party, a thief of
another party, nor an alt of the seller's account (it never engages).
Two sellers of one party each credit the whole party.
================
*/
func TestThiefSalesPartyShares(t *testing.T) {
	l := newTestLedger()
	var now int64
	seller := inParty(member(1, "acc-1", jobwar.RoleThief), partyKey)
	mate := inParty(member(2, "acc-2", jobwar.RoleThief), partyKey)
	hunter := inParty(member(3, "acc-3", jobwar.RoleHunter), partyKey)
	stranger := inParty(member(4, "acc-4", jobwar.RoleThief), otherParty)
	alt := inParty(member(5, "acc-1", jobwar.RoleThief), partyKey)
	late := member(6, "acc-6", jobwar.RoleThief)
	// One minute and one step, then four minutes: the first seats reach
	// five minutes at the sale, late (seated after the first minute) four.
	sampleSteps(l, &now, stepsPerMin+1, false, seller, mate, hunter, stranger, alt, late)
	late = inParty(late, partyKey)
	sampleSteps(l, &now, 4*stepsPerMin, false, seller, mate, hunter, stranger, alt, late)

	sellStars(t, l, "seller", seller, 2*star, now, true)
	sellStars(t, l, "mate", mate, 1*star, now, true)
	rows := thiefRows(jobwar.Settle(l, jobwar.Rewards{ThiefSale: saleRewards()}))
	for char, wantHonor := range map[int64]int64{1: 6, 2: 6} {
		if _, honor := paid(rows[char]); honor != wantHonor {
			t.Fatalf("character %d: honor %d, want %d (both sales, 3 stars)", char, honor, wantHonor)
		}
	}
	for _, char := range []int64{3, 4, 5} {
		if len(rows[char]) != 0 {
			t.Fatalf("character %d shared a sale: %+v", char, rows[char])
		}
	}
	if len(rows[6]) != 0 {
		t.Fatalf("the late joiner shared: %+v", rows[6])
	}
}

/*
================
TestThiefSalesNeedAnEarningThief

A seller that never engaged, a hunter, or a thief out of its suit sells
for nothing; a zero sale is refused.
================
*/
func TestThiefSalesNeedAnEarningThief(t *testing.T) {
	l := newTestLedger()
	var now int64
	stranger := member(1, "acc-1", jobwar.RoleThief)
	sellStars(t, l, "not engaged", stranger, star, now, false)
	h := member(2, "acc-2", jobwar.RoleHunter)
	sampleSteps(l, &now, 1, false, h)
	sellStars(t, l, "hunter", h, star, now, false)
	th := engagedThief(l, &now, 3, "acc-3")
	sellStars(t, l, "nothing sold", th, 0, now, false)
	undressed := th
	undressed.Role = jobwar.RoleNone
	sellStars(t, l, "out of suit", undressed, star, now, false)
	sellStars(t, l, "stopped for the run", th, star, now, false)
}

/*
================
TestThiefSalesCaps

Fifteen stars cap at 20 honor (ten stars) and 160,000,000 gold (13.3
stars); both caps hold across rows and late sales.
================
*/
func TestThiefSalesCaps(t *testing.T) {
	l := newTestLedger()
	var now int64
	th := engagedThief(l, &now, 1, "acc-t")
	l.MarkArrived(now)
	sellStars(t, l, "big", th, 9*star, now, true)
	first := thiefRows(jobwar.Settle(l, jobwar.Rewards{ThiefSale: saleRewards()}))[1]
	if gold, honor := paid(first); gold != 108_000_000 || honor != 18 {
		t.Fatalf("nine stars: gold %d honor %d", gold, honor)
	}
	late := sellStars(t, l, "late", th, 6*star, now+minuteMs, true)
	if gold, honor := paid(late); gold != 52_000_000 || honor != 2 {
		t.Fatalf("late delta: gold %d honor %d, want 52,000,000 and 2 (the caps)", gold, honor)
	}
	if more := sellStars(t, l, "past the caps", th, 5*star, now+2*minuteMs, true); len(more) != 0 {
		t.Fatalf("a sale past both caps issued %+v", more)
	}
}

/*
================
TestThiefSalesTiming

Before the run's end a sale issues no row; the end settles them all;
a sale inside the window after it issues only what it adds, under the
next sequence, and rounds on the new total (0.4 star then 0.1: 1 honor
at the second, not 0 + 0); a retried settlement reissues the same rows;
a sale past the window earns nothing.
================
*/
func TestThiefSalesTiming(t *testing.T) {
	l := newTestLedger()
	var now int64
	th := engagedThief(l, &now, 1, "acc-t")
	if rows := sellStars(t, l, "before the end", th, 4*star/10, now, true); len(rows) != 0 {
		t.Fatalf("a sale before the end issued %+v", rows)
	}
	arrival := now
	l.MarkArrived(arrival)
	settled := thiefRows(jobwar.Settle(l, jobwar.Rewards{ThiefSale: saleRewards()}))[1]
	if len(settled) != 1 || settled[0].Seq != 1 || settled[0].Reward != (jobwar.Reward{Gold: 4_800_000}) {
		t.Fatalf("settlement rows %+v, want one of 4,800,000 gold and no honor", settled)
	}
	late := sellStars(t, l, "late", th, star/10, arrival+10*minuteMs, true)
	if len(late) != 1 || late[0].Seq != 2 || late[0].Reward != (jobwar.Reward{Gold: 1_200_000, Honor: 1}) {
		t.Fatalf("late rows %+v, want seq 2 of 1,200,000 gold and 1 honor", late)
	}
	again := thiefRows(jobwar.Settle(l, jobwar.Rewards{ThiefSale: saleRewards()}))[1]
	if len(again) != 2 || again[0] != settled[0] || again[1] != late[0] {
		t.Fatalf("retried settlement %+v, want the same two rows", again)
	}
	sellStars(t, l, "past the window", th, star, arrival+saleWindowMin*minuteMs+1, false)
}

/*
================
TestThiefSalesSurviveARestart

A crash after a sale and a late row were written through but before the
flush: the restored ledger replays the stored sales past its SaleSeq,
takes back the stored rows, and owes only what no row paid; replaying
the same sales twice changes nothing.
================
*/
func TestThiefSalesSurviveARestart(t *testing.T) {
	l := newTestLedger()
	var now int64
	th := engagedThief(l, &now, 1, "acc-t")
	l.MarkArrived(now)
	sellStars(t, l, "first", th, 2*star, now, true)
	settled := jobwar.Settle(l, jobwar.Rewards{ThiefSale: saleRewards()})
	data, err := l.Snapshot() // the last flush
	if err != nil {
		t.Fatal(err)
	}
	sale, lateRows, ok := l.SellMarked(th, star, saleRewards(), now+minuteMs)
	if !ok || len(lateRows) != 1 {
		t.Fatalf("late sale: ok %v rows %+v", ok, lateRows)
	}
	sale2, _, _ := l.SellMarked(th, star, saleRewards(), now+2*minuteMs) // its row lost

	cfg, rc := ledgerConfigs()
	back, err := jobwar.RestoreLedger(data, cfg, rc)
	if err != nil {
		t.Fatal(err)
	}
	back.ReplayThiefSales([]jobwar.ThiefSale{sale2, sale, sale})
	back.KeepThiefRows(append(thiefRows(settled)[1], lateRows...))
	owed := back.IssueThiefDeltas(saleRewards())
	if len(owed) != 1 || owed[0].Seq != 3 || owed[0].Reward != (jobwar.Reward{Gold: 12_000_000, Honor: 2}) {
		t.Fatalf("owed after the restart %+v, want seq 3 for the one star no row paid", owed)
	}
	if got := back.ThiefMicroStars(th.CharID); got != 4*star {
		t.Fatalf("restored micro-stars %d, want 4 stars", got)
	}
	if more := back.IssueThiefDeltas(saleRewards()); len(more) != 0 {
		t.Fatalf("a second pass owed %+v", more)
	}
}
