/*
===========================================================================

reputation_test.go - the temple area-point book and its wire frames

===========================================================================
*/
package pharaohtemple

import (
	"encoding/binary"
	"errors"
	"testing"
)

/*
================
TestEntranceState

No AP opens the hall to both unions, equal positive totals lock both
out, and a higher total opens it to that union alone.
================
*/
func TestEntranceState(t *testing.T) {
	t.Parallel()
	cases := []struct {
		hunter, robber int32
		want           uint8
	}{
		{0, 0, EntranceAll},
		{1, 1, EntranceNone},
		{500, 500, EntranceNone},
		{400, 0, EntranceHunter},
		{401, 400, EntranceHunter},
		{0, 400, EntranceThief},
		{399, 400, EntranceThief},
	}
	for _, c := range cases {
		if got := EntranceState(c.hunter, c.robber); got != c.want {
			t.Fatalf("EntranceState(%d, %d) = %d, want %d", c.hunter, c.robber, got, c.want)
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
TestEncodeTempleReputationSnapshot

The 0xB4DF mode-0 body carries both associations in slot order with
their state, zero schedule stamps and totals.
================
*/
func TestEncodeTempleReputationSnapshot(t *testing.T) {
	t.Parallel()
	standing := Standing{AnubisTraderHunter: 400, AnubisRobber: 0, HaroerisTraderHunter: 0, HaroerisRobber: 500}
	body := EncodeTempleReputationSnapshot(standing)
	if len(body) != 1+2*17 {
		t.Fatalf("snapshot length = %d, want 35", len(body))
	}
	if body[0] != 0 || body[1] != EntranceHunter || body[18] != EntranceThief {
		t.Fatalf("mode/states = %d/%d/%d", body[0], body[1], body[18])
	}
	for _, start := range []int{2, 6, 19, 23} {
		for i := 0; i < 4; i++ {
			if body[start+i] != 0 {
				t.Fatalf("schedule stamp at %d is not zero: %v", start, body[start:start+4])
			}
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
