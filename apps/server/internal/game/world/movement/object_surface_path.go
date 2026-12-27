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

// cellMarginUnits is how far past its rim a cell may still hold a chord,
// well under cornerTouchUnits. A share of the cell's size alone reaches 0.006
// on the highest cell of the shipped meshes: past its shut edges.
const cellMarginUnits = 2e-5

// cornerLagUnits is how far behind a chord its last corner is looked for when
// nothing lies at the chord itself.
const cornerLagUnits = 1e-2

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
	start          float64 // chord fraction the path begins at
	spans          []objectCellSpan
	corners        []cornerCrossing
}

/*
================
objectOwnedPath.cornerEdge

Where the walk meets an edge whose line it cuts at fraction t. An edge
crossed in a corner is met at the corner itself: rounded targets miss the
corner by a hair, and at a shallow angle the edge's own cut then lies
beside it. The other edges there only touch the corner.
================
*/
func (p *objectOwnedPath) cornerEdge(t float64, outline bool, edge int) (at float64, touches bool, crossed *cornerCrossing) {
	if p == nil {
		return t, false, nil
	}
	for i := range p.corners {
		edges := p.corners[i].internal
		if outline {
			edges = p.corners[i].outline
		}
		if slices.Contains(edges, edge) {
			return p.corners[i].t, true, &p.corners[i]
		}
		touches = touches || t >= p.corners[i].from-cornerTieFraction && t <= p.corners[i].t+cornerTieFraction
	}
	return t, touches, nil
}

/*
================
objectOwnedPath.enteredBefore

Whether the walker is on the mesh before fraction t: from its own start, or
since it came in over a rail, but for rounding of that crossing.
================
*/
func (p *objectOwnedPath) enteredBefore(t float64) bool {
	if p == nil {
		return false
	}
	return p.start == 0 || (t-p.start)*math.Hypot(p.x1-p.x0, p.z1-p.z0) > cornerTouchUnits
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
	path := &objectOwnedPath{stand: stand, x0: x0, z0: z0, x1: x1, z1: z1, start: tStart}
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
	cell    int     // the cell the chord comes from: a walk stopped here stays in it
	from, t float64 // chord fractions: the end of the span before, the start of the next
	// The way to the next span's cell. With no next cell, the outline edges at
	// the point and the ways to them, or the closed internal edges when no
	// outline edge is there.
	internal, outline []int
}

/*
================
cornerCrossing.met

Whether the chord meets any edge there.
================
*/
func (c *cornerCrossing) met() bool {
	return len(c.internal)+len(c.outline) > 0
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

The outline edges a chord in direction (dx, dz) leaves over at the point and
the internal edges on the ways to them, which may bound a gate zone.
================
*/
func (f *cornerFan) exits(m *objectNavMesh, x, z, dx, dz, reach float64) cornerCrossing {
	var exits cornerCrossing
	for i, cell := range f.cells {
		outline := outlineExitsAt(m, cell, x, z, dx, dz, reach)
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
func cellPastCorner(m *objectNavMesh, neighbors [][]int, owner int, x, z, dx, dz, reach float64, holds func(cell int) bool) (int, cornerCrossing) {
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
				if cellTouches(m, cell, x, z, reach) {
					fan.cells, fan.parents, fan.edges = append(fan.cells, cell), append(fan.parents, i), append(fan.edges, edge)
				}
			}
		}
		if openOnly {
			exits = fan.exits(m, x, z, dx, dz, reach)
		}
	}
	exits.internal = append(exits.internal, edgesAt(m, &m.internal, walls, x, z, reach)...)
	return -1, exits
}

/*
================
outlineExitsAt

The outline edges of a cell that pass a point within reach and that a
chord in direction (dx, dz) crosses outwards.
================
*/
func outlineExitsAt(m *objectNavMesh, cell int, x, z, dx, dz, reach float64) []int {
	var edges []int
	cx, cz := objectCellCentroid2D(m, cell)
	for i := range m.outline.flags {
		if int(m.outline.srcCell[i]) != cell {
			continue
		}
		a, b := m.outline.vertA[i], m.outline.vertB[i]
		ax, az := float64(m.vertices[a*3]), float64(m.vertices[a*3+2])
		sx, sz := float64(m.vertices[b*3])-ax, float64(m.vertices[b*3+2])-az
		if (sx*dz-sz*dx)*(sx*(cz-az)-sz*(cx-ax)) < 0 {
			edges = append(edges, i)
		}
	}
	return edgesAt(m, &m.outline, edges, x, z, reach)
}

/*
================
edgesAt

Those of a group's edges that pass a point within reach.
================
*/
func edgesAt(m *objectNavMesh, group *objectNavEdges, edges []int, x, z, reach float64) []int {
	var at []int
	for _, i := range edges {
		if lineTouches(m, group.vertA[i], group.vertB[i], x, z, reach) {
			at = append(at, i)
		}
	}
	return at
}

