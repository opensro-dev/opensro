/*
===========================================================================

corner_near_miss_test.go - a walk a hair beside a mesh corner meets the edges there

Real targets are rounded, so a walk over a corner misses it by a hair. The
deck here is a fan of cells around one corner with a narrow gap in it, every
rim edge shut: a walk may only arrive where all edges between its first and
its last cell are open, and never leaves the deck.

===========================================================================
*/
package movement

import (
	"math"
	"math/rand"
	"slices"
	"sort"
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

const (
	fanCells       = 8
	fanWalkHalf    = 10.0
	fanGapMin      = 0.02 // radians
	fanGapSpread   = 0.6
	fanWalks       = 4000   // per size of the miss
	fanMissSizes   = 10     // from a tenth of a unit down to 1e-10
	fanStartMiss   = 0.001  // against the start's distance from the corner
	fanRestTouch   = 1e-3   // units a rest point may lie past an edge
	fanRestStep    = 0.2001 // units from the contact into the cell
	fanShut        = 0x3
	fanSeed        = 1
	fanNoCell      = 0xffff
	fanFullCircle  = 2 * math.Pi
	fanSeldomShut  = 4 // one inner edge in this many is shut
	fanWalkArrives = "arrives"
	fanWideCells   = 3
	fanWidth       = 10.0 // a wide cell against the others: 1 down to 1e-4
	fanNarrowest   = 5
)

// fanRadii are a small deck and one with cells as large as the shipped ones:
// the cell test's margin grows with the cell.
var fanRadii = []float64{20, 3000}

/*
================
cornerFanDeck

A deck of uneven cells around (0, 0) with a gap: cell i lies between the
directions sides[i] and sides[i+1], and shut[i] is the edge between cells i
and i+1.
================
*/
type cornerFanDeck struct {
	mesh  *objectNavMesh
	sides [fanCells + 1]float64
	shut  [fanCells - 1]bool
}

/*
================
fanSides

Random directions of the cells' sides, from one end of the gap to the other.
Three cells are wide, so that none takes half the circle.
================
*/
func fanSides(r *rand.Rand) (sides [fanCells + 1]float64) {
	gap := fanGapMin + r.Float64()*fanGapSpread
	wide := r.Perm(fanCells)[:fanWideCells]
	for i := range fanCells {
		width := math.Pow10(-r.Intn(fanNarrowest))
		if slices.Contains(wide, i) {
			width = fanWidth
		}
		sides[i+1] = sides[i] + width
	}
	scale := (fanFullCircle - gap) / sides[fanCells]
	for i := range sides {
		sides[i] = gap/2 + sides[i]*scale
	}
	return sides
}

/*
================
newCornerFanDeck
================
*/
func newCornerFanDeck(t *testing.T, r *rand.Rand, radius float64) cornerFanDeck {
	t.Helper()
	deck := cornerFanDeck{sides: fanSides(r)}
	vertices := [][3]float32{{0, 0, 0}}
	for _, side := range deck.sides {
		sin, cos := math.Sincos(side)
		vertices = append(vertices, [3]float32{float32(radius * cos), 0, float32(radius * sin)})
	}
	var cells [][3]uint16
	var internal []testNavEdge
	outline := []testNavEdge{{1, 0, 0, fanNoCell, fanShut}, {fanCells + 1, 0, fanCells - 1, fanNoCell, fanShut}}
	for i := 0; i < fanCells; i++ {
		cells = append(cells, [3]uint16{uint16(i + 1), uint16(i + 2), 0})
		outline = append(outline, testNavEdge{uint16(i + 1), uint16(i + 2), uint16(i), fanNoCell, fanShut})
	}
	for i := range deck.shut {
		flags := byte(0)
		if deck.shut[i] = r.Intn(fanSeldomShut) == 0; deck.shut[i] {
			flags = fanShut
		}
		internal = append(internal, testNavEdge{uint16(i + 2), 0, uint16(i), uint16(i + 1), flags})
	}
	mesh, err := decodeObjectNavPayload(encodeObjectNavPayload(vertices, cells, outline, internal), 0)
	if err != nil {
		t.Fatal(err)
	}
	deck.mesh = mesh
	return deck
}

/*
================
cornerFanDeck.cellAt

The cell that holds a point; false in the gap.
================
*/
func (d *cornerFanDeck) cellAt(x, z float64) (int, bool) {
	angle := math.Mod(math.Atan2(z, x)+fanFullCircle, fanFullCircle)
	cell := sort.SearchFloat64s(d.sides[:], angle) - 1
	return cell, cell >= 0 && cell < fanCells
}

/*
================
cornerFanDeck.reaches

Whether no shut edge lies between a cell and a point. A point beside an edge
counts for the cells on both sides: a cell holds a little more than itself,
and the original computes rest points in single precision.
================
*/
func (d *cornerFanDeck) reaches(from int, x, z float64) bool {
	angle := math.Mod(math.Atan2(z, x)+fanFullCircle, fanFullCircle)
	aside := fanRestTouch / math.Hypot(x, z)
	for to := range fanCells {
		holds := angle >= d.sides[to]-aside && angle <= d.sides[to+1]+aside
		if holds && !slices.Contains(d.shut[min(from, to):max(from, to)], true) {
			return true
		}
	}
	return false
}

/*
================
cornerFanDeck.direction

Where a walk comes from, as an angle: anywhere, or every other time so that
it goes on nearly along one of the edges.
================
*/
func (d *cornerFanDeck) direction(r *rand.Rand, miss float64) float64 {
	if r.Intn(2) == 0 {
		return fanFullCircle * r.Float64()
	}
	return d.sides[r.Intn(len(d.sides))] + fanFullCircle/2 + math.Sqrt(miss)*(2*r.Float64()-1)
}

/*
================
assertFanWalks

Walks through a random deck, from back units before the corner, past it at
up to the given distance. Each must come to rest where no shut edge lies
between it and its start.
================
*/
func assertFanWalks(t *testing.T, r *rand.Rand, radius, back, miss float64) {
	t.Helper()
	arrived := 0
	for range fanWalks {
		deck := newCornerFanDeck(t, r, radius)
		sin, cos := math.Sincos(deck.direction(r, miss))
		aside := miss * (2*r.Float64() - 1)
		x0, z0 := back*cos-aside*sin, back*sin+aside*cos
		x1, z1 := -fanWalkHalf*cos-aside*sin, -fanWalkHalf*sin+aside*cos
		from, onDeck := deck.cellAt(x0, z0)
		if !onDeck {
			continue
		}
		end, _, rest := cornerWalk(deck.mesh, simulation.GateRule{}, from, x0, z0, x1, z1)
		if end == fanWalkArrives {
			rest.x, rest.z = x1, z1
		}
		if end == "leaves" || !deck.reaches(from, rest.x, rest.z) {
			t.Fatalf("%s: sides %v, shut %v, from (%v, %v) in cell %d to (%v, %v)", end, deck.sides, deck.shut, x0, z0, from, x1, z1)
		}
		if end == fanWalkArrives {
			arrived++
		}
	}
	if arrived == 0 {
		t.Fatalf("no walk arrives at all, %v beside the corner", miss)
	}
}

/*
================
TestCornerNearMissMeetsEveryEdge
================
*/
func TestCornerNearMissMeetsEveryEdge(t *testing.T) {
	r := rand.New(rand.NewSource(fanSeed))
	for size := 1; size <= fanMissSizes; size++ {
		for _, radius := range fanRadii {
			assertFanWalks(t, r, radius, fanWalkHalf, math.Pow10(-size))
		}
	}
}

/*
================
TestCornerStartMeetsEveryEdge

The same walks begun a hair from the corner.
================
*/
func TestCornerStartMeetsEveryEdge(t *testing.T) {
	r := rand.New(rand.NewSource(fanSeed))
	for size := 1; size <= fanMissSizes; size++ {
		for _, radius := range fanRadii {
			assertFanWalks(t, r, radius, 0, math.Pow10(-size)*fanStartMiss)
			assertFanWalks(t, r, radius, math.Pow10(-size), math.Pow10(-size)*fanStartMiss)
		}
	}
}

/*
================
TestShutRailHoldsAWalkerFromOutside

A walk from the ground onto a deck begins on the deck at the rail: that rail
is met from outside and still holds.
================
*/
func TestShutRailHoldsAWalkerFromOutside(t *testing.T) {
	deck := newCornerFanDeck(t, rand.New(rand.NewSource(fanSeed)), fanRadii[0])
	for cell := range fanCells {
		sin, cos := math.Sincos((deck.sides[cell] + deck.sides[cell+1]) / 2)
		half := (deck.sides[cell+1] - deck.sides[cell]) / 2
		rail := fanRadii[0] * math.Cos(half)
		stand := &objectDeckStand{mesh: deck.mesh, cellIndex: cell}
		path := traceObjectCellsFrom(stand, 2*rail*cos, 2*rail*sin, 0, 0, 0.5)
		at, held := objectMeshChordContactDetail(deck.mesh, path.x0, path.z0, 0, path.x1, path.z1, 0, math.Inf(1), nil, nil, simulation.GateRule{}, "",
			objectContactOptions{exits: true, path: path, ownedMesh: true, walk: &navWalk{paths: []*objectOwnedPath{path}}})
		if !held || math.Abs(at-0.5) > cornerTouchUnits {
			t.Fatalf("cell %d: held %v at %v, want the rail at 0.5", cell, held, at)
		}
	}
}

/*
================
TestCornerHoldsWhereTheRailsMeet

A walk leaves the deck a hair beside the corner of two shut rails, nearly
along the first of them: its line meets the walk only 0.8 units on. The
walker rests at the corner.
================
*/
func TestCornerHoldsWhereTheRailsMeet(t *testing.T) {
	mesh, err := decodeObjectNavPayload(encodeObjectNavPayload(
		[][3]float32{{0, 0, 0}, {-40, 0, -0.002}, {-20, 0, 40}}, [][3]uint16{{0, 1, 2}},
		[]testNavEdge{{0, 1, 0, fanNoCell, fanShut}, {0, 2, 0, fanNoCell, fanShut}, {1, 2, 0, fanNoCell, fanShut}}, nil), 0)
	if err != nil {
		t.Fatal(err)
	}
	end, _, rest := cornerWalk(mesh, simulation.GateRule{}, 0, -fanWalkHalf, 4e-5, fanWalkHalf, 4e-5)
	if end != "held" || math.Hypot(rest.x, rest.z) > fanRestStep {
		t.Fatalf("%s at %+v, want held at the corner", end, rest)
	}
}

/*
================
TestWalkAlongAShutRailRestsOnTheDeck

The walk of TestCornerHoldsWhereTheRailsMeet along one rail, at angles down to
where single precision cannot tell the two lines apart.
================
*/
func TestWalkAlongAShutRailRestsOnTheDeck(t *testing.T) {
	mesh, err := decodeObjectNavPayload(encodeObjectNavPayload(
		[][3]float32{{100, 0, 0}, {-100, 0, 0}, {0, 0, 100}}, [][3]uint16{{0, 1, 2}},
		[]testNavEdge{{0, 1, 0, fanNoCell, fanShut}, {0, 2, 0, fanNoCell, fanShut}, {1, 2, 0, fanNoCell, fanShut}}, nil), 0)
	if err != nil {
		t.Fatal(err)
	}
	for size := 1; size <= fanMissSizes; size++ {
		miss := math.Pow10(-size)
		end, at, rest := cornerWalk(mesh, simulation.GateRule{}, 0, -fanWalkHalf, miss, fanWalkHalf, -miss)
		if end != "held" || !(math.Hypot(rest.x-fanWalkHalf*(2*at-1), rest.z) <= fanRestStep) {
			t.Fatalf("miss %v: %s at %v, rest %+v", miss, end, at, rest)
		}
	}
}
