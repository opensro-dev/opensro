/*
===========================================================================

lineofsight_test.go - tests for Runtime.LineOfSight

===========================================================================
*/

package movement

import (
	"encoding/base64"
	"fmt"
	"math"
	"strings"
	"testing"

	"opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// The #5306 report (BR-261203-0215-5DC8): the player at region 0x679B
// (720.0, -48.4, 949.3) stands on a blocked slope tile. A line from the
// open ground below into that tile and the line out of it must agree.
// Before the fix the line out was clear (the walk never clips a blocked
// departure) and the line in was refused, so a monster there hit
// players who could not hit it back.
const (
	slopeRegion   = 0x679B
	slopeTileEndX = 720.0
	slopeBelowX   = 700.0
	slopeZ        = 949.3
)

// The #5345 step-3 fixture: asset 1954's two-cell mesh, every outline
// edge flagged 0x80, placed in region 0x4649 at (113.98, 30.21, 20.75).
// The stand east of it is open terrain; the placement anchor stands on
// the mesh itself, and the stand just west of it is terrain again, so
// one placement gives both endpoint kinds. Coordinates measured on the
// shipped projection (fixture probe on #5345).
const (
	sightEntryRegion = 0x4649
	sightEntryFromX  = 127.9833
	sightEntryFromY  = 30.2044
	sightEntryToX    = 113.9833
	sightEntryToY    = 30.2113
	sightEntryPastX  = 111.9833
	sightEntryPastY  = 30.2045
	sightEntryZ      = 20.7546
)

// The Jangan veranda rail blocks a walk, so it blocks a skill; a chord
// that stops short of the rail is clear.
func TestLineOfSightRealRail(t *testing.T) {
	validator := realAuthorityValidator(t)
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}

	from := simulation.Spawn{RegionID: 0x61A7, X: 623, Y: 3.04, Z: 1271}
	behindRail := simulation.Spawn{RegionID: 0x61A7, X: 683, Y: 3.04, Z: 1271}
	beforeRail := simulation.Spawn{RegionID: 0x61A7, X: 640, Y: 3.04, Z: 1271}

	if rt.LineOfSight(from, simulation.NavOwner{}, behindRail) {
		t.Fatal("line through the east rail reported clear")
	}
	if !rt.LineOfSight(from, simulation.NavOwner{}, beforeRail) {
		t.Fatal("line short of the rail reported blocked")
	}
}

// gateStandOff is how far from a gate's centre, along its doorway's
// normal, an attacker stands: 15 m, outside every gate's event quad (the
// big gates' quads are 17 deep).
const gateStandOff = 150

/*
================
gateSides

The terrain points gateStandOff in front of and behind a gate along its
doorway's normal (the placement's local z axis), on the ground.
================
*/
func gateSides(v *WaterValidator, gate fortressStructure, offset float64) [2]simulation.Spawn {
	var sides [2]simulation.Spawn
	for i, along := range []float64{offset, -offset} {
		at := simulation.NormalizeSpawnFrame(simulation.Spawn{RegionID: gate.RegionID,
			X: gate.X - math.Sin(gate.Yaw)*along, Z: gate.Z + math.Cos(gate.Yaw)*along})
		at.Y, _ = v.TerrainHeightAt(at.RegionID, at.X, at.Z)
		sides[i] = at
	}
	return sides
}

/*
================
TestLineOfSightReachesEveryGateThroughItsOwnOutline

A melee attacker 15 m from a fortress gate, on either side, must see the
gate it strikes: the gate stands on its own mesh at its placement height,
so the 0x80 outline it hits does not hide it (the native test's
flagged-entry step 3, #5345). Hotan's gates have no outline: each is a doorway
in the bridge that leads through the castle's wall (fortress_ground.go), and
its attacker stands on that bridge. Every gate of every fortress the build places, from
the gate's own spawn pose: Jangan's first two gates and Bandit's second
spawn a float's noise off their own deck (Jangan's big gate at -0.000015
over terrain at 0), which only the deck tie keeps on the mesh. Where the walk
across the gate between the two terrain points is blocked (the outline
walls the doorway), the line between them stays blocked too; Constantinople's
first three gates leave that walk open and are only checked for sight.
================
*/
func TestLineOfSightReachesEveryGateThroughItsOwnOutline(t *testing.T) {
	validator := realAuthorityValidator(t)
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	for _, structure := range fortressStructures(t, validator) {
		if !strings.Contains(structure.Name, "_GATE_") {
			continue
		}
		gate := simulation.Spawn{RegionID: structure.RegionID, X: structure.X, Y: structure.Y, Z: structure.Z}
		sides := gateSides(validator, structure, gateStandOff)
		for i, side := range sides {
			side.Y = gate.Y
			owner, y, _ := validator.ResolveNavOwner(side, simulation.NavOwner{})
			side.Y = y
			if !rt.LineOfSight(side, owner, gate) {
				t.Errorf("%s: line from side %d to the gate reported blocked", structure.Name, i)
			}
		}
		across := validator.ClipMovementPathFrom(sides[0], simulation.TerrainOwner(), sides[1])
		if across.Outcome == ClipBlocked && rt.LineOfSight(sides[0], simulation.TerrainOwner(), sides[1]) {
			t.Errorf("%s: line across the walled gate between two terrain points reported clear", structure.Name)
		}
	}
}

