/*
===========================================================================

object_surface_path.go - retains connected object cells along a movement chord

Decoded adjacency is immutable; each query owns only its cuts and result.

===========================================================================
*/
package movement

import (
	"math"
	"slices"
	"sort"

	"opensro.online/server/internal/game/world/simulation"
)

// cornerTouchUnits is how close an outline edge passes to a crossing it
// takes part in: rounding of the crossing itself, never a real distance.
const cornerTouchUnits = 1e-4

// cornerTieFraction is how close a contact and a corner crossing lie on the
// chord to be the same point.
const cornerTieFraction = 1e-9

/*
================
objectCellSpan
================
*/
type objectCellSpan struct {
	from, to float64
	cell     int
}

/*
================
objectOwnedPath
================
*/
type objectOwnedPath struct {
	stand          *objectDeckStand
	x0, z0, x1, z1 float64 // object local chord; Y follows the owned cell plane
	spans          []objectCellSpan
	corners        []cornerCrossing
}

/*
================
objectOwnedPath.cornerEdge

Whether a contact at fraction t lies on a corner this path crosses, and
whether the path crosses this edge there: the other edges only touch it.
================
*/
func (p *objectOwnedPath) cornerEdge(t float64, outline bool, edge int) (corner, crossed bool) {
	if p == nil {
		return false, false
	}
	for i := range p.corners {
		if math.Abs(p.corners[i].t-t) > cornerTieFraction {
			continue
		}
		edges := p.corners[i].internal
		if outline {
			edges = p.corners[i].outline
		}
		return true, slices.Contains(edges, edge)
	}
	return false, false
}

/*
================
objectSurfacePath

The pair's plane owns the object-surface path (#1673,
plane_surfacepath.go): picked by the pair's plane here, so no caller
tests the region bit.
================
*/
func (v *WaterValidator) objectSurfacePath(from, to simulation.Spawn) *objectOwnedPath {
	services := planeServices{water: v}
	if pairIsOutdoor(from.RegionID, to.RegionID) {
		return outdoorPlane{services}.objectSurfacePath(from, to)
	}
	return cavePlane{services}.objectSurfacePath(from, to)
}

// Pure geometry owner shared by terrain clipping and pathguard. Partition at
// triangle edges, then retain the current cell or its edge-connected neighbor.
// The existing mesh limits bound this work; no arbitrary height window is used.
/*
================
traceObjectCells
================
*/
func traceObjectCells(stand *objectDeckStand, x0, z0, x1, z1 float64) *objectOwnedPath {
	return traceObjectCellsFrom(stand, x0, z0, x1, z1, 0)
}

// traceObjectCellsFrom traces from chord fraction tStart, where stand's cell
// owns the walker (an object entered part-way along the chord). Spans keep the
// global chord parameter so several owners can share one chord.
/*
================
traceObjectCellsFrom
================
*/
func traceObjectCellsFrom(stand *objectDeckStand, x0, z0, x1, z1, tStart float64) *objectOwnedPath {
	if tStart == 0 {
		x, z := x0+(x1-x0)*tStart, z0+(z1-z0)*tStart
		nx, nz := ownedCellStart(stand.mesh, stand.cellIndex, x, z)
		x0 += (nx - x) / (1 - tStart)
		z0 += (nz - z) / (1 - tStart)
	}
	path := &objectOwnedPath{stand: stand, x0: x0, z0: z0, x1: x1, z1: z1}
	path.spans, path.corners = traceMeshCells(stand.mesh, stand.cellIndex, x0, z0, x1, z1, tStart, nil)
	return path
}

/*
================
cornerCrossing

The edges a chord crosses in one point: the sliver it cuts from the cells
between is too short to own a span, so the spans before and after it name
cells that share no edge. The contact test judges these edges as it judges
every crossed edge (objectEdgeGroupChordContactDetail).
================
*/
type cornerCrossing struct {
	t float64 // chord fraction
	// The way to the next span's cell. With no next cell, the outline edges at
	// the point and the ways to them, or the closed internal edges when no
	// outline edge is there.
	internal, outline []int
}

/*
================
internalEdgeBetween

The internal edge between two neighbouring cells and whether its flags stop
a step from one to the other.
================
*/
func internalEdgeBetween(m *objectNavMesh, from, to int) (edge int, closed bool) {
	for i, flags := range m.internal.flags {
		src, dst := int(m.internal.srcCell[i]), int(m.internal.dstCell[i])
		if src == from && dst == to || src == to && dst == from {
			return i, objectNavEdgeBlocks(flags, false, src == from)
		}
	}
	return -1, true
}

/*
================
cornerFan

The search of cellPastCorner: the cells around one point, reached from
neighbour to neighbour, with the edge each was entered by.
================
*/
type cornerFan struct {
	cells, parents, edges []int
}

/*
================
cornerFan.way

The edges crossed from the first cell to the one at this index.
================
*/
func (f *cornerFan) way(last int) []int {
	var way []int
	for i := last; i > 0; i = f.parents[i] {
		way = append(way, f.edges[i])
	}
	return way
}

