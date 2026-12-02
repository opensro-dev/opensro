/*
===========================================================================

jobwar_test.go - the job war persistent ledger: unpaid rows, runs, daily gold

===========================================================================
*/
package jobwar

import (
	"testing"
	"time"

	gamejobwar "opensro.online/server/internal/game/jobwar"
)

// testNow is the fixed clock the tests inject.
var testNow = time.Date(2026, 11, 24, 12, 0, 0, 0, time.UTC)

/*
================
openStore

A store in dir on the fixed clock.
================
*/
func openStore(t *testing.T, dir string) *Store {
	t.Helper()
	s, err := Open(dir, func() time.Time { return testNow })
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	return s
}

/*
================
testPayout

One hunter-kill row for run r, character 7, sequence seq.
================
*/
func testPayout(run string, seq int) gamejobwar.Payout {
	return gamejobwar.Payout{
		RunID: run, CharID: 7, Account: "acc", Role: gamejobwar.RoleHunter,
		Kind: gamejobwar.PayoutHunterKill, Seq: seq,
		Reward: gamejobwar.Reward{Gold: 100, JobExp: 5, Honor: 2},
	}
}

/*
================
addPayouts

AddPayouts that must succeed.
================
*/
func addPayouts(t *testing.T, s *Store, p ...gamejobwar.Payout) {
	t.Helper()
	if err := s.AddPayouts(p); err != nil {
		t.Fatalf("AddPayouts: %v", err)
	}
}

/*
================
TestStoreReopenKeepsUnpaid
================
*/
func TestStoreReopenKeepsUnpaid(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir)
	addPayouts(t, s, testPayout("r1", 1))
	if err := s.Flush(); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s = openStore(t, dir)
	defer s.Close()
	got := s.Unpaid(7)
	if len(got) != 1 || got[0] != testPayout("r1", 1) {
		t.Fatalf("Unpaid = %+v", got)
	}
	if other := s.Unpaid(8); len(other) != 0 {
		t.Fatalf("other character Unpaid = %+v", other)
	}
}

/*
================
TestStoreMarkPaidIdempotent
================
*/
func TestStoreMarkPaidIdempotent(t *testing.T) {
	s := openStore(t, t.TempDir())
	defer s.Close()
	p := testPayout("r1", 1)
	addPayouts(t, s, p)
	if err := s.MarkPaid(p, 100, testNow); err != nil {
		t.Fatal(err)
	}
	if err := s.MarkPaid(p, 100, testNow); err != nil {
		t.Fatalf("second MarkPaid: %v", err)
	}
	if got := s.Unpaid(7); len(got) != 0 {
		t.Fatalf("Unpaid = %+v", got)
	}
	if got := s.GoldPaidToday("acc", testNow); got != 100 {
		t.Fatalf("gold = %d, a second MarkPaid must not count twice", got)
	}
}

/*
================
TestStoreMarkPaidWritesThrough

No Flush and no Close after MarkPaid: a second store on the same
directory (a restart after a crash) still sees the row paid.
================
*/
func TestStoreMarkPaidWritesThrough(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir)
	p := testPayout("r1", 1)
	addPayouts(t, s, p)
	if err := s.MarkPaid(p, 80, testNow); err != nil {
		t.Fatal(err)
	}
	again := openStore(t, dir)
	defer again.Close()
	if got := again.Unpaid(7); len(got) != 0 {
		t.Fatalf("reopened Unpaid = %+v, want paid", got)
	}
	if got := again.GoldPaidToday("acc", testNow); got != 80 {
		t.Fatalf("reopened gold = %d, want 80", got)
	}
	_ = s.Close()
}

/*
================
TestStoreDuplicatePayoutIgnored
================
*/
func TestStoreDuplicatePayoutIgnored(t *testing.T) {
	s := openStore(t, t.TempDir())
	defer s.Close()
	p := testPayout("r1", 1)
	addPayouts(t, s, p, p)
	if err := s.Flush(); err != nil {
		t.Fatal(err)
	}
	addPayouts(t, s, p, testPayout("r1", 2))
	got := s.Unpaid(7)
	if len(got) != 2 || got[0].Seq != 1 || got[1].Seq != 2 {
		t.Fatalf("Unpaid = %+v, want seq 1 and 2 once each", got)
	}
}

