/*
===========================================================================

schedule_stamps_test.go - the 0xB4DF row's schedule stamps follow the
association's daily windows

===========================================================================
*/
package pharaohtemple

import (
	"testing"
	"time"
)

/*
================
TestAreaSchedule

Each association reads its own pair's schedule define.
================
*/
func TestAreaSchedule(t *testing.T) {
	t.Parallel()
	if define, ok := AreaSchedule(AreaAnubis); !ok || define != ScheduleAnubisIsis {
		t.Fatalf("AreaSchedule(Anubis) = (%d, %v), want %d", define, ok, ScheduleAnubisIsis)
	}
	if define, ok := AreaSchedule(AreaHaroeris); !ok || define != ScheduleHaroerisSeth {
		t.Fatalf("AreaSchedule(Haroeris) = (%d, %v), want %d", define, ok, ScheduleHaroerisSeth)
	}
	if _, ok := AreaSchedule(areaCount); ok {
		t.Fatal("AreaSchedule accepted an unknown area")
	}
}

/*
================
TestReputationStamps

The first stamp is the next window's opening and the second the latest
opening at or before now, both shifted by the world open time; the two
windows compare so the first is the earliest next and the second the
latest opening.
================
*/
func TestReputationStamps(t *testing.T) {
	t.Parallel()
	loc := time.UTC
	cases := []struct {
		name  string
		area  Area
		now   time.Time
		start [4]byte
		end   [4]byte
	}{
		{
			name: "Anubis between windows", area: AreaAnubis,
			now:   time.Date(2026, 11, 24, 10, 0, 0, 0, loc),
			start: [4]byte{11, 24, 11, 30}, end: [4]byte{11, 24, 2, 0},
		},
		{
			name: "Anubis inside the first window", area: AreaAnubis,
			now:   time.Date(2026, 11, 24, 3, 0, 0, 0, loc),
			start: [4]byte{11, 24, 11, 30}, end: [4]byte{11, 24, 2, 0},
		},
		{
			name: "Anubis inside the second window", area: AreaAnubis,
			now:   time.Date(2026, 11, 24, 12, 0, 0, 0, loc),
			start: [4]byte{11, 25, 2, 0}, end: [4]byte{11, 24, 11, 30},
		},
		{
			name: "Anubis at the window end", area: AreaAnubis,
			now:   time.Date(2026, 11, 24, 13, 0, 0, 0, loc),
			start: [4]byte{11, 25, 2, 0}, end: [4]byte{11, 24, 11, 30},
		},
		{
			name: "Anubis at the window start", area: AreaAnubis,
			now:   time.Date(2026, 11, 24, 1, 30, 0, 0, loc),
			start: [4]byte{11, 24, 11, 30}, end: [4]byte{11, 24, 2, 0},
		},
		{
			name: "Haroeris between windows", area: AreaHaroeris,
			now:   time.Date(2026, 11, 24, 10, 0, 0, 0, loc),
			start: [4]byte{11, 24, 13, 0}, end: [4]byte{11, 24, 3, 30},
		},
	}
	for _, c := range cases {
		start, end := ReputationStamps(c.area, c.now, loc)
		if start != c.start || end != c.end {
			t.Errorf("%s: stamps = %v / %v, want %v / %v", c.name, start, end, c.start, c.end)
		}
	}
	zero := [4]byte{}
	if start, end := ReputationStamps(areaCount, time.Date(2026, 11, 24, 10, 0, 0, 0, loc), loc); start != zero || end != zero {
		t.Fatalf("unknown area stamps = %v / %v, want zeros", start, end)
	}
	shard := time.FixedZone("shard", 3*3600)
	start, end := ReputationStamps(AreaAnubis, time.Date(2026, 11, 23, 23, 30, 0, 0, time.UTC), shard)
	if start != ([4]byte{11, 24, 11, 30}) || end != ([4]byte{11, 24, 2, 0}) {
		t.Fatalf("stamps in shard zone = %v / %v, want 11-24 11:30 / 11-24 02:00", start, end)
	}
}

/*
================
TestStampTimeRollsOverMidnight

A window close to midnight advances the calendar date before the stamp
reads its month, day, hour and minute.
================
*/
func TestStampTimeRollsOverMidnight(t *testing.T) {
	t.Parallel()
	at := time.Date(2026, 12, 31, 23, 45, 0, 0, time.UTC).Add(OpenAfter)
	if got, want := stampTime(at, time.UTC), [4]byte{1, 1, 0, 15}; got != want {
		t.Fatalf("stamp across the year boundary = %v, want %v", got, want)
	}
}