/*
================
cornerFan.exits

The outline edges at the point and the internal edges on the ways to them,
which may bound a gate zone.
================
*/
func (f *cornerFan) exits(m *objectNavMesh, x, z float64) cornerCrossing {
	var exits cornerCrossing
	for i, cell := range f.cells {
		outline := outlineEdgesAt(m, cell, x, z)
		if len(outline) == 0 {
			continue
		}
		exits.outline = append(exits.outline, outline...)
		exits.internal = append(exits.internal, f.way(i)...)
	}
	return exits
}

/*
================
cellPastCorner

The cell that holds a chord's next span when the chord passes a corner
within rounding. The search goes from neighbour to neighbour, only through
cells that touch the crossing (x, z), and takes a way round without a closed
edge when there is one; else the closed edge on its way stops the walk. -1
when none holds the span: the chord left the mesh there. Outdoors only: a
dungeon walk that finds no next cell stops where it stands, on its floor.
================
*/
func cellPastCorner(m *objectNavMesh, neighbors [][]int, owner int, x, z float64, holds func(cell int) bool) (int, cornerCrossing) {
	var exits cornerCrossing
	var walls []int
	for _, openOnly := range []bool{true, false} {
		fan := cornerFan{cells: []int{owner}, parents: []int{0}, edges: []int{-1}}
		for i := 0; i < len(fan.cells); i++ {
			for _, cell := range neighbors[fan.cells[i]] {
				edge, closed := internalEdgeBetween(m, fan.cells[i], cell)
				if openOnly && closed {
					walls = append(walls, edge)
					continue
				}
				if slices.Contains(fan.cells, cell) {
					continue
				}
				if holds(cell) {
					return cell, cornerCrossing{internal: append(fan.way(i), edge)}
				}
				if _, touches := objectCellPlaneYAt(m, cell, x, z); touches {
					fan.cells, fan.parents, fan.edges = append(fan.cells, cell), append(fan.parents, i), append(fan.edges, edge)
				}
			}
		}
		if openOnly {
			exits = fan.exits(m, x, z)
		}
	}
	if len(exits.outline) > 0 {
		return -1, exits
	}
	return -1, cornerCrossing{internal: edgesAt(m, &m.internal, walls, x, z)}
}

/*
================
outlineEdgesAt

The outline edges of a cell that pass through a point.
================
*/
func outlineEdgesAt(m *objectNavMesh, cell int, x, z float64) []int {
	var edges []int
	for i := range m.outline.flags {
		if int(m.outline.srcCell[i]) == cell {
			edges = append(edges, i)
		}
	}
	return edgesAt(m, &m.outline, edges, x, z)
}

/*
================
edgesAt

Those of a group's edges that pass through a point.
================
*/
func edgesAt(m *objectNavMesh, group *objectNavEdges, edges []int, x, z float64) []int {
	var at []int
	for _, i := range edges {
		a, b := group.vertA[i], group.vertB[i]
		ax, az := float64(m.vertices[a*3]), float64(m.vertices[a*3+2])
		sx, sz := float64(m.vertices[b*3])-ax, float64(m.vertices[b*3+2])-az
		u := math.Max(0, math.Min(1, ((x-ax)*sx+(z-az)*sz)/(sx*sx+sz*sz)))
		if math.Hypot(ax+sx*u-x, az+sz*u-z) <= cornerTouchUnits {
			at = append(at, i)
		}
	}
	return at
}