/*
================
TestStoreOpenRuns
================
*/
func TestStoreOpenRuns(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir)
	s.SaveRun("a", "route-1", uint8(gamejobwar.PhaseRoad), []byte{1, 2})
	s.SaveRun("a", "route-1", uint8(gamejobwar.PhaseFerry), []byte{3})
	s.SaveRun("b", "route-2", uint8(gamejobwar.PhaseDone), []byte{9})
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s = openStore(t, dir)
	defer s.Close()
	runs, err := s.OpenRuns()
	if err != nil {
		t.Fatal(err)
	}
	if len(runs) != 1 || runs[0].ID != "a" || runs[0].Route != "route-1" ||
		runs[0].Phase != uint8(gamejobwar.PhaseFerry) || string(runs[0].Ledger) != "\x03" {
		t.Fatalf("OpenRuns = %+v, want only run a at its latest save", runs)
	}
}

/*
================
TestStoreRecentRuns
================
*/
func TestStoreRecentRuns(t *testing.T) {
	now := testNow
	s, err := Open(t.TempDir(), func() time.Time { return now })
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.SaveRun("old", "r", uint8(gamejobwar.PhaseDone), []byte{1})
	now = testNow.Add(2 * time.Hour)
	s.SaveRun("new", "r", uint8(gamejobwar.PhaseDone), []byte{2})
	s.SaveRun("open", "r", uint8(gamejobwar.PhaseRoad), []byte{3})
	// A later save of a done run keeps its first end time.
	now = testNow.Add(5 * time.Hour)
	s.SaveRun("old", "r", uint8(gamejobwar.PhaseDone), []byte{4})
	runs, err := s.RecentRuns(testNow.Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if len(runs) != 1 || runs[0].ID != "new" || !runs[0].EndedAt.Equal(testNow.Add(2*time.Hour)) {
		t.Fatalf("RecentRuns = %+v, want only run new", runs)
	}
}

/*
================
TestStoreDailyGold
================
*/
func TestStoreDailyGold(t *testing.T) {
	s := openStore(t, t.TempDir())
	defer s.Close()
	a, b, c := testPayout("r1", 1), testPayout("r1", 2), testPayout("r1", 3)
	addPayouts(t, s, a, b, c)
	if err := s.MarkPaid(a, 100, testNow); err != nil {
		t.Fatal(err)
	}
	if err := s.MarkPaid(b, 50, testNow.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err := s.MarkPaid(c, 70, testNow.Add(24*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if got := s.GoldPaidToday("acc", testNow); got != 150 {
		t.Fatalf("today = %d, want 150", got)
	}
	if got := s.GoldPaidToday("acc", testNow.Add(24*time.Hour)); got != 70 {
		t.Fatalf("tomorrow = %d, want 70", got)
	}
	if got := s.GoldPaidToday("other", testNow); got != 0 {
		t.Fatalf("other account = %d, want 0", got)
	}
}

/*
================
TestStoreAddPayoutsWritesThrough

No Flush and no Close: a second store on the same directory sees the rows.
================
*/
func TestStoreAddPayoutsWritesThrough(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir)
	addPayouts(t, s, testPayout("r1", 1), testPayout("r1", 2))
	again := openStore(t, dir)
	defer again.Close()
	if got := again.Unpaid(7); len(got) != 2 {
		t.Fatalf("reopened Unpaid = %+v, want both rows", got)
	}
	_ = s.Close()
}

/*
================
TestStorePaidNeverReturns

A row settled again after it was paid stays paid and counts no more gold.
================
*/
func TestStorePaidNeverReturns(t *testing.T) {
	s := openStore(t, t.TempDir())
	defer s.Close()
	p := testPayout("r1", 1)
	if err := s.MarkPaid(p, 100, testNow); err != nil {
		t.Fatal(err)
	}
	addPayouts(t, s, p)
	if err := s.Flush(); err != nil {
		t.Fatal(err)
	}
	if got := s.Unpaid(7); len(got) != 0 {
		t.Fatalf("Unpaid = %+v, want none", got)
	}
	if got := s.GoldPaidToday("acc", testNow); got != 100 {
		t.Fatalf("gold = %d, want 100", got)
	}
}

/*
================
TestStoreThiefSalesAndRows

A thief sale and a thief-sale row are written through: a reopened store
gives back the run's sales in sequence order (a duplicate seq ignored)
and its thief-sale rows, paid or not, without another run's or another
kind's.
================
*/
func TestStoreThiefSalesAndRows(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir)
	sale := func(seq int) gamejobwar.ThiefSale {
		return gamejobwar.ThiefSale{Seq: seq, Seller: 7, Micro: int64(seq) * gamejobwar.MicroStarsPerStar, Members: []int64{7, 8}}
	}
	for _, rec := range []struct {
		run  string
		sale gamejobwar.ThiefSale
	}{{"r1", sale(2)}, {"r1", sale(1)}, {"r2", sale(1)}, {"r1", sale(2)}} {
		if err := s.AddThiefSale(rec.run, rec.sale); err != nil {
			t.Fatal(err)
		}
	}
	row := func(run string, char int64, seq int) gamejobwar.Payout {
		p := testPayout(run, seq)
		p.CharID, p.Kind, p.Role, p.Reward = char, gamejobwar.PayoutThiefSale, gamejobwar.RoleThief,
			gamejobwar.Reward{Gold: 12_000_000, Honor: 2}
		return p
	}
	addPayouts(t, s, row("r1", 7, 1), row("r1", 8, 1), row("r1", 7, 2), row("r2", 7, 1), testPayout("r1", 9))
	if err := s.MarkPaid(row("r1", 7, 1), 12_000_000, testNow); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	reopened := openStore(t, dir)
	t.Cleanup(func() { _ = reopened.Close() })
	sales, err := reopened.ThiefSales("r1")
	if err != nil {
		t.Fatal(err)
	}
	if len(sales) != 2 || sales[0].Seq != 1 || sales[1].Seq != 2 || sales[1].Micro != 2*gamejobwar.MicroStarsPerStar ||
		len(sales[1].Members) != 2 {
		t.Fatalf("sales of r1 = %+v", sales)
	}
	rows, err := reopened.ThiefRows("r1")
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 3 || rows[0].CharID != 7 || rows[0].Seq != 1 || rows[1].Seq != 2 || rows[2].CharID != 8 ||
		rows[0].Reward.Honor != 2 || rows[0].Kind != gamejobwar.PayoutThiefSale {
		t.Fatalf("thief rows of r1 = %+v", rows)
	}
}

/*
================
TestStoreRunsRewardedOn

Per character, the runs that ended on the day and hold a payout row of
it: character 7 has two runs today (a, b), one yesterday (c) and one
still open; character 8 one. Rows still pending count (the read
flushes first).
================
*/
func TestStoreRunsRewardedOn(t *testing.T) {
	now := testNow.Add(-24 * time.Hour)
	s, err := Open(t.TempDir(), func() time.Time { return now })
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.SaveRun("c", "r", uint8(gamejobwar.PhaseDone), []byte{1})
	now = testNow
	s.SaveRun("a", "r", uint8(gamejobwar.PhaseDone), []byte{1})
	s.SaveRun("b", "r", uint8(gamejobwar.PhaseDone), []byte{1})
	s.SaveRun("open", "r", uint8(gamejobwar.PhaseRoad), []byte{1})
	other := testPayout("a", 1)
	other.CharID, other.Account = 8, "acc8"
	addPayouts(t, s, testPayout("a", 1), testPayout("a", 2), testPayout("b", 1), testPayout("c", 1),
		testPayout("open", 1), other)
	got, err := s.RunsRewardedOn(testNow)
	if err != nil {
		t.Fatalf("RunsRewardedOn: %v", err)
	}
	if len(got) != 2 || got[7] != 2 || got[8] != 1 {
		t.Fatalf("runs rewarded today = %v, want 7:2 8:1", got)
	}
}