// Only an applied clip is authority, and a line test moves nobody, so it
// must not count as an inspected walk.
func TestLineOfSightPostureAndStatistics(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	to := spawnAt(0x6B4F, 190, 110)
	blocked := &fakeClipValidator{report: ClipReport{Outcome: ClipBlocked}}

	applied := &ClientClip{Mode: ClipApply, Validator: blocked}
	if (&Runtime{ClientClip: applied}).LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("applied clip: blocked line reported clear")
	}
	if stats := applied.Stats(); stats.Inspected != 0 {
		t.Fatalf("line test counted as a walk: %+v", stats)
	}

	observing := &ClientClip{Mode: ClipObserve, Validator: blocked}
	if !(&Runtime{ClientClip: observing}).LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("observing clip refused a line")
	}
	if !(&Runtime{}).LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("no clip refused a line")
	}
}

/*
================
fakeSegmentClipValidator

fakeSegmentClipValidator serves queued leg reports to LineOfSight and
records where each leg started. An empty queue arrives.
================
*/
type fakeSegmentClipValidator struct {
	reports []ClipReport
	froms   []simulation.Spawn
	// owners resolves endpoint cells for the step-3 judgment (#5345):
	// the kind each endpoint spawn stands on, absent = unresolved.
	owners map[simulation.Spawn]simulation.NavOwner
}

/*
================
fakeSegmentClipValidator.ResolveNavOwner
================
*/
func (f *fakeSegmentClipValidator) ResolveNavOwner(at simulation.Spawn, _ simulation.NavOwner) (simulation.NavOwner, float64, bool) {
	owner, ok := f.owners[at]
	return owner, at.Y, ok
}

/*
================
fakeSegmentClipValidator.ClipMovementPath
================
*/
func (f *fakeSegmentClipValidator) ClipMovementPath(from, to simulation.Spawn) ClipReport {
	return ClipReport{Outcome: ClipArrived, Rest: to}
}

/*
================
fakeSegmentClipValidator.ClipMovementSegmentFrom
================
*/
func (f *fakeSegmentClipValidator) ClipMovementSegmentFrom(from simulation.Spawn, _ simulation.NavOwner, to simulation.Spawn) ClipReport {
	f.froms = append(f.froms, from)
	if len(f.reports) == 0 {
		return ClipReport{Outcome: ClipArrived, Rest: to}
	}
	report := f.reports[0]
	f.reports = f.reports[1:]
	return report
}

// Case B1: the native line-of-sight test re-runs the move test from the
// point a continuing leg reached. A first leg that clips at an outline
// exit and continues is
// not a blocked line when the next leg arrives.
func TestLineOfSightChainsContinuedLegs(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	mid := spawnAt(0x6B4F, 90, 110)
	to := spawnAt(0x6B4F, 190, 110)
	validator := &fakeSegmentClipValidator{reports: []ClipReport{
		{Outcome: ClipBlocked, NativeResult: monster.NavResultClipped, Rest: mid, continuation: true},
	}}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	if !rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("continued leg chain reported blocked")
	}
	if len(validator.froms) != 2 || validator.froms[1] != mid {
		t.Fatalf("legs started at %+v, want the second leg from the reached point %+v", validator.froms, mid)
	}
}

// A leg with the failure bit 0x10000000 stops the native test at once,
// and a clipped leg that does not continue is a blocked line: the final
// leg's result decides (the native test's bit evaluation, 0x10000001).
func TestLineOfSightFinalLegDecides(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	to := spawnAt(0x6B4F, 190, 110)

	blocked := &fakeSegmentClipValidator{reports: []ClipReport{
		{Outcome: ClipBlocked, NativeResult: monster.NavResultBlocked, Rest: from, continuation: true},
	}}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: blocked}}
	if rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("failure-bit leg reported clear")
	}
	if len(blocked.froms) != 1 {
		t.Fatalf("failure-bit leg chained %d legs, want 1", len(blocked.froms))
	}

	clipped := &fakeSegmentClipValidator{reports: []ClipReport{
		{Outcome: ClipBlocked, NativeResult: monster.NavResultClipped, Rest: spawnAt(0x6B4F, 90, 110)},
	}}
	rt = &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: clipped}}
	if rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("clipped leg without continuation reported clear")
	}
}

