/*
===========================================================================

ground_scope_bench_test.go - the per-tick ground pass's cost (#1943)

One division holding 1,600 main-world drops and 64 viewers spread over
the drop field, advanced with no live scenes: the measured work is the
registry copy, the placement and the per-viewer scope walk, the chain
the production profile attributes to this pass.

===========================================================================
*/
package action

import (
	"fmt"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

const (
	benchGroundDrops   = 1600
	benchGroundViewers = 64
	benchGroundRegion  = 0x6a9a
)

/*
================
BenchmarkGroundScopeTick

One AdvanceGroundScope pass over the bench field. The scene lookup
answers "not live", so nothing is published; the copy and scope work
runs in full.
================
*/
func BenchmarkGroundScopeTick(b *testing.B) {
	registry := grounditem.NewRegistry()
	rt := &Runtime{Ground: registry}
	var gids []uint32
	for i := 0; i < benchGroundDrops; i++ {
		item := registry.Add("bench", grounditem.Item{
			RefObjID:     62,
			Codename:     "ITEM_ETC_GOLD_02",
			MagicOptions: []uint64{0x10001, 0x20002},
			Position: grounditem.Point{RegionID: benchGroundRegion,
				X: float32(100 + (i%40)*160), Z: float32(100 + (i/40)*160)},
		})
		gids = append(gids, item.Gid)
	}
	sessions := make([]simulation.SessionView, benchGroundViewers)
	for v := range sessions {
		published := make([]uint32, 0, benchGroundDrops/2)
		for i := 0; i < benchGroundDrops; i += 2 {
			published = append(published, gids[i])
		}
		sessions[v] = simulation.SessionView{
			SessionID:        fmt.Sprintf("viewer-%d", v),
			DivisionID:       "bench",
			WorldInstance:    domain.DefaultWorldInstance,
			PublishedObjects: published,
			World: simulation.WorldState{Spawn: simulation.Spawn{RegionID: benchGroundRegion,
				X: float64(200 + (v%8)*700), Z: float64(200 + (v/8)*700)}},
		}
	}
	scene := func(string) (*transport.Session, uint64, bool) { return nil, 0, false }
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		rt.AdvanceGroundScope(1000, sessions, scene)
	}
}

/*
================
BenchmarkGroundScope2500Viewers

Measures AdvanceGroundScope across 2,500 active viewers over 1,600 drops:
settled steady state (every viewer already holding its visible drops) and
mixed churn (25 viewers crossing blocks each tick while 2,475 stay settled).
================
*/
func BenchmarkGroundScope2500Viewers(b *testing.B) {
	const viewersCount = 2500
	registry := grounditem.NewRegistry()
	rt := &Runtime{Ground: registry}
	items := make([]grounditem.Item, 0, benchGroundDrops)
	for i := 0; i < benchGroundDrops; i++ {
		region := uint16(benchGroundRegion + (i / 16))
		item := registry.Add("bench", grounditem.Item{
			RefObjID: 62,
			Codename: "ITEM_ETC_GOLD_02",
			Position: grounditem.Point{
				RegionID: region,
				X:        float32(160 + (i%4)*400),
				Z:        float32(160 + ((i/4)%4)*400),
			},
		})
		items = append(items, item)
	}
	buckets := bucketDrops(items, nil)
	sessions := make([]simulation.SessionView, viewersCount)
	for v := range sessions {
		region := uint16(benchGroundRegion + (v / 25))
		pos := simulation.Spawn{
			RegionID: region,
			X:        float64(160 + (v%5)*350),
			Z:        float64(160 + ((v/5)%5)*350),
		}
		spawn, _ := groundScope(buckets, viewerBlock(pos), nil, nil)
		pub := make([]uint32, 0, len(spawn)+32)
		for _, it := range spawn {
			pub = append(pub, it.Gid)
		}
		for m := 0; m < 32; m++ {
			pub = append(pub, domain.MonsterGIDBase+uint32(v*32+m+1))
		}
		sessions[v] = simulation.SessionView{
			SessionID:        fmt.Sprintf("viewer-%04d", v),
			DivisionID:       "bench",
			CharacterID:      int64(1000 + v),
			WorldInstance:    domain.DefaultWorldInstance,
			PublishedObjects: pub,
			World:            simulation.WorldState{Spawn: pos},
		}
	}
	scene := func(string) (*transport.Session, uint64, bool) { return nil, 0, false }
	// Warm settle marks on tick 0.
	rt.AdvanceGroundScope(1000, sessions, scene)

	b.Run("Settled2500", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			rt.AdvanceGroundScope(1100+int64(i)*100, sessions, scene)
		}
	})

	// A drop lands or is picked up out of everyone's range each tick, as
	// somewhere on a busy shard one always does.
	b.Run("DistantDrop2500", func(b *testing.B) {
		b.ReportAllocs()
		var far grounditem.Item
		for i := 0; i < b.N; i++ {
			if i%2 == 0 {
				far = registry.Add("bench", grounditem.Item{RefObjID: 62, Position: grounditem.Point{RegionID: 0x2020, X: 960, Z: 960}})
			} else {
				registry.Remove("bench", far.Gid)
			}
			rt.AdvanceGroundScope(1100+int64(i)*100, sessions, scene)
		}
		registry.Remove("bench", far.Gid)
	})

	b.Run("Crossers25Of2500", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			base := (i * 25) % viewersCount
			for k := 0; k < 25; k++ {
				idx := (base + k) % viewersCount
				if sessions[idx].World.Spawn.X < 900 {
					sessions[idx].World.Spawn.X += 350
				} else {
					sessions[idx].World.Spawn.X -= 350
				}
			}
			rt.AdvanceGroundScope(100_000+int64(i)*100, sessions, scene)
		}
	})
}
