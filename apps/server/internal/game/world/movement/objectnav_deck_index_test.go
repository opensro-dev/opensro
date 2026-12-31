/*
===========================================================================
objectnav_deck_index_test.go - deck candidate parity including shared edges
===========================================================================
*/
package movement

import (
	"slices"
	"testing"
)

/*
================
denseTestDeck
================
*/
func denseTestDeck() *objectNavMesh {
	const side = 64
	m := &objectNavMesh{maxX: side * 10, maxZ: side * 10}
	for i := 0; i < side*side; i++ {
		x, z := float32(i%side*10), float32(i/side*10)
		p := uint16(len(m.vertices) / 3)
		m.vertices = append(m.vertices, x, 0, z, x+10, 1, z, x, 0, z+10)
		m.cellA = append(m.cellA, p)
		m.cellB = append(m.cellB, p+1)
		m.cellC = append(m.cellC, p+2)
	}
	m.buildDeckIndex()
	return m
}

/*
================
deckHits
================
*/
func deckHits(m *objectNavMesh, x, z float64, all bool, dst []int) []int {
	c := m.deckCandidates(x, z, all)
	for i := 0; i < c.count; i++ {
		id := c.cell(i)
		if _, ok := objectCellPlaneYAt(m, id, x, z); ok {
			dst = append(dst, id)
		}
	}
	return dst
}

/*
================
TestDeckBucketsKeepEdgeToleranceAndOrder
================
*/
func TestDeckBucketsKeepEdgeToleranceAndOrder(t *testing.T) {
	m := denseTestDeck()
	if m.standIndex == nil {
		t.Fatal("missing grid")
	}
	for i := 0; i <= 640; i++ {
		x, z := float64(i), float64((i*37)%640)
		for _, dx := range []float64{-0.0005, 0, 0.0005, 3.2} {
			got, want := deckHits(m, x+dx, z, false, nil), deckHits(m, x+dx, z, true, nil)
			if !slices.Equal(got, want) {
				t.Fatalf("point %g %g: %v vs %v", x+dx, z, got, want)
			}
		}
	}
}

/*
================
BenchmarkDeckHeight
================
*/
func BenchmarkDeckHeight(b *testing.B) {
	m := denseTestDeck()
	for name, all := range map[string]bool{"linear": true, "grid": false} {
		b.Run(name, func(b *testing.B) {
			buf := make([]int, 0, 4)
			for i := 0; i < b.N; i++ {
				buf = deckHits(m, float64(i%640), float64(i*37%640), all, buf[:0])
			}
		})
	}
}