// Six legs spent still continuing: the native test judges the final
// leg's result,
// and a continuing leg carries no failure bit, so the line is clear.
// The pre-fix single-query answer read the chain cap as a block. The
// queued legs carry the bits clipObjectRest actually leaves on an open
// outline exit (Clipped, with continuation set).
func TestLineOfSightLegCapOnContinuingLeg(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	to := spawnAt(0x6B4F, 190, 110)
	rest := spawnAt(0x6B4F, 90, 110)
	validator := &fakeSegmentClipValidator{}
	for leg := 0; leg < maxLineOfSightLegs; leg++ {
		validator.reports = append(validator.reports, ClipReport{
			Outcome: ClipBlocked, NativeResult: monster.NavResultClipped, Rest: rest, continuation: true,
		})
	}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	if !rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("leg cap on a continuing leg reported blocked")
	}
	if len(validator.froms) != maxLineOfSightLegs {
		t.Fatalf("ran %d legs, want the native cap %d", len(validator.froms), maxLineOfSightLegs)
	}
}

// Regression (review on #1107): a target just past an open deck edge.
// The outline-exit leg carries Clipped with continuation set
// (clipObjectRest); when the leg started within 5 units of the target,
// the native movement query settles the run and clears the contact
// bits, so the line is
// clear and no further leg runs. Judging the leg's Clipped bit instead
// refused the cast with 0x3010.
func TestLineOfSightDeckEdgeExitSettlesClear(t *testing.T) {
	from := spawnAt(0x6B4F, 186, 110)
	to := spawnAt(0x6B4F, 190, 110)
	rest := spawnAt(0x6B4F, 188, 110)
	validator := &fakeSegmentClipValidator{reports: []ClipReport{
		{Outcome: ClipBlocked, NativeResult: monster.NavResultClipped, Rest: rest, continuation: true},
	}}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	if !rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("outline exit settling within 5 units of the target reported blocked")
	}
	if len(validator.froms) != 1 {
		t.Fatalf("settled line ran %d legs, want 1", len(validator.froms))
	}
}

// The settle distance is measured from the leg's start (the native
// movement query), not from the point the leg reached: a long leg whose
// exit lands within 5 units of the target has not settled, and the
// post-exit leg to the target still runs.
func TestLineOfSightSettleMeasuredFromLegStart(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	to := spawnAt(0x6B4F, 190, 110)
	rest := spawnAt(0x6B4F, 187, 110)
	validator := &fakeSegmentClipValidator{reports: []ClipReport{
		{Outcome: ClipBlocked, NativeResult: monster.NavResultClipped, Rest: rest, continuation: true},
	}}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	if !rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("post-exit leg to the target reported blocked")
	}
	if len(validator.froms) != 2 || validator.froms[1] != rest {
		t.Fatalf("legs started at %+v, want the post-exit leg from %+v", validator.froms, rest)
	}
}

// Deck-exclusion replay for the Case B reports (threads
// 1560183802888855573 / 1560185584390246451, Donwhang cave, region
// 0x8001): if a reporter's own anchor had no dungeon floor coverage,
// every clip would rest at the anchor itself and the walker would be
// frozen in all eight directions - the unreachable-deck explanation.
// The replay asserts the anchors stand on covered floor; the per-anchor
// table is logged either way and reported with the fix.
func TestLineOfSightReplayReporterAnchors(t *testing.T) {
	validator := realAuthorityValidator(t)
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	anchors := []simulation.Spawn{
		{RegionID: 0x8001, X: 993.197, Y: 0.00034, Z: -307.099},
		{RegionID: 0x8001, X: 629, Y: -2.22, Z: 74},
	}
	for _, anchor := range anchors {
		frozen := 0
		for dir := 0; dir < 8; dir++ {
			angle := float64(dir) * math.Pi / 4
			to := anchor
			to.X += 8 * math.Cos(angle)
			to.Z += 8 * math.Sin(angle)
			report := validator.ClipMovementPath(anchor, to)
			los := rt.LineOfSight(anchor, simulation.NavOwner{}, to)
			t.Logf("anchor (%.3f,%.3f) dir %d: clip=%s rest=(%.3f,%.3f,%.3f) los=%v",
				anchor.X, anchor.Z, dir, report.Outcome, report.Rest.X, report.Rest.Y, report.Rest.Z, los)
			if report.Outcome == ClipBlocked && report.Rest.X == anchor.X && report.Rest.Z == anchor.Z {
				frozen++
			}
		}
		if frozen == 8 {
			t.Fatalf("anchor %+v frozen in all 8 directions: the unreachable-deck exclusion fires", anchor)
		}
		t.Logf("anchor (%.3f,%.3f): frozen %d/8 directions", anchor.X, anchor.Z, frozen)
	}
}

