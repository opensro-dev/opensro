/*
===========================================================================

monsteracquisition_census.go - where the nearest player stood when a
monster's sight scan ran

Metrics only, no behaviour reads it. Each acquisition scan is counted
by its outcome and, when it found nobody, by how far the nearest
player stood against the monster's sight range: the share of scans
that could not have found anyone is what a proximity-bounded wake
would remove (#4587).

===========================================================================
*/

package simulation

import "opensro.online/server/internal/game/world/monster"

const (
	// scanNearFactor: a nearest player within this many sight ranges
	// counts as near.
	scanNearFactor = 2
)

/*
================
scanBucket
================
*/
type scanBucket uint8

const (
	scanFound scanBucket = iota
	scanInSight
	scanNear
	scanFar
	scanNobody
	scanBucketCount
)

// scanBucketNames name the buckets in the leg metrics (scan.<name>).
var scanBucketNames = [scanBucketCount]string{
	scanFound:   "found",
	scanInSight: "in_sight",
	scanNear:    "near",
	scanFar:     "far",
	scanNobody:  "nobody",
}

/*
================
scanBucketFor

found: the scan took a target. Otherwise the nearest player (any
player, eligible or not) against the sight range: in_sight (refused),
near (within scanNearFactor ranges), far, or nobody in the division.
================
*/
func scanBucketFor(found bool, from monster.Pose, players []playerPose, sightRange float64) scanBucket {
	if found {
		return scanFound
	}
	// The bucket reads nothing past the near bound, so the walk stops
	// there (#4587).
	near := sightRange * scanNearFactor
	nearest, seen := nearestTargetDistance(from, players, near)
	switch {
	case !seen:
		return scanNobody
	case nearest <= sightRange:
		return scanInSight
	case nearest <= near:
		return scanNear
	}
	return scanFar
}
