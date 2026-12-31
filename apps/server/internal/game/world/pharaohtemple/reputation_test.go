/*
===========================================================================

reputation_test.go - the temple area-point book, its gate periods and its
wire frames

===========================================================================
*/
package pharaohtemple

import (
	"encoding/binary"
	"errors"
	"testing"
)

// Gate period window starts (Unix ms) for the tests: each opening uses a
// later window, as the schedule would.
const (
	periodFirst  = int64(1_000_000)
	periodSecond = int64(2_000_000)
	periodThird  = int64(3_000_000)
)

/*
================
TestGateState

A gate period opens to the higher union, and equal totals show all on
Anubis but leave Haroeris not possible; showAll forces show all.
================
*/
func TestGateState(t *testing.T) {
	t.Parallel()
	cases := []struct {
		area           Area
		hunter, robber int32
		showAll        bool
		want           uint8
	}{
		{AreaAnubis, 0, 0, false, EntranceAll},
		{AreaHaroeris, 0, 0, false, EntranceNone},
		{AreaAnubis, 500, 500, false, EntranceAll},
		{AreaHaroeris, 500, 500, false, EntranceNone},
		{AreaAnubis, 400, 0, false, EntranceHunter},
		{AreaHaroeris, 401, 400, false, EntranceHunter},
		{AreaAnubis, 0, 400, false, EntranceThief},
		{AreaHaroeris, 399, 400, false, EntranceThief},
		{AreaHaroeris, 500, 500, true, EntranceAll},
		{AreaAnubis, 0, 400, true, EntranceAll},
	}
	for _, c := range cases {
		if got := GateState(c.area, c.hunter, c.robber, c.showAll); got != c.want {
			t.Fatalf("GateState(%v, %d, %d, %v) = %d, want %d", c.area, c.hunter, c.robber, c.showAll, got, c.want)
		}
	}
}

/*
================
TestAwardKeepsTheFourTotalsApart

Both unions of both associations accumulate independently; bad awards
leave the standing alone.
================
*/
func TestAwardKeepsTheFourTotalsApart(t *testing.T) {
	t.Parallel()
	var saved Standing
	saves := 0
	book := NewBook(nil, func(_ string, standing Standing) error {
		saved = standing
		saves++
		return nil
	})
	if _, err := book.Award("s1", AreaAnubis, SideTraderHunter, 100); err != nil {
		t.Fatal(err)
	}
	if _, err := book.Award("s1", AreaAnubis, SideTraderHunter, 200); err != nil {
		t.Fatal(err)
	}
	if _, err := book.Award("s1", AreaAnubis, SideRobber, 500); err != nil {
		t.Fatal(err)
	}
	if _, err := book.Award("s1", AreaHaroeris, SideRobber, 1000); err != nil {
		t.Fatal(err)
	}
	want := Standing{AnubisTraderHunter: 300, AnubisRobber: 500, HaroerisRobber: 1000}
	if got := book.Standing("s1"); got != want {
		t.Fatalf("standing = %+v, want %+v", got, want)
	}
	if saved != want || saves != 4 {
		t.Fatalf("saved = %+v after %d saves, want %+v after 4", saved, saves, want)
	}
	for _, bad := range []struct {
		area Area
		side Side
		pts  int32
	}{
		{AreaAnubis, SideTraderHunter, 0},
		{AreaAnubis, SideTraderHunter, -1},
		{areaCount, SideTraderHunter, 1},
		{AreaAnubis, sideCount, 1},
		{AreaAnubis, SideTraderHunter, maxReputation - 300 + 1},
	} {
		if _, err := book.Award("s1", bad.area, bad.side, bad.pts); !errors.Is(err, ErrInvalidAward) {
			t.Fatalf("Award(%v, %v, %d) error = %v, want ErrInvalidAward", bad.area, bad.side, bad.pts, err)
		}
	}
	if got := book.Standing("s1"); got != want {
		t.Fatalf("bad award changed standing to %+v", got)
	}
}