/*
================
TestLineOfSightOpenDeckExit

The Fertile Temple deck (region 0x6687) leaves through an open outline
edge: the walk steps off the rim and lands on the floor (the fertile
deck pins). A mob standing just off that edge is in plain sight of a
player on the deck, so the line test must agree with the walk. The exit
leg continues onto the terrain; if its report carries the failure bit,
the line test refuses the cast with 0x3010 even though the second leg
arrives - the report BR-261031-1337-33A7's "Cannot attack due to an
obstacle" at the temple ramps. The 5.22 height step also puts every
deck-to-floor pair past the settle distance, so the chain, not the
settle, has to clear them.
================
*/
func TestLineOfSightOpenDeckExit(t *testing.T) {
	validator := realAuthorityValidator(t)
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}

	deck := simulation.Spawn{RegionID: 0x6687, X: 284.08, Y: -35.18, Z: 483.24}
	deckOwner, _, ok := validator.ResolveNavOwner(deck, simulation.NavOwner{})
	if !ok || deckOwner.Kind != world.NavOwnerObject {
		t.Fatalf("fixture: %+v does not stand on the deck (%+v)", deck, deckOwner)
	}
	floors := []simulation.Spawn{
		{RegionID: 0x6687, X: 283.93, Y: -40.40, Z: 486.81},
		{RegionID: 0x6687, X: 289.00, Y: -40.40, Z: 488.44},
	}
	for _, floor := range floors {
		floorOwner, _, ok := validator.ResolveNavOwner(floor, simulation.NavOwner{})
		if !ok || floorOwner.Kind != world.NavOwnerTerrain {
			t.Fatalf("fixture: %+v does not stand on the floor (%+v)", floor, floorOwner)
		}
		if walk := validator.ClipMovementPathFrom(deck, deckOwner, floor); walk.Outcome != ClipArrived {
			t.Fatalf("fixture: the walk off the deck to %+v is %s, want arrived", floor, walk.Outcome)
		}
		if !rt.LineOfSight(deck, deckOwner, floor) {
			t.Fatalf("deck %+v cannot see the floor stand %+v past the open edge", deck, floor)
		}
		if !rt.LineOfSight(floor, floorOwner, deck) {
			t.Fatalf("floor %+v cannot see the deck stand %+v past the open edge", floor, deck)
		}
	}
}

/*
================
talkStation

A stand point in Jangan (region 25000) on its resolved surface: the
ground the talk sight fixtures stand on.
================
*/
func talkStation(t *testing.T, v *WaterValidator, x, z float64) simulation.Spawn {
	t.Helper()
	at := simulation.Spawn{RegionID: 25000, X: x, Z: z}
	_, height, ok := v.ResolveNavOwner(at, simulation.NavOwner{})
	if !ok {
		t.Fatalf("no surface under %+v", at)
	}
	at.Y = height
	return at
}

// #4125: the talk test's two arms on real town geometry. The Jangan
// potion merchant (NPC_CH_POTION's nest anchor) stands behind her stall
// counter to the east: from her customer side the line is blocked by the
// counter's nav block, but the walk rests at its face, inside talk
// distance, so she stays usable. From the north-east building corner
// both arms fail - no line, and the walk rests beyond talk distance -
// so that NPC is out of reach until the player walks around.
func TestTalkSightMerchantStallAndCorner(t *testing.T) {
	validator := realAuthorityValidator(t)
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}

	station := talkStation(t, validator, 1584.08, 1407.29)

	customer := talkStation(t, validator, station.X+20, station.Z)
	if rt.LineOfSight(customer, simulation.NavOwner{}, station) {
		t.Fatal("the stall chord reported a clear line")
	}
	if !rt.TalkSight(customer, simulation.NavOwner{}, station) {
		t.Fatal("merchant across her own stall counter refused")
	}

	corner := talkStation(t, validator, station.X+40*0.7071, station.Z+40*0.7071)
	if rt.TalkSight(corner, simulation.NavOwner{}, station) {
		t.Fatal("NPC behind the building corner reported talkable")
	}

	open := talkStation(t, validator, station.X-20, station.Z)
	if !rt.TalkSight(open, simulation.NavOwner{}, station) {
		t.Fatal("merchant in plain view reported unreachable")
	}
}

// The talk test takes LineOfSight's posture: with no clip authority
// applied, every NPC is talkable (the line test already answers clear).
func TestTalkSightPosture(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	to := spawnAt(0x6B4F, 190, 110)
	blocked := &fakeClipValidator{report: ClipReport{Outcome: ClipBlocked}}

	if !(&Runtime{}).TalkSight(from, simulation.NavOwner{}, to) {
		t.Fatal("no clip refused a talk")
	}
	observing := &ClientClip{Mode: ClipObserve, Validator: blocked}
	if !(&Runtime{ClientClip: observing}).TalkSight(from, simulation.NavOwner{}, to) {
		t.Fatal("observing clip refused a talk")
	}
}

// With the line blocked, the walk arm decides by where the walk rests:
// a rest inside talk distance of the station admits (the stall), a rest
// beyond it refuses (the wall). The first queued leg answers the line
// test; the second walks.
func TestTalkSightWalkRestDecides(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	to := spawnAt(0x6B4F, 190, 110)

	near := &fakeSegmentClipValidator{reports: []ClipReport{
		{Outcome: ClipBlocked, NativeResult: monster.NavResultBlocked, Rest: from, continuation: true},
		{Outcome: ClipBlocked, Rest: spawnAt(0x6B4F, 170, 110)},
	}}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: near}}
	if !rt.TalkSight(from, simulation.NavOwner{}, to) {
		t.Fatal("walk resting 20 units short of the station refused the talk")
	}

	far := &fakeSegmentClipValidator{reports: []ClipReport{
		{Outcome: ClipBlocked, NativeResult: monster.NavResultBlocked, Rest: from, continuation: true},
		{Outcome: ClipBlocked, Rest: spawnAt(0x6B4F, 90, 110)},
	}}
	rt = &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: far}}
	if rt.TalkSight(from, simulation.NavOwner{}, to) {
		t.Fatal("walk resting 100 units short of the station admitted the talk")
	}
}

