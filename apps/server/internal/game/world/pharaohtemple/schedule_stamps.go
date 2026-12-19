/*
===========================================================================

schedule_stamps.go - the 0xB4DF row's two schedule stamps (#5994)

Port-only, not native to v1.150: the v1.696 client's Temple area Point
window shows each association's AP period between the latest window
start and the next one. The v1.188 shard server fills the row's two
four-byte stamps (month, day, hour, minute in shard local time) from the
association's daily schedule:

	first stamp   the start of the next window still ahead (the next
	              entering time, and the AP period's close)

	second stamp  the start of the latest window at or before now (the
	              AP period's opening)

Both add the schedule's world open time (thirty minutes when the row
carries no override), the same offset that opens the sanctum gates
(OpenAfter). The v1.696 client displays the first stamp under "Next
Entering time confirm" and prints the second then the first around " ~ "
under "AP". The two windows of a define are compared so the first stamp
is the earliest next window and the second the latest opening.

The port's windows carry no date range, so the reference shard's date
clamp on the schedule rows has nothing to trim here; local time is the
shard's local time, like the sanctum gates read it.

===========================================================================
*/
package pharaohtemple

import (
	"time"

	"opensro.online/server/internal/game/world/schedule"
)

// The stamp's four bytes: month (1-12), day, hour and minute.
const (
	stampMonth  = 0
	stampDay    = 1
	stampHour   = 2
	stampMinute = 3
)

/*
================
AreaSchedule

The schedule define whose windows gate one association's AP period: the
Anubis & Isis windows for Anubis, the Haroeris & Seth windows for
Haroeris.
================
*/
func AreaSchedule(area Area) (int, bool) {
	switch area {
	case AreaAnubis:
		return ScheduleAnubisIsis, true
	case AreaHaroeris:
		return ScheduleHaroerisSeth, true
	}
	return 0, false
}

/*
================
dailyStart

One daily window's start on now's local calendar date.
================
*/
func dailyStart(window schedule.Window, now time.Time, loc *time.Location) time.Time {
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc)
	return day.Add(time.Duration(window.StartSecond) * time.Second)
}

/*
================
previousWindowStart

The start of the latest occurrence of one daily window at or before
now: today's start once it has been reached, yesterday's start while
still ahead.
================
*/
func previousWindowStart(window schedule.Window, now time.Time, loc *time.Location) time.Time {
	today := dailyStart(window, now, loc)
	if !now.Before(today) {
		return today
	}
	return today.AddDate(0, 0, -1)
}

/*
================
nextWindowStart

The start of the first occurrence of one daily window strictly after
now: today's start while still ahead, tomorrow's start once it has been
reached.
================
*/
func nextWindowStart(window schedule.Window, now time.Time, loc *time.Location) time.Time {
	today := dailyStart(window, now, loc)
	if now.Before(today) {
		return today
	}
	return today.AddDate(0, 0, 1)
}

/*
================
stampTime

One stamp's month, day, hour and minute bytes in the shard's local time.
================
*/
func stampTime(t time.Time, loc *time.Location) [4]byte {
	t = t.In(loc)
	var stamp [4]byte
	stamp[stampMonth] = byte(int(t.Month()))
	stamp[stampDay] = byte(t.Day())
	stamp[stampHour] = byte(t.Hour())
	stamp[stampMinute] = byte(t.Minute())
	return stamp
}

/*
================
ReputationStamps

The two 0xB4DF schedule stamps of one association at now, read in loc:
the next window's start (Start, wire first, the client's next entering
time) then the latest window start at or before now (End, wire second,
the AP period's opening), both shifted by the world open time. An
unknown area or a define without windows answers zeros, as the
reference server fails the check instead of advertising a time.
================
*/
func ReputationStamps(area Area, now time.Time, loc *time.Location) (start, end [4]byte) {
	define, ok := AreaSchedule(area)
	if !ok {
		return start, end
	}
	windows := Windows(define)
	if len(windows) == 0 {
		return start, end
	}
	var previous, next time.Time
	for index, window := range windows {
		closed := previousWindowStart(window, now, loc)
		ahead := nextWindowStart(window, now, loc)
		if index == 0 || closed.After(previous) {
			previous = closed
		}
		if index == 0 || ahead.Before(next) {
			next = ahead
		}
	}
	return stampTime(next.Add(OpenAfter), loc), stampTime(previous.Add(OpenAfter), loc)
}