/*
================
lineTouches

Whether the line between two vertices passes a point within reach.
================
*/
func lineTouches(m *objectNavMesh, a, b uint16, x, z, reach float64) bool {
	ax, az := float64(m.vertices[a*3]), float64(m.vertices[a*3+2])
	sx, sz := float64(m.vertices[b*3])-ax, float64(m.vertices[b*3+2])-az
	u := math.Max(0, math.Min(1, ((x-ax)*sx+(z-az)*sz)/(sx*sx+sz*sz)))
	return math.Hypot(ax+sx*u-x, az+sz*u-z) <= reach
}

/*
================
cellTouches

Whether a point lies in a cell or on its rim. The plane test's
margin is a share of the cell's size, next to nothing on a narrow cell: the
rim is measured in units too. An upright face has no width and no floor to
walk on.
================
*/
func cellTouches(m *objectNavMesh, cell int, x, z, reach float64) bool {
	if _, inside := objectCellPlaneYAt(m, cell, x, z); inside {
		return true
	}
	a, b, c := m.cellA[cell], m.cellB[cell], m.cellC[cell]
	if cellUpright(m, a, b, c) {
		return false
	}
	return lineTouches(m, a, b, x, z, reach) || lineTouches(m, b, c, x, z, reach) || lineTouches(m, c, a, x, z, reach)
}

/*
================
cellUpright

Whether three vertices lie on one line seen from above.
================
*/
func cellUpright(m *objectNavMesh, a, b, c uint16) bool {
	ax, az := float64(m.vertices[a*3]), float64(m.vertices[a*3+2])
	bx, bz := float64(m.vertices[b*3])-ax, float64(m.vertices[b*3+2])-az
	cx, cz := float64(m.vertices[c*3])-ax, float64(m.vertices[c*3+2])-az
	longest := math.Max(math.Hypot(cx-bx, cz-bz), math.Max(math.Hypot(bx, bz), math.Hypot(cx, cz)))
	return math.Abs(bx*cz-bz*cx) <= longest*cornerTouchUnits
}

/*
================
edgePassed

Whether the walk went from cell to cell over this internal edge before: it is
judged there, not again at a later corner.
================
*/
func edgePassed(m *objectNavMesh, spans []objectCellSpan, edge int) bool {
	src, dst := int(m.internal.srcCell[edge]), int(m.internal.dstCell[edge])
	for i := 1; i < len(spans); i++ {
		from, to := spans[i-1].cell, spans[i].cell
		if from == src && to == dst || from == dst && to == src {
			return true
		}
	}
	return false
}

/*
================
edgeMetAside

Whether the chord changes over to the next cell elsewhere than on the edge
between the two. The cell test allows for rounding, so near a corner the
change can come a hair before or after the edge's own cut.
================
*/
func edgeMetAside(m *objectNavMesh, edge int, x0, z0, dx, dz, at float64) bool {
	a, b := m.internal.vertA[edge], m.internal.vertB[edge]
	ax, az := float64(m.vertices[a*3]), float64(m.vertices[a*3+2])
	sx, sz := float64(m.vertices[b*3])-ax, float64(m.vertices[b*3+2])-az
	den := dx*sz - dz*sx
	t, u := ((ax-x0)*sz-(az-z0)*sx)/den, ((ax-x0)*dz-(az-z0)*dx)/den
	return math.Abs(t-at) > cornerTieFraction || u < 0 || u > 1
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
		eps := -1e-6
		if crosses == nil {
			highest := math.Abs(den) / math.Min(math.Hypot(bx-ax, bz-az), math.Min(math.Hypot(cx-bx, cz-bz), math.Hypot(ax-cx, az-cz)))
			eps = math.Max(eps, -cellMarginUnits/highest)
		}
		return l0 >= eps && l1 >= eps && l2 >= eps
	}
	for i := 1; i < len(cuts); i++ {
		lo, hi := cuts[i-1], cuts[i]
		if hi-lo < 1e-9 {
			continue
		}
		if !containsSpan(owner, lo, hi) {
			next, left := -1, tStart
			if len(spans) > 0 {
				left = spans[len(spans)-1].to
			}
			for _, cell := range neighbors[owner] {
				if containsSpan(cell, lo, hi) {
					next = cell
					break
				}
			}
			if next < 0 && crosses == nil {
				var corner cornerCrossing
				holds := func(cell int) bool { return containsSpan(cell, lo, hi) }
				next, corner = cellPastCorner(m, neighbors, owner, x0+dx*lo, z0+dz*lo, dx, dz, cornerTouchUnits, holds)
				if next < 0 && !corner.met() {
					// Nothing at all lies here: at a narrow angle the last cell
					// held the chord some way past the corner it left over.
					next, corner = cellPastCorner(m, neighbors, owner, x0+dx*lo, z0+dz*lo, dx, dz, cornerLagUnits, holds)
				}
				corner.internal = slices.DeleteFunc(corner.internal, func(edge int) bool { return edgePassed(m, spans, edge) })
				if corner.cell, corner.from, corner.t = owner, left, lo; corner.met() {
					corners = append(corners, corner)
				}
			} else if crosses == nil {
				// The first cell has no span when the walk begins on its edge.
				edge, _ := internalEdgeBetween(m, owner, next)
				if edge >= 0 && (len(spans) == 0 || edgeMetAside(m, edge, x0, z0, dx, dz, lo)) {
					corners = append(corners, cornerCrossing{cell: owner, from: left, t: lo, internal: []int{edge}})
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