// The Exorcist (NPC_CH_SHAMAN) stands on a deck without any exit, so no walk
// comes near her: range alone decides. The stands are where players were
// refused (BR-261220-0256-E0FA, BR-261220-1025-95D1). The Jangan merchant's
// deck has exits, so TestTalkSightMerchantStallAndCorner keeps its wall.
func TestTalkSightSealedStation(t *testing.T) {
	validator := realAuthorityValidator(t)
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	const region = 25253
	exorcist := simulation.Spawn{RegionID: region, X: 142.88, Y: 225.84, Z: 822.11}

	for _, stand := range [][2]float64{{171, 779}, {163.2, 784.7}, {148.2, 795.6}, {167.5, 814.6}, {176, 822}, {140.3, 782.2}} {
		from := simulation.Spawn{RegionID: region, X: stand[0], Z: stand[1]}
		from.Y, _ = validator.TerrainHeightAt(region, from.X, from.Z)
		if rt.LineOfSight(from, simulation.NavOwner{}, exorcist) {
			t.Fatalf("%v: the fixture no longer stands behind scenery", stand)
		}
		if !rt.TalkSight(from, simulation.NavOwner{}, exorcist) {
			t.Fatalf("%v: the Exorcist refused a talk", stand)
		}
	}
	if validator.SealedStation(talkStation(t, validator, 1584.08, 1407.29)) {
		t.Fatal("the Jangan potion merchant counted as sealed in")
	}
}

// Step 3 (#5345): a final leg that entered an object across a
// 0x80-flagged outline edge and then failed inside it is judged by the
// endpoint cell types, not the failure bits. The target stands on the
// object's own floor, so the line is clear; before the step was ported
// the leg's failure bit refused it.
func TestLineOfSightFlaggedEntryObjectTargetClears(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	to := spawnAt(0x6B4F, 190, 110)
	validator := &fakeSegmentClipValidator{
		reports: []ClipReport{
			{Outcome: ClipBlocked, NativeResult: monster.NavResultBlocked, SightFlaggedEntry: true, Rest: from},
		},
		owners: map[simulation.Spawn]simulation.NavOwner{
			from: simulation.TerrainOwner(),
			to:   {Kind: simulation.NavOwnerObject},
		},
	}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	if !rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("flagged entry to an object stand reported blocked")
	}
}

// On a chained line the step-3 test judges the FINAL leg's endpoints
// (its start is the point the previous leg reached), not the line's
// origin: the first leg continues with its rest on an object stand, so
// the flagged second leg starts there and clears toward the terrain
// target, even though the line's origin stands on terrain.
func TestLineOfSightChainedFlaggedLegJudgedByItsOwnStart(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	mid := spawnAt(0x6B4F, 90, 110)
	to := spawnAt(0x6B4F, 190, 110)
	object := simulation.NavOwner{Kind: simulation.NavOwnerObject}
	validator := &fakeSegmentClipValidator{
		reports: []ClipReport{
			{Outcome: ClipArrived, Rest: mid, RestOwner: object, continuation: true},
			{Outcome: ClipBlocked, NativeResult: monster.NavResultBlocked, SightFlaggedEntry: true, Rest: mid},
		},
		owners: map[simulation.Spawn]simulation.NavOwner{
			from: simulation.TerrainOwner(),
			mid:  object,
			to:   simulation.TerrainOwner(),
		},
	}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	if !rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("chained line whose final flagged leg starts on an object stand reported blocked")
	}
}

// The same flagged, failed leg between two terrain stands stays
// blocked: only terrain-to-terrain is refused, but it is refused.
func TestLineOfSightFlaggedEntryTerrainPairStaysBlocked(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	to := spawnAt(0x6B4F, 190, 110)
	validator := &fakeSegmentClipValidator{
		reports: []ClipReport{
			{Outcome: ClipBlocked, NativeResult: monster.NavResultBlocked, SightFlaggedEntry: true, Rest: from},
		},
		owners: map[simulation.Spawn]simulation.NavOwner{
			from: simulation.TerrainOwner(),
			to:   simulation.TerrainOwner(),
		},
	}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	if rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("flagged entry between two terrain stands reported clear")
	}
}

// The companion bit (the entered mesh's header-flags bit 3, the result
// word's 0x100) clears the same flagged, failed leg between two
// terrain stands outright: the endpoint cell types are never the
// deciding test once the bit rode along.
func TestLineOfSightFlaggedEntryRegionFlagClearsTerrainPair(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	to := spawnAt(0x6B4F, 190, 110)
	validator := &fakeSegmentClipValidator{
		reports: []ClipReport{
			{Outcome: ClipBlocked, NativeResult: monster.NavResultBlocked, SightFlaggedEntry: true, SightRegionFlag: true, Rest: from},
		},
		owners: map[simulation.Spawn]simulation.NavOwner{
			from: simulation.TerrainOwner(),
			to:   simulation.TerrainOwner(),
		},
	}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	if !rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("flagged entry whose mesh carries the region flag reported blocked between two terrain stands")
	}
}

