/*
===========================================================================

periods.go - the UTC periods of Activity Honor

Every boundary is a pure function of the clock, so the scheduler, the
weekly score agree without shared state: evaluations
start every EvaluationHours from 00:00 UTC, honor weeks every WeekDays
from a Monday 00:00 UTC.

===========================================================================
*/
package honor

import "time"

const (
	msPerHour = int64(time.Hour / time.Millisecond)
	msPerDay  = 24 * msPerHour
	// mondayAnchorMs is Monday 1970-01-05 00:00 UTC, the first Monday of
	// the Unix epoch: every honor week starts a whole number of weeks
	// from it.
	mondayAnchorMs = 4 * msPerDay
)

/*
================
floorTo

The start of the period of length size (anchored at anchor) holding at.
================
*/
func floorTo(at, anchor, size int64) int64 {
	offset := at - anchor
	periods := offset / size
	if offset < 0 && offset%size != 0 {
		periods--
	}
	return anchor + periods*size
}

/*
================
EvaluationStart

The start of the evaluation period holding at.
================
*/
func (c Config) EvaluationStart(at time.Time) int64 {
	return floorTo(at.UnixMilli(), 0, int64(c.EvaluationHours)*msPerHour)
}

/*
================
WeekStart

The start of the honor week holding at.
================
*/
func (c Config) WeekStart(at time.Time) int64 {
	return floorTo(at.UnixMilli(), mondayAnchorMs, int64(c.WeekDays)*msPerDay)
}

/*
================
DayStart

The start of the UTC day holding atMs (the duplicate guard's daily
prune).
================
*/
func DayStart(atMs int64) int64 {
	return floorTo(atMs, 0, msPerDay)
}