/*
================
TestAwardSaveFailureKeepsThePreviousStanding

A failed save returns the store's error and leaves the standing at its
last kept value.
================
*/
func TestAwardSaveFailureKeepsThePreviousStanding(t *testing.T) {
	t.Parallel()
	failure := errors.New("disk full")
	book := NewBook(func(string) Standing {
		return Standing{AnubisTraderHunter: 100}
	}, func(string, Standing) error { return failure })
	current, err := book.Award("s1", AreaAnubis, SideTraderHunter, 50)
	if !errors.Is(err, failure) || current != (Standing{AnubisTraderHunter: 100}) {
		t.Fatalf("Award = (%+v, %v), want the loaded standing and the save error", current, err)
	}
	if got := book.Standing("s1"); got != (Standing{AnubisTraderHunter: 100}) {
		t.Fatalf("standing after failed save = %+v", got)
	}
}

/*
================
TestGatePeriodSetsStateAndResetsTotals

Opening a period computes the state byte from the area's totals,
zeroes and saves only that area's totals, and leaves the state in
memory until the close or the next period. The other area keeps its
totals and state. showAll overrides the comparison.
================
*/
func TestGatePeriodSetsStateAndResetsTotals(t *testing.T) {
	t.Parallel()
	var saved Standing
	saves := 0
	book := NewBook(nil, func(_ string, standing Standing) error {
		saved = standing
		saves++
		return nil
	})
	if _, err := book.Award("s1", AreaAnubis, SideTraderHunter, 400); err != nil {
		t.Fatal(err)
	}
	if _, err := book.Award("s1", AreaAnubis, SideRobber, 300); err != nil {
		t.Fatal(err)
	}
	if _, err := book.Award("s1", AreaHaroeris, SideTraderHunter, 100); err != nil {
		t.Fatal(err)
	}
	before := book.Snapshot("s1")
	if before.Anubis.State != EntranceNone || before.Anubis.Hunter != 400 || before.Anubis.Robber != 300 {
		t.Fatalf("Anubis before period = %+v, want state 0, totals 400/300", before.Anubis)
	}
	if before.Haroeris.State != EntranceNone || before.Haroeris.Hunter != 100 {
		t.Fatalf("Haroeris before period = %+v, want state 0, hunter 100", before.Haroeris)
	}
	next, opened, err := book.OpenPeriod("s1", AreaAnubis, false, periodFirst)
	if err != nil {
		t.Fatal(err)
	}
	if !opened {
		t.Fatal("first gate period reported not opened")
	}
	if want := (Standing{HaroerisTraderHunter: 100, AnubisPeriodStartMs: periodFirst, AnubisPeriodState: EntranceHunter}); next != want || saved != want {
		t.Fatalf("standing after Anubis period = %+v (saved %+v), want %+v", next, saved, want)
	}
	if saves != 4 {
		t.Fatalf("saves = %d, want 3 awards and 1 period", saves)
	}
	after := book.Snapshot("s1")
	if after.Anubis.State != EntranceHunter || after.Anubis.Hunter != 0 || after.Anubis.Robber != 0 {
		t.Fatalf("Anubis after period = %+v, want state 1 and zero totals", after.Anubis)
	}
	if after.Haroeris.State != EntranceNone || after.Haroeris.Hunter != 100 {
		t.Fatalf("Haroeris after Anubis period = %+v, want state 0 and hunter 100", after.Haroeris)
	}
	if _, err := book.Award("s1", AreaAnubis, SideRobber, 900); err != nil {
		t.Fatal(err)
	}
	kept := book.Snapshot("s1")
	if kept.Anubis.State != EntranceHunter || kept.Anubis.Robber != 900 {
		t.Fatalf("Anubis after new award = %+v, want state 1 kept with robber 900", kept.Anubis)
	}
	if _, opened, err := book.OpenPeriod("s1", AreaAnubis, false, periodSecond); err != nil || !opened {
		t.Fatalf("second period = opened %v, error %v", opened, err)
	}
	flipped := book.Snapshot("s1")
	if flipped.Anubis.State != EntranceThief || flipped.Anubis.Hunter != 0 || flipped.Anubis.Robber != 0 {
		t.Fatalf("Anubis after next period = %+v, want state 2 and zero totals", flipped.Anubis)
	}
	if _, err := book.Award("s1", AreaHaroeris, SideTraderHunter, 50); err != nil {
		t.Fatal(err)
	}
	if _, opened, err := book.OpenPeriod("s1", AreaHaroeris, true, periodThird); err != nil || !opened {
		t.Fatalf("third period = opened %v, error %v", opened, err)
	}
	shown := book.Snapshot("s1")
	if shown.Haroeris.State != EntranceAll || shown.Haroeris.Hunter != 0 || shown.Haroeris.Robber != 0 {
		t.Fatalf("Haroeris with showAll = %+v, want state 3 and zero totals", shown.Haroeris)
	}
}

