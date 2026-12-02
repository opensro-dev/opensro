/*
===========================================================================

schedule.go - when the next run starts, and whether runs can collide

NextOccurrence reads the data file's slots (config.go) on the shard's
local wall clock, so a DST change day still starts at the slot's time.
CheckOverlap turns slots into world/schedule windows (a daily window, or
one weekly window per listed weekday) and refuses a schedule where one run is still walking when the
next begins.

Port-only, not native.

===========================================================================
*/
package jobwar

import (
	"fmt"
	"slices"
	"sort"
	"time"

	"opensro.online/server/internal/game/world/schedule"
)

const (
	daysPerWeek    = 7
	minutesPerHour = 60
	// overlapHorizonDays covers one full week plus the wrap onto the next,
	// so a Saturday night run is compared with Sunday morning's.
	overlapHorizonDays = 2 * daysPerWeek
)

/*
================
Occurrence

One scheduled start: the slot and the instant it begins.
================
*/
type Occurrence struct {
	Slot  Slot
	Start time.Time
}

/*
================
slotWindows

The windows one slot stands for: one daily window, or one weekly window
per listed weekday.
================
*/
func slotWindows(s Slot) []schedule.Window {
	second := int(s.At / time.Second)
	if len(s.Days) == 0 {
		return []schedule.Window{{Every: schedule.Daily, StartSecond: second}}
	}
	windows := make([]schedule.Window, 0, len(s.Days))
	for _, day := range s.Days {
		windows = append(windows, schedule.Window{Every: schedule.Weekly, Day: day, StartSecond: second})
	}
	return windows
}

/*
================
slotStart

The slot's start on the local calendar day offset days after now's: the
wall clock time, so a DST change day still starts at 20:00 (a Window adds
seconds to midnight and would land an hour off). ok is false when the
slot does not run that weekday.
================
*/
func slotStart(s Slot, now time.Time, offset int, loc *time.Location) (start time.Time, ok bool) {
	y, m, d := now.In(loc).Date()
	day := time.Date(y, m, d+offset, 0, 0, 0, 0, loc)
	if len(s.Days) > 0 && !slices.Contains(s.Days, day.Weekday()) {
		return time.Time{}, false
	}
	at := int(s.At / time.Minute)
	return time.Date(day.Year(), day.Month(), day.Day(), at/minutesPerHour, at%minutesPerHour, 0, 0, loc), true
}

/*
================
NextOccurrence

The first start strictly after now, read in loc, over every slot; the
earlier slot wins a tie. ok is false for an empty schedule. Starts are
wall clock times (slotStart), not midnight plus an offset.
================
*/
func NextOccurrence(cfg Config, now time.Time, loc *time.Location) (Occurrence, bool) {
	var best Occurrence
	found := false
	for _, slot := range cfg.Schedule {
		for offset := 0; offset <= daysPerWeek; offset++ {
			start, ok := slotStart(slot, now, offset, loc)
			if !ok || !start.After(now) {
				continue
			}
			if !found || start.Before(best.Start) {
				best, found = Occurrence{Slot: slot, Start: start}, true
			}
			break
		}
	}
	return best, found
}

/*
================
CheckOverlap

Refuses a schedule where a run is still walking when the next one starts,
the week's wrap included. durations is each route's EstimateDuration; a
scheduled route without one refuses too.
================
*/
func CheckOverlap(cfg Config, durations map[string]time.Duration) error {
	for _, slot := range cfg.Schedule {
		if _, ok := durations[slot.Route]; !ok {
			return fmt.Errorf("jobwar schedule: route %q has no duration", slot.Route)
		}
	}
	// A fixed Sunday midnight in UTC: overlap is a property of the clock
	// times, so no zone (and no DST step) is needed.
	origin := time.Date(2026, time.November, 22, 0, 0, 0, 0, time.UTC).Add(-time.Second)
	horizon := origin.AddDate(0, 0, overlapHorizonDays)
	var runs []Occurrence
	for _, slot := range cfg.Schedule {
		for _, w := range slotWindows(slot) {
			for start := w.Next(origin, time.UTC); start.Before(horizon); start = w.Next(start, time.UTC) {
				runs = append(runs, Occurrence{Slot: slot, Start: start})
			}
		}
	}
	sort.SliceStable(runs, func(i, j int) bool { return runs[i].Start.Before(runs[j].Start) })
	for i := 1; i < len(runs); i++ {
		prev, next := runs[i-1], runs[i]
		if end := prev.Start.Add(durations[prev.Slot.Route]); next.Start.Before(end) {
			return fmt.Errorf("jobwar schedule: the %s run (%s) is still walking at the %s run (%s)",
				prev.Start.Format("Mon 15:04"), prev.Slot.Route, next.Start.Format("Mon 15:04"), next.Slot.Route)
		}
	}
	return nil
}
