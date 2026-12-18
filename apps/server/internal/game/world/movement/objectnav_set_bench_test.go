/*
===========================================================================

objectnav_set_bench_test.go - the warm object-nav set lookup

spawnObjectDeckStand asks the validator for up to eighteen (surface,
sector offset) sets per probe, and every probe wants the set and its
union reach together: the warm path is one map read under the lock.

===========================================================================
*/
package movement

import "testing"

/*
================
BenchmarkObjectNavSetReachCached

The warm path: the entry is already cached, as it is on every probe
after the first.
================
*/
func BenchmarkObjectNavSetReachCached(b *testing.B) {
	surface := &groundSurface{}
	v := &WaterValidator{objectNavSets: map[objectNavSetKey]objectNavSetEntry{}}
	v.objectNavSets[objectNavSetKey{surface: surface, offset: offsetKey(1, -1)}] = objectNavSetEntry{
		set:   []resolvedObjectNav{{}},
		reach: objectReach{minX: 1, maxX: 2, minZ: 1, maxZ: 2},
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		set, reach := v.objectNavSetReach(surface, 1, -1)
		if len(set) != 1 || reach.maxX != 2 {
			b.Fatal("lookup missed the cached entry")
		}
	}
}
