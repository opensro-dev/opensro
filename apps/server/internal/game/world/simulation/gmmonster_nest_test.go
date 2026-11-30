/*
===========================================================================

gmmonster_nest_test.go - a nest-radius spawn spreads over its radius

The Battle Arena's Score spots (#3910, port-only) raise their monsters
through the GM spawn with the spot row's radius. Each monster, and each
later one-at-a-time respawn, must draw its own point inside that radius
and keep it as its containment radius; before the fix every respawn of a
spot stood on the same point.

===========================================================================
*/
package simulation

import (
	"math"
	"testing"
)

// nestSpawnTestRadius is a Score row's radius (score_spawns.tsv rows use
// 40-230).
const nestSpawnTestRadius = 130

/*
================
TestNestRadiusSpawnsSpreadOverTheRadius
================
*/
func TestNestRadiusSpawnsSpreadOverTheRadius(t *testing.T) {
	state, lease := gmMonsterState(t, 0)
	draw := 0.0
	state.SetRandomSource(func() float64 {
		draw += 0.137
		return draw - math.Floor(draw)
	})
	centre := Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449}
	points := map[[2]float64]bool{}
	// The first raise of a spot, then four respawns of one monster each.
	counts := []uint8{4, 1, 1, 1, 1}
	for _, count := range counts {
		ids := state.SpawnGMMonstersTracked(GMMonsterSpawn{Division: "gm", Population: lease, RefObjID: 1,
			Count: count, Position: centre, NestRadius: nestSpawnTestRadius, NowMs: 1000})
		if len(ids) != int(count) {
			t.Fatalf("spawned %d of %d", len(ids), count)
		}
		for _, id := range ids {
			actor, ok := state.Get("gm", id)
			if !ok {
				t.Fatal("spawned monster missing")
			}
			if actor.Nest.Radius != nestSpawnTestRadius || actor.Nest.X != centre.X || actor.Nest.Z != centre.Z {
				t.Fatalf("monster's home is not the spot: %+v", actor.Nest)
			}
			if d := math.Hypot(actor.Spawn.X-centre.X, actor.Spawn.Z-centre.Z); d > nestSpawnTestRadius+0.5 {
				t.Fatalf("monster placed %.1f from the spot, outside its radius", d)
			}
			points[[2]float64{actor.Spawn.X, actor.Spawn.Z}] = true
		}
	}
	if len(points) != 8 {
		t.Fatalf("eight spawns stood on %d distinct points", len(points))
	}
}
