/*
===========================================================================

fireworks_test.go - the limits of the firework shows, and their frame

===========================================================================
*/

package fireworks

import (
	"bytes"
	"encoding/hex"
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

const (
	testStart int64 = 1_798_761_600_000 // 2027-01-01 00:00 UTC
	testLast        = "2027-01-03"
)

/*
================
newShows
================
*/
func newShows(t *testing.T) *Shows {
	t.Helper()
	until, err := ParseLastDay(testLast)
	if err != nil {
		t.Fatal(err)
	}
	return New(until, func() uint32 { return 7 })
}

/*
================
ask

A request of one account, so many meters along its region's x axis.
================
*/
func ask(account string, meters float64, atMs int64) Request {
	return Request{Account: account, Name: "Player" + account, NowMs: testStart + atMs,
		At: simulation.Spawn{RegionID: 25000, X: meters * 10, Y: 12, Z: 100}}
}

/*
================
expectRefused
================
*/
func expectRefused(t *testing.T, shows *Shows, request Request, words string) {
	t.Helper()
	if _, answer, started := shows.Start(request); started || !strings.Contains(answer, words) {
		t.Fatalf("started %v with %q, want a refusal with %q", started, answer, words)
	}
}

/*
================
expectStarted
================
*/
func expectStarted(t *testing.T, shows *Shows, request Request) Show {
	t.Helper()
	show, answer, started := shows.Start(request)
	if !started {
		t.Fatalf("refused: %q", answer)
	}
	return show
}

/*
================
TestCrowdInOnePlaceGetsOneShow
================
*/
func TestCrowdInOnePlaceGetsOneShow(t *testing.T) {
	shows := newShows(t)
	started := 0
	for player := range 50 {
		if _, _, ok := shows.Start(ask(strconv.Itoa(player), float64(player), 0)); ok {
			started++
		}
	}
	if started != 1 || len(shows.Running(testStart)) != 1 {
		t.Fatalf("%d shows started by fifty players in one square, want 1", started)
	}
	over := ShowMs + tailMs
	expectRefused(t, shows, ask("late", 299, over-1), "already running")
	expectRefused(t, shows, ask("eager", 0, over), "just ended")
	expectStarted(t, shows, ask("next", 0, over+pauseMs))
}

/*
================
TestPlacesApartBurnTogetherUpToTheWorldsLimit
================
*/
func TestPlacesApartBurnTogetherUpToTheWorldsLimit(t *testing.T) {
	shows := newShows(t)
	for place := range MaxShows {
		show := expectStarted(t, shows, ask(strconv.Itoa(place), float64(place)*300, 0))
		if show.ID != uint32(place+1) || show.Seed != 7 {
			t.Fatalf("show %+v", show)
		}
	}
	expectRefused(t, shows, ask("seventh", MaxShows*300, 0), "many places")
	expectStarted(t, shows, ask("seventh", MaxShows*300, ShowMs+tailMs))
}

/*
================
TestOneAccountWaits
================
*/
func TestOneAccountWaits(t *testing.T) {
	shows := newShows(t)
	expectStarted(t, shows, ask("a", 0, 0))
	expectRefused(t, shows, ask("a", 5000, 1), "in 30 min")
	expectRefused(t, shows, ask("a", 5000, AccountWaitMs-1), "in 1 min")
	expectStarted(t, shows, ask("a", 5000, AccountWaitMs))
}

/*
================
TestRefusalsAreNotRepeated
================
*/
func TestRefusalsAreNotRepeated(t *testing.T) {
	shows := newShows(t)
	expectStarted(t, shows, ask("a", 0, 0))
	expectRefused(t, shows, ask("b", 0, 0), "already running")
	if _, answer, started := shows.Start(ask("b", 0, answerGapMs-1)); started || answer != "" {
		t.Fatalf("a repeated line was answered with %q", answer)
	}
	expectRefused(t, shows, ask("b", 0, answerGapMs), "already running")
}

/*
================
TestLastDayAndGM

Players stop at midnight UTC after the last day; a GM does not, nor does a
GM wait, but the place's limit holds for a GM too.
================
*/
func TestLastDayAndGM(t *testing.T) {
	shows := newShows(t)
	end := int64(3 * 24 * 3600 * 1000)
	expectStarted(t, shows, ask("a", 0, end-1))
	expectRefused(t, shows, ask("b", 5000, end), "over")
	gm := ask("gm", 5000, end)
	gm.GM = true
	expectStarted(t, shows, gm)
	expectRefused(t, shows, gm, "already running")
	gm.At.X += 2 * ShowRange
	gm.NowMs += answerGapMs
	expectStarted(t, shows, gm)
}

/*
================
TestRefusedPlaceStartsNothing
================
*/
func TestRefusedPlaceStartsNothing(t *testing.T) {
	shows := newShows(t)
	cave := ask("a", 0, 0)
	cave.Refused = "no sky"
	expectRefused(t, shows, cave, "no sky")
	expectStarted(t, shows, ask("a", 0, 0))
}

/*
================
TestRunningEndsWithTheShow
================
*/
func TestRunningEndsWithTheShow(t *testing.T) {
	shows := newShows(t)
	expectStarted(t, shows, ask("a", 0, 0))
	if len(shows.Running(testStart+ShowMs+tailMs-1)) != 1 || len(shows.Running(testStart+ShowMs+tailMs)) != 0 {
		t.Fatal("a show is told of exactly while it can be seen")
	}
}

/*
================
TestParseLastDay
================
*/
func TestParseLastDay(t *testing.T) {
	if until, err := ParseLastDay(testLast); err != nil || until != testStart+3*24*3600*1000 {
		t.Fatalf("until %d, %v", until, err)
	}
	for _, day := range []string{"on", "03.01.2027", "2027-13-01"} {
		if _, err := ParseLastDay(day); err == nil {
			t.Fatalf("%q was taken for a day", day)
		}
	}
}

/*
================
TestFrameLayout

The client's fireworks.ts decodes these bytes; they are frozen.
================
*/
func TestFrameLayout(t *testing.T) {
	show := Show{ID: 1, Seed: 0x01020304, StartMs: 1000, Starter: "Ann",
		At: simulation.Spawn{RegionID: 25000, X: 1, Y: 2, Z: -3}}
	frame := Frame(show, 3500)
	want, _ := hex.DecodeString("01000000" + "04030201" + "a861" + "0000803f" + "00000040" + "000040c0" + "c4090000" + "03416e6e")
	if frame.Opcode != 0x3FE6 || !bytes.Equal(frame.Payload, want) {
		t.Fatalf("frame %#x % x", frame.Opcode, frame.Payload)
	}
	if len(want) != showFixedBytes+len(show.Starter) {
		t.Fatal("the frame's fixed size is wrong")
	}
}
