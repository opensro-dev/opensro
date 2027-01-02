/*
===========================================================================

honorfeed_test.go - the Job Honor ranking feed (#3530)

A session's first poll sends its snapshot; an unchanged board sends
nothing until the next poll and nothing when the board is unchanged;
a hidden alias drops its row from the board and the viewer's place;
the own standing follows the viewer's strongest standing.

===========================================================================
*/
package honorfeed

import (
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/platform/jobhonor"
)

// feedNow is the frozen instant every fake reads.
var feedNow = time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC)

// fakeFeed is the feed's doors with swappable standings.
type fakeFeed struct {
	current  []jobhonor.Standing
	previous []jobhonor.Standing
	end      time.Time
	used     int
	points   map[int64]map[int]int64
	alias    func(characterID int64, job int) (string, bool)
}

func (f *fakeFeed) sources() Sources {
	return Sources{
		Current:  func() ([]jobhonor.Standing, error) { return f.current, nil },
		Previous: func() ([]jobhonor.Standing, time.Time, error) { return f.previous, f.end, nil },
		Alias: func(characterID int64, job int) (string, bool) {
			if f.alias != nil {
				return f.alias(characterID, job)
			}
			switch characterID {
			case 1:
				return "Alpha", true
			case 2:
				return "Beta", true
			}
			return "", false
		},
		Account: func(characterID int64) (string, bool) {
			if characterID == 1 {
				return "acct-one", true
			}
			return "acct", true
		},
		Points: func(characterID int64, from, to time.Time) (map[int]int64, error) {
			return f.points[characterID], nil
		},
		Used: func(string) int { return f.used },
		Now:  func() time.Time { return feedNow },
	}
}

// snapshotRead is one payload's visible rows and own block.
type snapshotRead struct {
	current  []string
	previous []string
	present  bool
	place    int
}

// readSnapshot walks the header, both periods' rows and the own block.
func readSnapshot(t *testing.T, payload []byte) snapshotRead {
	t.Helper()
	off := 24
	rowCount := func() int {
		n := int(binary.LittleEndian.Uint16(payload[off:]))
		off += 2
		return n
	}
	rows := func() []string {
		n := rowCount()
		aliases := make([]string, 0, n)
		for i := 0; i < n; i++ {
			off++ // job
			length := int(payload[off])
			off++
			aliases = append(aliases, string(payload[off:off+length]))
			off += length + 4 + 2 // alias, points, tiers
		}
		return aliases
	}
	out := snapshotRead{current: rows(), previous: rows()}
	out.present = payload[off] == 1
	off++
	if out.present {
		off++ // job
		out.place = int(binary.LittleEndian.Uint16(payload[off:]))
	}
	return out
}

// snapshotTail reads the own block at the end of a snapshot payload.
func snapshotTail(t *testing.T, payload []byte) (place, capLeft int) {
	t.Helper()
	// header: 3 x u64 + u16 count
	off := 24
	count := int(binary.LittleEndian.Uint16(payload[off:]))
	off += 2
	for period := 0; period < 2; period++ {
		for i := 0; i < count; i++ {
			off++ // job
			n := int(payload[off])
			off += 1 + n + 4 + 2 // alias, points, tiers
		}
		if period == 0 {
			count = int(binary.LittleEndian.Uint16(payload[off:]))
			off += 2
		}
	}
	if payload[off] != 1 {
		t.Fatalf("own present = %d, want 1", payload[off])
	}
	off++
	off++ // job
	place = int(binary.LittleEndian.Uint16(payload[off:]))
	off += 2
	off += 2 // tiers
	capLeft = int(binary.LittleEndian.Uint32(payload[off:]))
	return place, capLeft
}

func TestTickSendsOnFirstSightAndOnChange(t *testing.T) {
	f := &fakeFeed{
		current: []jobhonor.Standing{
			{CharacterID: 1, Job: jobhonor.JobTrader, Points: 300},
			{CharacterID: 2, Job: jobhonor.JobThief, Points: 100},
			{CharacterID: 3, Job: jobhonor.JobThief, Points: 999},
		},
		end:    feedNow.AddDate(0, 0, -7),
		used:   250,
		points: map[int64]map[int]int64{1: {jobhonor.JobTrader: 40}},
	}
	feed := New(f.sources())
	sessions := []Session{{ID: "s1", CharacterID: 1}}
	out := feed.Tick(0, sessions)
	payload, sent := out["s1"]
	if !sent {
		t.Fatal("the first poll sent nothing")
	}
	// The hidden character (no alias) holds no row: the viewer's
	// 300 points rank first even though 999 were scored invisibly,
	// and the account's 250 kept points leave 750 of the cap.
	if place, capLeft := snapshotTail(t, payload); place != 1 || capLeft != jobhonor.DailyCap-250 {
		t.Fatalf("own place/capLeft = %d/%d, want 1/%d", place, capLeft, jobhonor.DailyCap-250)
	}
	// Between polls nothing is composed.
	if out := feed.Tick(1, sessions); out != nil {
		t.Fatal("a tick inside the poll interval sent a snapshot")
	}
	// The same board at the next poll sends nothing.
	if out := feed.Tick(pollIntervalMs, sessions); len(out) != 0 {
		t.Fatal("an unchanged board resent its snapshot")
	}
	// A moved board resends.
	f.current[1].Points = 400
	if out := feed.Tick(2*pollIntervalMs, sessions); out["s1"] == nil {
		t.Fatal("a changed board sent nothing")
	}
	// A session first seen late gets its own snapshot; the existing
	// one is not disturbed.
	out = feed.Tick(3*pollIntervalMs, []Session{{ID: "s1", CharacterID: 1}, {ID: "s2", CharacterID: 2}})
	if out["s2"] == nil || out["s1"] != nil {
		t.Fatal("a new session did not get a first snapshot")
	}
	// A vanished session is forgotten: it is a first sight again.
	feed.Tick(4*pollIntervalMs, sessions)
	out = feed.Tick(5*pollIntervalMs, []Session{{ID: "s1", CharacterID: 1}, {ID: "s2", CharacterID: 2}})
	if out["s2"] == nil {
		t.Fatal("a returned session was not treated as a first sight")
	}
}

