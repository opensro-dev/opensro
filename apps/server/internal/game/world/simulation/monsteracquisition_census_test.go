/*
===========================================================================

monsteracquisition_census_test.go - a sight scan lands in the bucket
its nearest player's distance names

===========================================================================
*/

package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

const (
	// censusRegion is any outdoor region; scanner and players share it.
	censusRegion = 0x6060
	censusSight  = 100
)

/*
================
TestScanBucketForByNearestPlayer
================
*/
func TestScanBucketForByNearestPlayer(t *testing.T) {
	from := monster.Pose{RegionID: censusRegion, X: 500, Z: 500}
	at := func(dx float64) []playerPose {
		return []playerPose{{Gid: 1, Pose: Spawn{RegionID: censusRegion, X: 500 + dx, Z: 500}}}
	}
	cases := []struct {
		name    string
		found   bool
		players []playerPose
		want    scanBucket
	}{
		{"found", true, at(10), scanFound},
		{"refused in sight", false, at(censusSight / 2), scanInSight},
		{"near", false, at(censusSight * 1.5), scanNear},
		{"far", false, at(censusSight * 5), scanFar},
		{"nobody", false, nil, scanNobody},
		{"a companion is no player", false, []playerPose{{Gid: 2, OwnerGid: 1, Pose: Spawn{RegionID: censusRegion, X: 505, Z: 500}}}, scanNobody},
	}
	for _, c := range cases {
		if got := scanBucketFor(c.found, from, c.players, censusSight); got != c.want {
			t.Fatalf("%s: bucket %s, want %s", c.name, scanBucketNames[got], scanBucketNames[c.want])
		}
	}
}

/*
================
TestScanBucketForKeepsFarPastTheNearBound

A player in another sector or on the other plane is far, not nobody:
the bounded walk still sees that a player exists.
================
*/
func TestScanBucketForKeepsFarPastTheNearBound(t *testing.T) {
	from := monster.Pose{RegionID: censusRegion, X: 500, Z: 500}
	sectorAway := playerPose{Gid: 1, Pose: Spawn{RegionID: censusRegion + 1, X: 500, Z: 500}}
	otherPlane := playerPose{Gid: 1, Pose: Spawn{RegionID: censusRegion | 0x8000, X: 500, Z: 500}}
	for name, players := range map[string][]playerPose{"a sector away": {sectorAway}, "other plane": {otherPlane}} {
		if got := scanBucketFor(false, from, players, censusSight); got != scanFar {
			t.Fatalf("%s: bucket %s, want %s", name, scanBucketNames[got], scanBucketNames[scanFar])
		}
	}
}
