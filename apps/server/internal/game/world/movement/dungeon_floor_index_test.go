/*
===========================================================================
dungeon_floor_index_test.go - compare both floor queries with a full scan
===========================================================================
*/
package movement

import "testing"

/*
================
testFloorPair

Two overlapping floors use the same local resource. A height tie must
keep the first block, including at a bucket boundary.
================
*/
func testFloorPair() (*dungeonSpawnSurface, *dungeonSpawnSurface) {
	mesh := denseTestDeck()
	mesh.maxY = 1
	linear := *mesh
	linear.standIndex = nil
	surface := func(m *objectNavMesh) *dungeonSpawnSurface {
		return &dungeonSpawnSurface{blocks: []dungeonSpawnBlock{
			{cosYaw: 1, meshes: []*objectNavMesh{m}},
			{cosYaw: 1, y: 20, meshes: []*objectNavMesh{m}},
		}}
	}
	return surface(mesh), surface(&linear)
}

/*
================
TestDungeonFloorIndex
================
*/
func TestDungeonFloorIndex(t *testing.T) {
	fast, slow := testFloorPair()
	for i := 0; i <= 640; i++ {
		x, z := float64(i), float64((i*37)%640)
		for _, dx := range []float64{-0.0005, 0, 0.0005, 3.2} {
			checkFloorQueries(t, fast, slow, x+dx, float64(i%3)*10, z)
		}
	}
}

/*
================
checkFloorQueries
================
*/
func checkFloorQueries(t *testing.T, fast, slow *dungeonSpawnSurface, x, y, z float64) {
	t.Helper()
	h, hit := fast.heightAt(x, y, z)
	want, found := slow.heightAt(x, y, z)
	if h != want || hit != found {
		t.Fatalf("height at %g,%g,%g: %g %t vs %g %t", x, y, z, h, hit, want, found)
	}
	b, m, c, ok := fast.floorCellAt(x, y, z)
	wb, wm, wc, wok := slow.floorCellAt(x, y, z)
	if b != wb || m != wm || c != wc || ok != wok {
		t.Fatalf("floor cell mismatch at %g,%g,%g", x, y, z)
	}
}

/*
================
BenchmarkDungeonFloorIndex
================
*/
func BenchmarkDungeonFloorIndex(b *testing.B) {
	fast, slow := testFloorPair()
	for name, s := range map[string]*dungeonSpawnSurface{"grid": fast, "scan": slow} {
		b.Run(name, func(b *testing.B) {
			b.ReportAllocs()
			for i := 0; i < b.N; i++ {
				x, z := float64(i%640), float64((i*37)%640)
				s.heightAt(x, 10, z)
				s.floorCellAt(x, 10, z)
			}
		})
	}
}