/*
================
TestClosePeriodResetsStateKeepsTotals

Closing a pair's gates writes its memory state back to 0 while its
totals and opened period start stay; another area's state is untouched,
and an unknown area is ignored.
================
*/
func TestClosePeriodResetsStateKeepsTotals(t *testing.T) {
	t.Parallel()
	book := NewBook(nil, nil)
	if _, err := book.Award("s1", AreaAnubis, SideTraderHunter, 200); err != nil {
		t.Fatal(err)
	}
	if _, err := book.Award("s1", AreaHaroeris, SideRobber, 150); err != nil {
		t.Fatal(err)
	}
	if _, opened, err := book.OpenPeriod("s1", AreaAnubis, false, periodFirst); err != nil || !opened {
		t.Fatalf("Anubis period = opened %v, error %v", opened, err)
	}
	if _, opened, err := book.OpenPeriod("s1", AreaHaroeris, false, periodSecond); err != nil || !opened {
		t.Fatalf("Haroeris period = opened %v, error %v", opened, err)
	}
	if _, err := book.Award("s1", AreaAnubis, SideRobber, 75); err != nil {
		t.Fatal(err)
	}
	book.ClosePeriod("s1", AreaAnubis)
	book.ClosePeriod("s1", areaCount)
	after := book.Snapshot("s1")
	if after.Anubis.State != EntranceNone || after.Anubis.Hunter != 0 || after.Anubis.Robber != 75 {
		t.Fatalf("Anubis after close = %+v, want state 0 with robber 75 kept", after.Anubis)
	}
	if after.Haroeris.State != EntranceThief || after.Haroeris.Robber != 0 {
		t.Fatalf("Haroeris after Anubis close = %+v, want state 2 kept", after.Haroeris)
	}
	if got := book.Standing("s1").PeriodStart(AreaAnubis); got != periodFirst {
		t.Fatalf("Anubis period start after close = %d, want %d", got, periodFirst)
	}
}

/*
================
TestRestartKeepsTotalsButResetsStates

The totals persist through the save seam; a fresh book shows state 0 for
both areas until a tick of the open window restores its period's.
================
*/
func TestRestartKeepsTotalsButResetsStates(t *testing.T) {
	t.Parallel()
	saved := map[string]Standing{}
	load := func(division string) Standing { return saved[division] }
	save := func(division string, standing Standing) error {
		saved[division] = standing
		return nil
	}
	book := NewBook(load, save)
	if _, err := book.Award("s1", AreaHaroeris, SideRobber, 200); err != nil {
		t.Fatal(err)
	}
	if _, opened, err := book.OpenPeriod("s1", AreaHaroeris, false, periodFirst); err != nil || !opened {
		t.Fatalf("Haroeris period = opened %v, error %v", opened, err)
	}
	if _, err := book.Award("s1", AreaAnubis, SideTraderHunter, 75); err != nil {
		t.Fatal(err)
	}
	before := book.Snapshot("s1")
	if before.Haroeris.State != EntranceThief || before.Anubis.Hunter != 75 {
		t.Fatalf("snapshot before restart = %+v", before)
	}
	restarted := NewBook(load, save)
	after := restarted.Snapshot("s1")
	if after.Anubis.State != EntranceNone || after.Haroeris.State != EntranceNone {
		t.Fatalf("states after restart = %d/%d, want 0/0", after.Anubis.State, after.Haroeris.State)
	}
	if after.Anubis.Hunter != 75 || after.Haroeris.Robber != 0 {
		t.Fatalf("totals after restart = %+v, want kept Anubis hunter 75", after)
	}
}

