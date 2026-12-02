/*
===========================================================================

marker.go - the trade owner string that marks event goods

Event goods carry a trade owner string (the field the native goods record
already has; two stacks merge only when it matches): MarkerPrefix plus the
run id. The prefix holds a colon, which the job alias charset
([A-Za-z0-9_], native 2..12) refuses, so no player alias can equal or
begin a marker (action.JobAliasShapeValid is the proof the test runs).
Alias creation therefore needs no reservation.

Port-only, not native.

===========================================================================
*/
package jobwar

import "strings"

// MarkerPrefix opens every event goods owner string. The colon is outside
// the job alias charset; do not change it to an alias-legal character.
const MarkerPrefix = "jobwar:"

/*
================
Marker

The trade owner string for goods of one run.
================
*/
func Marker(runID string) string {
	return MarkerPrefix + runID
}

/*
================
ParseMarker

The run id of a string Marker built; ok is false for any other owner
(an alias, empty, the bare prefix).
================
*/
func ParseMarker(owner string) (runID string, ok bool) {
	runID, found := strings.CutPrefix(owner, MarkerPrefix)
	if !found || runID == "" {
		return "", false
	}
	return runID, true
}