// The caster's retained owner is its endpoint cell: a caster standing
// on the object clears the line to a terrain target without any fresh
// resolution of its own position.
func TestLineOfSightFlaggedEntryObjectCasterClears(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	to := spawnAt(0x6B4F, 190, 110)
	validator := &fakeSegmentClipValidator{
		reports: []ClipReport{
			{Outcome: ClipBlocked, NativeResult: monster.NavResultClipped, SightFlaggedEntry: true, Rest: from},
		},
		owners: map[simulation.Spawn]simulation.NavOwner{
			to: simulation.TerrainOwner(),
		},
	}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	caster := simulation.NavOwner{Kind: simulation.NavOwnerObject}
	if !rt.LineOfSight(from, caster, to) {
		t.Fatal("flagged entry from an object stand reported blocked")
	}
}

// Without the flagged entry, an object target behind a failed leg is
// still refused: step 3 keys on the entry bit, not on the endpoint
// alone. A dungeon endpoint clears the same way an object one does.
func TestLineOfSightSightEntryBitIsRequired(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	to := spawnAt(0x6B4F, 190, 110)
	owners := map[simulation.Spawn]simulation.NavOwner{
		from: simulation.TerrainOwner(),
		to:   {Kind: simulation.NavOwnerDungeon},
	}
	unflagged := &fakeSegmentClipValidator{
		reports: []ClipReport{
			{Outcome: ClipBlocked, NativeResult: monster.NavResultBlocked, Rest: from},
		},
		owners: owners,
	}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: unflagged}}
	if rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("unflagged failed leg to a dungeon stand reported clear")
	}

	flagged := &fakeSegmentClipValidator{
		reports: []ClipReport{
			{Outcome: ClipBlocked, NativeResult: monster.NavResultBlocked, SightFlaggedEntry: true, Rest: from},
		},
		owners: owners,
	}
	rt = &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: flagged}}
	if !rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("flagged entry to a dungeon stand reported blocked")
	}
}

// A validator without the leg seam answers the whole chord at once;
// its blocked report gets the same step-3 judgment.
func TestLineOfSightFlaggedEntryWholeClip(t *testing.T) {
	from := spawnAt(0x6B4F, 30, 110)
	to := spawnAt(0x6B4F, 190, 110)
	validator := &fakeWholeClipValidator{
		report: ClipReport{Outcome: ClipBlocked, NativeResult: monster.NavResultBlocked, SightFlaggedEntry: true, Rest: from},
		owners: map[simulation.Spawn]simulation.NavOwner{
			from: simulation.TerrainOwner(),
			to:   {Kind: simulation.NavOwnerObject},
		},
	}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	if !rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("whole-clip flagged entry to an object stand reported blocked")
	}

	validator.report.SightFlaggedEntry = false
	if rt.LineOfSight(from, simulation.NavOwner{}, to) {
		t.Fatal("whole-clip unflagged block to an object stand reported clear")
	}
}

/*
================
fakeWholeClipValidator

fakeWholeClipValidator answers whole-chord clips only (no leg seam),
with canned endpoint owners for the step-3 judgment.
================
*/
type fakeWholeClipValidator struct {
	report ClipReport
	owners map[simulation.Spawn]simulation.NavOwner
}

/*
================
fakeWholeClipValidator.ClipMovementPath
================
*/
func (f *fakeWholeClipValidator) ClipMovementPath(_, _ simulation.Spawn) ClipReport {
	return f.report
}

/*
================
fakeWholeClipValidator.ResolveNavOwner
================
*/
func (f *fakeWholeClipValidator) ResolveNavOwner(at simulation.Spawn, _ simulation.NavOwner) (simulation.NavOwner, float64, bool) {
	owner, ok := f.owners[at]
	return owner, at.Y, ok
}

// Outdoor and dungeon positions never see each other.
func TestLineOfSightCrossPlane(t *testing.T) {
	clear := &fakeClipValidator{report: ClipReport{Outcome: ClipArrived}}
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: clear}}
	outdoor := spawnAt(0x6B4F, 30, 110)
	dungeon := simulation.Spawn{RegionID: 0x8000 | 0x6B4F, X: 30, Z: 110}
	if rt.LineOfSight(outdoor, simulation.NavOwner{}, dungeon) {
		t.Fatal("line across the dungeon boundary reported clear")
	}
	if clear.calls != 0 {
		t.Fatalf("cross-plane line reached the validator %d times", clear.calls)
	}
}