/*
================
TestRestartInsideAWindowKeepsItsAwards

The opened period's start is saved with the reset it caused: a book
rebuilt from the store mid-window does not open that window again, so
the awards since the first opening survive, and it answers the state that
opening decided. The next window still opens.
================
*/
func TestRestartInsideAWindowKeepsItsAwards(t *testing.T) {
	t.Parallel()
	saved := map[string]Standing{}
	load := func(division string) Standing { return saved[division] }
	save := func(division string, standing Standing) error {
		saved[division] = standing
		return nil
	}
	book := NewBook(load, save)
	if _, err := book.Award("s1", AreaAnubis, SideTraderHunter, 500); err != nil {
		t.Fatal(err)
	}
	if _, opened, err := book.OpenPeriod("s1", AreaAnubis, false, periodFirst); err != nil || !opened {
		t.Fatalf("Anubis period = opened %v, error %v", opened, err)
	}
	if _, err := book.Award("s1", AreaAnubis, SideRobber, 200); err != nil {
		t.Fatal(err)
	}
	restarted := NewBook(load, save)
	kept, opened, err := restarted.OpenPeriod("s1", AreaAnubis, false, periodFirst)
	if err != nil {
		t.Fatal(err)
	}
	if opened {
		t.Fatal("restart inside the window reported a fresh period")
	}
	if got := restarted.Snapshot("s1").Anubis.State; got != EntranceHunter {
		t.Fatalf("state after a restart in the window = %d, want the opening's %d", got, EntranceHunter)
	}
	if kept.AnubisRobber != 200 || saved["s1"].AnubisRobber != 200 {
		t.Fatalf("robber after reopening the same window = %d (saved %d), want 200 kept", kept.AnubisRobber, saved["s1"].AnubisRobber)
	}
	next, opened, err := restarted.OpenPeriod("s1", AreaAnubis, false, periodSecond)
	if err != nil || !opened {
		t.Fatalf("next period = opened %v, error %v", opened, err)
	}
	if next.AnubisRobber != 0 || next.AnubisPeriodStartMs != periodSecond {
		t.Fatalf("standing after the next window = %+v, want reset with start %d", next, periodSecond)
	}
	if got := restarted.Snapshot("s1").Anubis.State; got != EntranceThief {
		t.Fatalf("state after the next window = %d, want %d (robber 200 led)", got, EntranceThief)
	}
}

/*
================
TestGatePeriodNeedsAStart

Zero is the never-opened mark, so a period without a window start is
refused and changes nothing.
================
*/
func TestGatePeriodNeedsAStart(t *testing.T) {
	t.Parallel()
	book := NewBook(func(string) Standing { return Standing{AnubisTraderHunter: 100} }, nil)
	if _, opened, err := book.OpenPeriod("s1", AreaAnubis, false, 0); opened || !errors.Is(err, ErrInvalidPeriod) {
		t.Fatalf("zero start = opened %v, error %v, want ErrInvalidPeriod", opened, err)
	}
	if got := book.Standing("s1"); got != (Standing{AnubisTraderHunter: 100}) {
		t.Fatalf("standing after a refused period = %+v", got)
	}
}

/*
================
TestGatePeriodFailureKeepsTheStanding

A failed save leaves the totals and the previous state alone; an
unknown area is refused.
================
*/
func TestGatePeriodFailureKeepsTheStanding(t *testing.T) {
	t.Parallel()
	failure := errors.New("store closed")
	book := NewBook(func(string) Standing {
		return Standing{AnubisTraderHunter: 100, AnubisRobber: 50}
	}, func(string, Standing) error { return failure })
	if _, opened, err := book.OpenPeriod("s1", AreaAnubis, false, periodFirst); opened || !errors.Is(err, failure) {
		t.Fatalf("OpenPeriod = opened %v, error %v, want store error and not opened", opened, err)
	}
	if got := book.Standing("s1"); got != (Standing{AnubisTraderHunter: 100, AnubisRobber: 50}) {
		t.Fatalf("standing after failed period = %+v", got)
	}
	if got := book.Snapshot("s1").Anubis.State; got != EntranceNone {
		t.Fatalf("state after failed period = %d, want 0", got)
	}
	if _, opened, err := book.OpenPeriod("s1", areaCount, false, periodFirst); opened || !errors.Is(err, ErrInvalidArea) {
		t.Fatalf("invalid area = opened %v, error %v, want ErrInvalidArea", opened, err)
	}
	var nilBook *Book
	if _, opened, err := nilBook.OpenPeriod("s1", AreaAnubis, false, periodFirst); opened || !errors.Is(err, ErrInvalidArea) {
		t.Fatalf("nil book = opened %v, error %v, want ErrInvalidArea", opened, err)
	}
}

