/*
===========================================================================

terrain_chord_bench_test.go - what one terrain chord walk costs

movement.terrainVisitKey asks, for a chord and a placement's registered
terrain cells, the first fraction at which the chord stands in a cell
(chordRectEntry, a slab clip of the chord against each closed rectangle).
The chord walks of the caravan and monster legs call it per placement
crossed, so this measures the slab clip and a four-cell walk.

===========================================================================
*/
package movement

import "testing"

/*
================
BenchmarkChordRectEntry

One slab clip of a chord crossing the rectangle.
================
*/
func BenchmarkChordRectEntry(b *testing.B) {
	sink, hits := 0.0, 0
	for i := 0; i < b.N; i++ {
		x := float64(i%997) * 0.13
		if t, ok := chordRectEntry(x, -5, x+45, 60, 10, 0, 100, 100); ok {
			sink += t
			hits++
		}
	}
	if hits == 0 {
		b.Fatal("no chord crossed the rectangle")
	}
	_ = sink
}

/*
================
BenchmarkTerrainVisitKey

A chord over a placement registered in four adjacent cells: the union
box admits it and each cell is clipped in turn.
================
*/
func BenchmarkTerrainVisitKey(b *testing.B) {
	set := newTerrainCellSet([][4]float32{{0, 0, 40, 40}, {40, 0, 80, 40}, {0, 40, 40, 80}, {40, 40, 80, 80}})
	sink := 0.0
	for i := 0; i < b.N; i++ {
		x := float64(i%640) * 0.11
		sink += terrainVisitKey(set, x, -20, x+30, 50)
	}
	_ = sink
}