/*
================
sightEntryStand

A stand at (regionID, x, y, z) lifted onto the surface its height
names, with that surface's owner: the endpoint a sight fixture judges.
The height matters: the teleport rule arbitrates terrain against
object by nearest height, so a stand is measured at the height of the
surface it claims.
================
*/
func sightEntryStand(t *testing.T, v *WaterValidator, regionID uint16, x, y, z float64) (simulation.Spawn, simulation.NavOwner) {
	t.Helper()
	at := simulation.Spawn{RegionID: regionID, X: x, Y: y, Z: z}
	owner, height, ok := v.ResolveNavOwner(at, simulation.NavOwner{})
	if !ok {
		t.Fatalf("no surface under %+v", at)
	}
	at.Y = height
	return at, owner
}

/*
================
TestLineOfSightFlaggedEntryOnShippedMesh

Step 3 (#5345) on shipped geometry. The segment from open ground onto
asset 1954's cells crosses a 0x80-flagged outline edge and then fails
inside the mesh, so the leg is blocked with the entry marked. The
target stands on the object, so the line is clear; the same flagged,
failed leg aimed at the terrain stand just past the mesh stays
blocked.
================
*/
func TestLineOfSightFlaggedEntryOnShippedMesh(t *testing.T) {
	validator := realAuthorityValidator(t)
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}

	from, fromOwner := sightEntryStand(t, validator, sightEntryRegion, sightEntryFromX, sightEntryFromY, sightEntryZ)
	to, toOwner := sightEntryStand(t, validator, sightEntryRegion, sightEntryToX, sightEntryToY, sightEntryZ)
	if fromOwner.Kind != simulation.NavOwnerTerrain || toOwner.Kind != simulation.NavOwnerObject {
		t.Fatalf("fixture: stands resolve %v -> %v, want terrain -> object", fromOwner.Kind, toOwner.Kind)
	}
	if seg := validator.ClipMovementSegmentFrom(from, fromOwner, to); seg.Outcome != ClipBlocked || !seg.SightFlaggedEntry {
		t.Fatalf("fixture: segment onto the flagged mesh is %s sight %v, want blocked with the entry marked", seg.Outcome, seg.SightFlaggedEntry)
	}
	if !rt.LineOfSight(from, fromOwner, to) {
		t.Fatal("line onto the flagged mesh's own stand reported blocked")
	}

	past, pastOwner := sightEntryStand(t, validator, sightEntryRegion, sightEntryPastX, sightEntryPastY, sightEntryZ)
	if pastOwner.Kind != simulation.NavOwnerTerrain {
		t.Fatalf("fixture: stand past the mesh resolves %v, want terrain", pastOwner.Kind)
	}
	if seg := validator.ClipMovementSegmentFrom(from, fromOwner, past); seg.Outcome != ClipBlocked || !seg.SightFlaggedEntry {
		t.Fatalf("fixture: segment past the flagged mesh is %s sight %v, want blocked with the entry marked", seg.Outcome, seg.SightFlaggedEntry)
	}
	if rt.LineOfSight(from, fromOwner, past) {
		t.Fatal("flagged entry between two terrain stands reported clear")
	}
}

// flaggedEntryDeckPayload is a 40x40 ground-level deck (object-local
// y = 0, the deckPayload shape) whose WEST outline edge carries the
// 0x80 sight flag and whose EAST outline edge is a sealed 0x3 rail: a
// chord entering from the west is marked at the entry and then fails
// inside the mesh (#5345).
/*
================
flaggedEntryDeckPayload
================
*/
func flaggedEntryDeckPayload() []byte {
	vertices := [][3]float32{{-20, 0, -20}, {20, 0, -20}, {20, 0, 20}, {-20, 0, 20}}
	cells := [][3]uint16{{0, 1, 2}, {0, 2, 3}}
	outline := []testNavEdge{
		{0, 1, 0, 0xffff, 0x3},
		{1, 2, 0, 0xffff, 0x3},
		{2, 3, 1, 0xffff, 0x3},
		{3, 0, 1, 0xffff, 0x80},
	}
	internal := []testNavEdge{{0, 2, 0, 1, 0x0}}
	return encodeObjectNavPayload(vertices, cells, outline, internal)
}

