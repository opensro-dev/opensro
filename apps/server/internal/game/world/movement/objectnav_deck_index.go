/*
===========================================================================
objectnav_deck_index.go - immutable candidate lists for outdoor and dungeon floors
===========================================================================
*/
package movement

import "math"

const (
	deckSide      = 16
	deckMinCells  = 64
	deckMaxCopies = 12
)

type deckIndex [deckSide * deckSide][]int

type deckCandidates struct {
	ids   []int
	count int
}

/*
================
deckCandidates.cell

The linear fallback includes every triangle, even on synthetic meshes.
================
*/
func (c deckCandidates) cell(i int) int {
	if c.ids == nil {
		return i
	}
	return c.ids[i]
}

/*
================
deckAxis
================
*/
func deckAxis(x, lo, hi float64) int {
	return min(deckSide-1, max(0, int((x-lo)*deckSide/(hi-lo))))
}

/*
================
objectNavMesh.deckCandidates
================
*/
func (m *objectNavMesh) deckCandidates(x, z float64, exhaustive bool) deckCandidates {
	if exhaustive || m.standIndex == nil {
		return deckCandidates{count: m.cellCount()}
	}
	i, j := deckAxis(x, m.minX, m.maxX), deckAxis(z, m.minZ, m.maxZ)
	ids := m.standIndex[i+j*deckSide]
	return deckCandidates{ids: ids, count: len(ids)}
}

/*
================
objectNavMesh.buildDeckIndex

Build before publishing the shared mesh. Padded bounds include the edge
tolerance in objectCellPlaneYAt. Visit cells in source order so equal
heights keep the same winner. Avoid a large index for overlapping decks.
================
*/
func (m *objectNavMesh) buildDeckIndex() {
	if m.cellCount() < deckMinCells || !(m.maxX > m.minX && m.maxZ > m.minZ) {
		return
	}
	m.buildCellBoxes()
	index := new(deckIndex)
	remaining := m.cellCount() * deckMaxCopies
	for cell := 0; cell < m.cellCount(); cell++ {
		box := m.cellBoxes[cell*4 : cell*4+4]
		if math.IsNaN(box[0] + box[1] + box[2] + box[3]) {
			return
		}
		x0, x1 := deckAxis(box[0], m.minX, m.maxX), deckAxis(box[1], m.minX, m.maxX)
		z0, z1 := deckAxis(box[2], m.minZ, m.maxZ), deckAxis(box[3], m.minZ, m.maxZ)
		remaining -= (x1 - x0 + 1) * (z1 - z0 + 1)
		if remaining < 0 {
			return
		}
		index.add(cell, x0, x1, z0, z1)
	}
	m.standIndex = index
}

/*
================
deckIndex.add
================
*/
func (d *deckIndex) add(cell, x0, x1, z0, z1 int) {
	for z := z0; z <= z1; z++ {
		for x := x0; x <= x1; x++ {
			slot := z*deckSide + x
			d[slot] = append(d[slot], cell)
		}
	}
}