/*
================
TestLateJoinAndVisibility

A session entering later gets its own snapshot with its own standing, the
earlier session is not resent, and a public-hidden or alias-less character
holds no row in either period and no own place while its own block still
carries the account's cap.
================
*/
func TestLateJoinAndVisibility(t *testing.T) {
	aliases := map[int64]map[int]string{
		1: {jobhonor.JobTrader: "Alpha"},
		2: {jobhonor.JobThief: "Beta"},
		4: {jobhonor.JobTrader: "Gamma"},
	}
	f := &fakeFeed{
		current: []jobhonor.Standing{
			{CharacterID: 1, Job: jobhonor.JobTrader, Points: 300},
			{CharacterID: 2, Job: jobhonor.JobThief, Points: 200},
			{CharacterID: 3, Job: jobhonor.JobThief, Points: 999},
			{CharacterID: 4, Job: jobhonor.JobTrader, Points: 100},
		},
		previous: []jobhonor.Standing{
			{CharacterID: 2, Job: jobhonor.JobThief, Points: 150},
			{CharacterID: 3, Job: jobhonor.JobThief, Points: 999},
		},
		end:  feedNow.AddDate(0, 0, -7),
		used: 250,
		alias: func(characterID int64, job int) (string, bool) {
			name, ok := aliases[characterID][job]
			return name, ok
		},
	}
	feed := New(f.sources())
	out := feed.Tick(0, []Session{{ID: "s1", CharacterID: 1}})
	first := readSnapshot(t, out["s1"])
	if len(first.current) != 3 || first.current[0] != "Alpha" || first.current[1] != "Beta" ||
		first.current[2] != "Gamma" {
		t.Fatalf("current rows = %v, want the three visible aliases", first.current)
	}
	if len(first.previous) != 1 || first.previous[0] != "Beta" {
		t.Fatalf("previous rows = %v, want only Beta", first.previous)
	}
	if !first.present || first.place != 1 {
		t.Fatalf("viewer own = present %v place %d, want 1", first.present, first.place)
	}
	// A late session (Gamma, third place) and a hidden viewer (character 3,
	// whose 999 points hold no row) enter at the next poll.
	out = feed.Tick(pollIntervalMs, []Session{
		{ID: "s1", CharacterID: 1},
		{ID: "s2", CharacterID: 4},
		{ID: "s3", CharacterID: 3},
	})
	if out["s1"] != nil {
		t.Fatal("the earlier session was resent an unchanged snapshot")
	}
	late := readSnapshot(t, out["s2"])
	if !late.present || late.place != 3 {
		t.Fatalf("late viewer own = present %v place %d, want 3", late.present, late.place)
	}
	if len(late.current) != 3 || late.current[2] != "Gamma" {
		t.Fatalf("late viewer rows = %v, want the visible board", late.current)
	}
	hidden := readSnapshot(t, out["s3"])
	if !hidden.present || hidden.place != 0 {
		t.Fatalf("hidden viewer own = present %v place %d, want present and no place", hidden.present, hidden.place)
	}
	if len(hidden.current) != 3 || len(hidden.previous) != 1 {
		t.Fatalf("hidden viewer rows = %v / %v, want no hidden row", hidden.current, hidden.previous)
	}
}

/*
================
TestAnUnchangedBoardIsNotResentAsTheClockRuns

The payload opens with the server clock, so every poll's bytes differ. Only
a change behind the clock is worth a frame.
================
*/
func TestAnUnchangedBoardIsNotResentAsTheClockRuns(t *testing.T) {
	feed := &fakeFeed{current: []jobhonor.Standing{{CharacterID: 1, Job: jobhonor.JobTrader, Points: 10, Rank: 1, Tier: jobhonor.TierKing}}}
	sources := feed.sources()
	at := feedNow
	sources.Now = func() time.Time { return at }
	service := New(sources)
	sessions := []Session{{ID: "s", CharacterID: 1}}
	poll := func() int {
		at = at.Add(pollIntervalMs * time.Millisecond)
		return len(service.Tick(at.UnixMilli(), sessions))
	}
	if got := poll(); got != 1 {
		t.Fatalf("first sight sent %d snapshots, want 1", got)
	}
	if got := poll(); got != 0 {
		t.Fatalf("an unchanged board was sent again (%d)", got)
	}
	feed.current[0].Points = 25
	if got := poll(); got != 1 {
		t.Fatalf("a moved board sent %d snapshots, want 1", got)
	}
}