/*
================
traceMeshCells

The cell-by-cell ownership walk over one mesh (native 428930 / its server
twin): from startCell, the chord's spans between triangle-edge cuts, each
owned by the cell that holds its midpoint, moving only to a neighbour
across an internal edge. It stops where no neighbour holds the next span -
the chord left the mesh through an outline edge - or where crosses (when
set) refuses a crossing from one cell to the next (a one-sided edge). Spans
keep the chord parameter. No height enters the walk. The second result is
what the chord crossed in single points (cornerCrossing).
================
*/
func traceMeshCells(m *objectNavMesh, startCell int, x0, z0, x1, z1, tStart float64, crosses func(from, to int) bool) ([]objectCellSpan, []cornerCrossing) {
	var spans []objectCellSpan
	var corners []cornerCrossing
	neighbors := m.cellNeighbors
	if neighbors == nil {
		// Hand-built geometry can omit decoded metadata. Keep it local so
		// concurrent readers never race to populate an immutable mesh.
		neighbors = buildObjectCellNeighbors(m)
	}
	dx, dz := x1-x0, z1-z0
	cuts := []float64{tStart, 1}
	// The chord cannot cut any edge of a cell outside its projected box.
	// Retain the same edge order and the full scan for meshes without boxes.
	minX, maxX := min(x0, x1), max(x0, x1)
	minZ, maxZ := min(z0, z1), max(z0, z1)
	for cell := 0; cell < m.cellCount(); cell++ {
		if m.cellMissedBy(cell, minX, maxX, minZ, maxZ) {
			continue
		}
		vertices := [3]uint16{m.cellA[cell], m.cellB[cell], m.cellC[cell]}
		for k, a := range vertices {
			b := vertices[(k+1)%3]
			ax, az := float64(m.vertices[a*3]), float64(m.vertices[a*3+2])
			sx, sz := float64(m.vertices[b*3])-ax, float64(m.vertices[b*3+2])-az
			den := dx*sz - dz*sx
			if math.Abs(den) < 1e-12 {
				continue
			}
			t, u := ((ax-x0)*sz-(az-z0)*sx)/den, ((ax-x0)*dz-(az-z0)*dx)/den
			if t > tStart && t < 1 && u >= 0 && u <= 1 {
				cuts = append(cuts, t)
			}
		}
	}
	sort.Float64s(cuts)
	owner := startCell
	// Span midpoints sit between consecutive triangle-edge cuts. When a chord
	// passes ~0.002u from a shared vertex across a narrow fan of internal and
	// outline edges (region 23661 localUid 3073), objectCellPlaneYAt's -1e-4
	// endpoint tolerance can still claim the previous cell on the next span's
	// midpoint (barycentric ~-9e-5) and skip the adjacent cell's blocking
	// outline edge. Match client navHeight's -1e-6 barycentric tolerance here.
	containsSpan := func(cell int, lo, hi float64) bool {
		const eps = -1e-6
		t := (lo + hi) / 2
		lx, lz := x0+dx*t, z0+dz*t
		a, b, cc := m.cellA[cell], m.cellB[cell], m.cellC[cell]
		ax, az := float64(m.vertices[a*3]), float64(m.vertices[a*3+2])
		bx, bz := float64(m.vertices[b*3]), float64(m.vertices[b*3+2])
		cx, cz := float64(m.vertices[cc*3]), float64(m.vertices[cc*3+2])
		den := (bz-cz)*(ax-cx) + (cx-bx)*(az-cz)
		if math.Abs(den) < 1e-9 {
			return false
		}
		l0 := ((bz-cz)*(lx-cx) + (cx-bx)*(lz-cz)) / den
		l1 := ((cz-az)*(lx-cx) + (ax-cx)*(lz-cz)) / den
		l2 := 1 - l0 - l1
		return l0 >= eps && l1 >= eps && l2 >= eps
	}
	for i := 1; i < len(cuts); i++ {
		lo, hi := cuts[i-1], cuts[i]
		if hi-lo < 1e-9 {
			continue
		}
		if !containsSpan(owner, lo, hi) {
			next := -1
			for _, cell := range neighbors[owner] {
				if containsSpan(cell, lo, hi) {
					next = cell
					break
				}
			}
			if next < 0 && crosses == nil {
				var corner cornerCrossing
				next, corner = cellPastCorner(m, neighbors, owner, x0+dx*lo, z0+dz*lo, func(cell int) bool {
					return containsSpan(cell, lo, hi)
				})
				if corner.t = lo; len(corner.internal)+len(corner.outline) > 0 {
					corners = append(corners, corner)
				}
			}
			if next < 0 || (crosses != nil && !crosses(owner, next)) {
				break
			}
			owner = next
		}
		n := len(spans)
		if n > 0 && spans[n-1].cell == owner {
			spans[n-1].to = hi
		} else {
			spans = append(spans, objectCellSpan{lo, hi, owner})
		}
	}
	return spans, corners
}

/*
================
buildObjectCellNeighbors
================
*/
func buildObjectCellNeighbors(mesh *objectNavMesh) [][]int {
	neighbors := make([][]int, mesh.cellCount())
	for i := range mesh.internal.flags {
		a, b := int(mesh.internal.srcCell[i]), int(mesh.internal.dstCell[i])
		if a >= mesh.cellCount() || b >= mesh.cellCount() {
			continue
		}
		// Preserve both directions, duplicates and input order: the first
		// containing neighbor wins when triangles share a boundary.
		neighbors[a] = append(neighbors[a], b)
		neighbors[b] = append(neighbors[b], a)
	}
	return neighbors
}

/*
================
cellAt
================
*/
func (p *objectOwnedPath) cellAt(t float64) (int, bool) {
	if p != nil {
		for _, span := range p.spans {
			if t >= span.from-1e-9 && t <= span.to+1e-9 {
				return span.cell, true
			}
		}
	}
	return 0, false
}

/*
================
heightAt
================
*/
func (p *objectOwnedPath) heightAt(t float64) (float64, bool) {
	cell, ok := p.cellAt(t)
	if !ok {
		return 0, false
	}
	y, ok := objectCellPlaneYAt(p.stand.mesh, cell, p.x0+(p.x1-p.x0)*t, p.z0+(p.z1-p.z0)*t)
	return y + p.stand.placement.y, ok
}
