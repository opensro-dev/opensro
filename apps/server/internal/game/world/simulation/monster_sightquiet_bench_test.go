/*
===========================================================================

monster_sightquiet_bench_test.go - the bounded nearest-target walk against
a full one over a division's players (#4587)

===========================================================================
*/

package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
quietBenchPlayers

64 owners gathered where the load harness stands them, one division, one
sector.
================
*/
func quietBenchPlayers() []playerPose {
	players := make([]playerPose, 64)
	for index := range players {
		players[index] = quietTestTarget(uint32(index+1), float64(index)*10)
	}
	return players
}

/*
================
quietBenchFullWalk

The walk as it was before the sector-grid bound: every player through
the native actor distance.
================
*/
func quietBenchFullWalk(from monster.Pose, players []playerPose) (float64, bool) {
	nearest, found := 0.0, false
	for _, player := range players {
		if player.OwnerGid != 0 || player.SiegeMonster {
			continue
		}
		distance := float64(acquisitionDistance(from, player.Pose))
		if !found || distance < nearest {
			nearest, found = distance, true
		}
	}
	return nearest, found
}

/*
================
BenchmarkNearestTargetDistanceBounded

An idle scanner two sectors from the crowd, every player past the bound.
================
*/
func BenchmarkNearestTargetDistanceBounded(b *testing.B) {
	players := quietBenchPlayers()
	from := monster.Pose{RegionID: quietTestRegion + 2, X: 500, Z: 500}
	b.ReportAllocs()
	for b.Loop() {
		nearestTargetDistance(from, players, quietTestSight*scanNearFactor)
	}
}

/*
================
BenchmarkNearestTargetDistanceFull

The same scanner through the full walk.
================
*/
func BenchmarkNearestTargetDistanceFull(b *testing.B) {
	players := quietBenchPlayers()
	from := monster.Pose{RegionID: quietTestRegion + 2, X: 500, Z: 500}
	b.ReportAllocs()
	for b.Loop() {
		quietBenchFullWalk(from, players)
	}
}

/*
================
BenchmarkNearestTargetDistanceNearBound

A scanner in the crowd's own sector: the players within the bound go
through the native actor distance, the rest are rejected by the grid.
================
*/
func BenchmarkNearestTargetDistanceNearBound(b *testing.B) {
	players := quietBenchPlayers()
	from := monster.Pose{RegionID: quietTestRegion, X: 500, Z: 500}
	b.ReportAllocs()
	for b.Loop() {
		nearestTargetDistance(from, players, quietTestSight*scanNearFactor)
	}
}

/*
================
BenchmarkNearestTargetDistanceNearFull

The near scanner through the full walk.
================
*/
func BenchmarkNearestTargetDistanceNearFull(b *testing.B) {
	players := quietBenchPlayers()
	from := monster.Pose{RegionID: quietTestRegion, X: 500, Z: 500}
	b.ReportAllocs()
	for b.Loop() {
		quietBenchFullWalk(from, players)
	}
}