/*
================
TestEncodeTempleReputationSnapshot

The 0xB4DF mode-0 body carries both associations in slot order with
their state, two schedule stamps and totals.
================
*/
func TestEncodeTempleReputationSnapshot(t *testing.T) {
	t.Parallel()
	snapshot := Snapshot{
		Anubis: Entry{
			State: EntranceHunter, Start: [4]byte{12, 5, 20, 30}, End: [4]byte{12, 6, 4, 0},
			Hunter: 400, Robber: 0,
		},
		Haroeris: Entry{
			State: EntranceThief, Start: [4]byte{1, 2, 3, 4}, End: [4]byte{5, 6, 7, 8},
			Hunter: 0, Robber: 500,
		},
	}
	body := EncodeTempleReputationSnapshot(snapshot)
	if len(body) != 1+2*17 {
		t.Fatalf("snapshot length = %d, want 35", len(body))
	}
	if body[0] != 0 || body[1] != EntranceHunter || body[18] != EntranceThief {
		t.Fatalf("mode/states = %d/%d/%d", body[0], body[1], body[18])
	}
	for index, want := range [][4]byte{
		{12, 5, 20, 30}, {12, 6, 4, 0}, {1, 2, 3, 4}, {5, 6, 7, 8},
	} {
		starts := []int{2, 6, 19, 23}
		got := body[starts[index] : starts[index]+4]
		if string(got) != string(want[:]) {
			t.Fatalf("schedule stamp %d = %v, want %v", index, got, want)
		}
	}
	if got := binary.LittleEndian.Uint32(body[10:14]); got != 400 {
		t.Fatalf("Anubis hunter = %d, want 400", got)
	}
	if got := binary.LittleEndian.Uint32(body[14:18]); got != 0 {
		t.Fatalf("Anubis robber = %d, want 0", got)
	}
	if got := binary.LittleEndian.Uint32(body[27:31]); got != 0 {
		t.Fatalf("Haroeris hunter = %d, want 0", got)
	}
	if got := binary.LittleEndian.Uint32(body[31:35]); got != 500 {
		t.Fatalf("Haroeris robber = %d, want 500", got)
	}
}

/*
================
TestDecodeTempleReputationRequest

The icon click is the one-byte tag 1; other tags and short bodies are
not the ask.
================
*/
func TestDecodeTempleReputationRequest(t *testing.T) {
	t.Parallel()
	if !DecodeTempleReputationRequest([]byte{1}) {
		t.Fatal("tag 1 was refused")
	}
	for _, body := range [][]byte{nil, {}, {0}, {2}, {1, 0}, {0, 0, 0, 0}} {
		if DecodeTempleReputationRequest(body) {
			t.Fatalf("body %v was accepted", body)
		}
	}
}

/*
================
TestAssociationAndJobMappings

The two APType strings name the two areas; job 1 and 3 count for
Trader/Hunter, job 2 for Robber, and every other job counts for none.
================
*/
func TestAssociationAndJobMappings(t *testing.T) {
	t.Parallel()
	for name, want := range map[string]Area{
		AssociationAnubis: AreaAnubis, AssociationHaroeris: AreaHaroeris,
	} {
		got, ok := AreaForAssociation(name)
		if !ok || got != want {
			t.Fatalf("AreaForAssociation(%q) = (%v, %v), want %v", name, got, ok, want)
		}
	}
	if _, ok := AreaForAssociation("TEMPLE_OTHER"); ok {
		t.Fatal("unknown association was accepted")
	}
	for job, want := range map[uint8]Side{1: SideTraderHunter, 3: SideTraderHunter, 2: SideRobber} {
		got, ok := SideForJob(job)
		if !ok || got != want {
			t.Fatalf("SideForJob(%d) = (%v, %v), want %v", job, got, ok, want)
		}
	}
	for _, job := range []uint8{0, 4, 255} {
		if _, ok := SideForJob(job); ok {
			t.Fatalf("SideForJob(%d) accepted, want no union", job)
		}
	}
}

/*
================
TestEntranceAdmits

The state byte against every job: 1 admits Trader and Hunter, 2 Thief,
3 anyone, and 0 or an unknown byte no one.
================
*/
func TestEntranceAdmits(t *testing.T) {
	t.Parallel()
	for state, want := range map[uint8][4]bool{
		EntranceNone:   {false, false, false, false},
		EntranceHunter: {false, true, false, true},
		EntranceThief:  {false, false, true, false},
		EntranceAll:    {true, true, true, true},
		4:              {false, false, false, false},
	} {
		for job := range want {
			if got := EntranceAdmits(state, uint8(job)); got != want[job] {
				t.Errorf("state %d, job %d admitted = %v, want %v", state, job, got, want[job])
			}
		}
	}
}