// sightRegionDeckRoot builds the syntheticObjectNavRoot world shape
// reduced to one ground-level flagged-entry deck (asset 600 at
// (500, 500)) whose mesh JSON carries the given header flags word, so
// the only difference between two roots is the retained bit 3.
/*
================
sightRegionDeckRoot
================
*/
func sightRegionDeckRoot(t *testing.T, navFlags int) string {
	t.Helper()
	root := t.TempDir()
	writeTestAsset(t, root, "assets/world/world-region-catalog.json", `{
		"regionsById": {
			"0x6b4f": [{
				"id": "0x6b4f",
				"seedRegionId": "0x6b4f",
				"worldRegionsPublicPath": "/assets/world/outdoor/world-regions.json",
				"bundlePublicPath": "/assets/world/outdoor/regions/region-6b4f.json"
			}]
		}
	}`)
	writeTestAsset(t, root, "assets/world/outdoor/world-regions.json", `{
		"regionSize": 1920,
		"seedRegionId": "0x0000",
		"regions": [
			{"id": "0x6b4f", "bundlePublicPath": "/assets/world/outdoor/regions/region-6b4f.json"}
		]
	}`)

	const axis = 96
	heightMap := encodeHeightMap(make([]float32, 97*97))
	writeTestAsset(t, root, "assets/world/outdoor/regions/region-6b4f.json", fmt.Sprintf(`{
		"source": {"sectorId": "0x6b4f", "sectorX": 79, "sectorY": 107},
		"terrain": {"sectors": [{"sectorX": 79, "sectorY": 107, "blocks": []}]},
		"objects": {"resourceIndexPublicPath": "/assets/world/outdoor/object-resources.json"},
		"navmesh": {
			"regionSize": 1920,
			"tileSize": 20,
			"tilesPerAxis": 96,
			"heightMapAxisVertices": 97,
			"regions": [{
				"dx": 0, "dz": 0, "regionId": 27471,
				"heightMap": %q, "blockedTiles": %q, "tileCellIds": %q,
				"cells": {"count": 1},
				"objects": [
					{"assetId": 600, "x": 500, "y": 0, "z": 500, "yaw": 0, "linkEdgeCount": 0}
				]
			}]
		}
	}`,
		heightMap,
		base64.StdEncoding.EncodeToString(make([]byte, axis*axis)),
		base64.StdEncoding.EncodeToString(make([]byte, axis*axis*4))))

	writeTestAsset(t, root, "assets/world/outdoor/object-resources.json", `{
		"bsr": [
			{"objectId": 600, "renderMeshSection": {"paths": ["prim/mesh/test/flagged_deck.bms"]}}
		],
		"meshFiles": [
			{"sourcePath": "prim/mesh/test/flagged_deck.bms", "publicPath": "/assets/world/outdoor/object-meshes/flagged_deck.json"}
		]
	}`)
	writeTestAsset(t, root, "assets/world/outdoor/object-meshes/flagged_deck.json",
		meshJSONWithFlags(flaggedEntryDeckPayload(), navFlags))
	return root
}

// The 0x100 arm end to end (#5345): a terrain-to-terrain sight line
// entering the flagged deck from open ground fails at its east rail.
// With the mesh's header-flags bit 3 set the line clears outright;
// without it the same line stays blocked.
/*
================
TestLineOfSightSightRegionFlagOnSyntheticMesh
================
*/
func TestLineOfSightSightRegionFlagOnSyntheticMesh(t *testing.T) {
	for _, tc := range []struct {
		name      string
		navFlags  int
		wantClear bool
	}{
		{name: "region flag set", navFlags: objectNavFlagRegion, wantClear: true},
		{name: "region flag clear", navFlags: 0, wantClear: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			validator := NewWaterValidator(sightRegionDeckRoot(t, tc.navFlags))
			rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}

			from, fromOwner := sightEntryStand(t, validator, 0x6B4F, 440, 0, 500)
			to, toOwner := sightEntryStand(t, validator, 0x6B4F, 560, 0, 500)
			if fromOwner.Kind != simulation.NavOwnerTerrain || toOwner.Kind != simulation.NavOwnerTerrain {
				t.Fatalf("fixture: stands resolve %v -> %v, want terrain -> terrain", fromOwner.Kind, toOwner.Kind)
			}
			seg := validator.ClipMovementSegmentFrom(from, fromOwner, to)
			if seg.Outcome != ClipBlocked || !seg.SightFlaggedEntry {
				t.Fatalf("fixture: segment across the flagged deck is %s sight %v, want blocked with the entry marked", seg.Outcome, seg.SightFlaggedEntry)
			}
			if seg.SightRegionFlag != tc.wantClear {
				t.Fatalf("segment region flag = %v, want %v", seg.SightRegionFlag, tc.wantClear)
			}
			if got := rt.LineOfSight(from, fromOwner, to); got != tc.wantClear {
				t.Fatalf("line of sight = %v, want %v", got, tc.wantClear)
			}
		})
	}
}

/*
================
TestLineOfSightAgreesAcrossABlockedEndTile
================
*/
func TestLineOfSightAgreesAcrossABlockedEndTile(t *testing.T) {
	validator := realAuthorityValidator(t)
	rt := &Runtime{ClientClip: &ClientClip{Mode: ClipApply, Validator: validator}}
	onTile := simulation.Spawn{RegionID: slopeRegion, X: slopeTileEndX, Y: -48.4, Z: slopeZ}
	below := simulation.Spawn{RegionID: slopeRegion, X: slopeBelowX, Y: -58.2, Z: slopeZ}
	if report := validator.ClipMovementPath(below, onTile); report.Outcome != ClipBlocked || !report.BlockedAtGoal {
		t.Fatalf("the walk in should clip on the goal's own tile: %+v", report)
	}
	out := rt.LineOfSight(onTile, simulation.NavOwner{}, below)
	in := rt.LineOfSight(below, simulation.NavOwner{}, onTile)
	if !out || !in {
		t.Fatalf("line out %v, line in %v: both must be clear", out, in)
	}
}
