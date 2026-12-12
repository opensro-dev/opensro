/*
===========================================================================

constrain.go - the movement geometry seam: constrained chords and line
of sight

The server-authoritative geometry questions other lanes ask of the
movement runtime without a 0x7738 request in hand: ConstrainMovement and
ConstrainMovementFrom clip a requested chord to its first blocking
contact and validate the approach (player clicks, pickup approaches and
other system-generated moves), and LineOfSight answers the skill
prerequisite check's sight test on the same clip seams. Nothing here
commits a move; the handlers in runtime.go do.

===========================================================================
*/
package movement

import (
	"math"

	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
==================
ConstrainMovement

ConstrainMovement is the single server-authoritative geometry seam used by
player clicks and system-generated movement such as pickup approaches.
It clips the requested chord to the first blocking contact, then validates
the reachable approach before committing it.
==================
*/
func (rt *Runtime) ConstrainMovement(characterName string, from, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) {
	committed, _, refusal := rt.ConstrainMovementFrom(characterName, from, simulation.NavOwner{}, to)
	return committed, refusal
}

// maxLineOfSightLegs is the line-of-sight leg cap: the native test re-runs the
// move test from each reached point at most six times.
const maxLineOfSightLegs = 6

// lineOfSightSettleDistance is the within-5-units completion the movement
// query breaks a continuation run on (see continuedReport): a leg that started
// this close to the target settles the run, clear of its contact bits.
const lineOfSightSettleDistance = 5

// objectEdgeSightRecord is the object nav edge flag the server's object
// walk ORs into its move result as 0x80 when the walk meets that edge
// inside the mesh (the reference server's in-mesh walk), as its
// outside entry does (#5345). clipObjectRest marks SightFlaggedEntry on it.
const objectEdgeSightRecord byte = 0x80

// targetDeckTieUnits is how far an object deck may lie under a line target's
// height and still count as the cell the target stands on. Jangan's big
// gate stands at its placement height (-0.000015) over terrain at 0, and
// its own deck lies at -0.0017: the strict nearest-height rule gives the
// terrain by float noise. Inference: retail melee breaks gates, so the
// original counts the gate on its own mesh; one hundredth of a unit is the
// outline nudge margin's scale and far below any authored floor step.
const targetDeckTieUnits = 0.01

/*
================
clipConstrained

clipConstrained reports whether the client clip changed the goal a move
asked for: an applied blocking contact, or a reached rest point other
than the requested endpoint. A Y-only change is the floor lift every
arrival gets, not a constraint.
================
*/
func clipConstrained(requested, clipped simulation.Spawn, blocked bool) bool {
	return blocked || clipped.RegionID != requested.RegionID || clipped.X != requested.X || clipped.Z != requested.Z
}

/*
==================
LineOfSight

The server's line-of-sight test: the region-manager query the skill
prerequisite check asks for every action target
in phase 0x40. It runs the
ground move test leg by leg toward the target, at most
six legs; a leg whose result carries the linked bit (0x2) without the
failure bit 0x10000000 is re-run from the point it reached, and the
line is clear exactly when the final leg's result carries neither
failure bit (0x10000001). The clip validator is that move test, walked
from the caster's retained owner. Nobody moves, so no clip statistics
are counted.

Only an applied clip is authority: with the clip off or observing, walls
do not stop walks either, so they do not stop skills.

A blocked tile under either end does not block the line (#5306). The
walk probes only the tiles it enters, never the tile it departs from,
so a monster standing on a blocked slope tile steps and sees out
toward open ground; the mirror case, a line whose only block
is the goal's own tile (BlockedAtGoal), must be clear too, or that
monster hits players who cannot hit it back. Inferred, not read from
the original (its terrain move test does not decompile cleanly): an
actor the original lets stand on a tile must be targetable there. A
wall between two open tiles still blocks both ways.

When the final leg entered an object across a 0x80-flagged outline
edge (SightFlaggedEntry, the move test's result bit 0x80), the native
judgment replaces the failure-bit test with the cell types of the
final leg's two endpoints (its start is the point the previous leg
reached): the line is blocked only when both stand on terrain cells -
an object or dungeon side sees through the entry (#5345). The word's
companion bit (0x100) is ported too: the decoder retains the entered
mesh's header-flags bit 3, the walk carries it to the report
(SightRegionFlag), and it clears the line before the endpoint test.
No shipped mesh sets that bit (census on #5345: 0 of 1191 payloads),
so on current data the endpoint test alone decides.
==================
*/
func (rt *Runtime) LineOfSight(from simulation.Spawn, fromOwner simulation.NavOwner, to simulation.Spawn) bool {
	if !worldgeom.SamePlane(from.RegionID, to.RegionID) {
		return false
	}
	clip := rt.ClientClip
	if clip == nil || clip.Validator == nil || clip.Mode != ClipApply {
		return true
	}
	from, to = simulation.NormalizeSpawnFrame(from), simulation.NormalizeSpawnFrame(to)
	segments, ok := clip.Validator.(segmentClipValidator)
	if !ok {
		// Validators without a leg seam keep the single-query answer;
		// a flagged entry still earns the step-3 cell-type judgment.
		var report ClipReport
		if owned, ok := clip.Validator.(ownerClipValidator); ok {
			report = owned.ClipMovementPathFrom(from, fromOwner, to)
		} else {
			report = clip.Validator.ClipMovementPath(from, to)
		}
		if report.Outcome != ClipBlocked || report.BlockedAtGoal {
			return sightReachesFloor(clip.Validator, report, to)
		}
		return lineOfSightStep3Clear(clip.Validator, report, from, fromOwner, to)
	}
	var report ClipReport
	legFrom, legOwner := from, fromOwner
	for leg := 0; leg < maxLineOfSightLegs; leg++ {
		report = segments.ClipMovementSegmentFrom(legFrom, legOwner, to)
		if report.NativeResult&monster.NavResultBlocked != 0 {
			return lineOfSightVerdict(clip.Validator, report, legFrom, legOwner, to)
		}
		if report.BlockedAtGoal {
			return sightReachesFloor(clip.Validator, report, to)
		}
		if !report.continuation {
			return lineOfSightVerdict(clip.Validator, report, legFrom, legOwner, to)
		}
		// A continued leg is not a failure: when the leg started within
		// the native completion distance of the target, the movement query settles
		// the run and clears the contact bits (continuedReport), so an
		// open outline exit's Clipped bit must not refuse the line.
		// Settlement measures all three axes, including the floor gap.
		if lineOfSightSettles(legFrom, to) {
			return true
		}
		legFrom, legOwner = report.Rest, report.RestOwner
	}
	// The leg cap ran out on a leg that still continues: the line-of-sight
	// test judges the final leg's result, and a continuing leg carries no failure.
	// In a dungeon we still need evidence that we reached the target floor.
	return !arrivalKeepsRestOnPlane(to.RegionID)
}

/*
================
sightReachesFloor

A dungeon walk follows the caster's connected cells to the requested
X/Z. Arrival can be directly above or below the target. Compare the
walked endpoint, never the caster height (ramps). Only resolve a second
floor when the target's height hint differs beyond rounding noise.
================
*/
func sightReachesFloor(validator ClipPathValidator, report ClipReport, to simulation.Spawn) bool {
	if !arrivalKeepsRestOnPlane(to.RegionID) {
		return true
	}
	const floorTolerance = 1.0
	if math.Abs(report.Rest.Y-to.Y) <= floorTolerance {
		return true
	}
	surface, ok := validator.(interface {
		dungeonSpawnHeightAt(regionID uint16, x, authoredY, z float64) (float64, bool)
	})
	if !ok {
		return false
	}
	y, found := surface.dungeonSpawnHeightAt(to.RegionID, to.X, to.Y, to.Z)
	return found && math.Abs(report.Rest.Y-y) <= floorTolerance
}

/*
================
lineOfSightVerdict

The judgment the native line test makes on its final leg's result:
with no flagged entry, the failure bits (0x10000001) decide; with one,
the endpoint cell-type test replaces them (lineOfSightStep3Clear).
================
*/
func lineOfSightVerdict(validator ClipPathValidator, report ClipReport, from simulation.Spawn, fromOwner simulation.NavOwner, to simulation.Spawn) bool {
	if report.SightFlaggedEntry {
		return lineOfSightStep3Clear(validator, report, from, fromOwner, to)
	}
	return report.NativeResult&(monster.NavResultClipped|monster.NavResultBlocked) == 0 &&
		sightReachesFloor(validator, report, to)
}

/*
================
lineOfSightStep3Clear

Step 3 of the native judgment (#5345): a leg that entered an object
across a 0x80-flagged outline edge blocks the line only when both of
the final leg's endpoint cells are terrain (its start is the point the
previous leg reached, not the line's origin). Either side standing on
an object or dungeon cell clears it - the failure bits the leg
collected inside the object do not refuse sight to the object's own
floor. A target at most targetDeckTieUnits over an object deck stands on
it (objectDeckProbe). When the entered mesh's header-flags bit 3 rode along
(SightRegionFlag, the result word's 0x100), the line clears outright,
before the endpoint test.
================
*/
func lineOfSightStep3Clear(validator ClipPathValidator, report ClipReport, from simulation.Spawn, fromOwner simulation.NavOwner, to simulation.Spawn) bool {
	if !report.SightFlaggedEntry || !sightReachesFloor(validator, report, to) {
		return false
	}
	if report.SightRegionFlag {
		return true
	}
	if !lineOfSightTerrainCell(validator, from, fromOwner) {
		return true
	}
	if !lineOfSightTerrainCell(validator, to, simulation.NavOwner{}) {
		return true
	}
	probe, ok := validator.(objectDeckProbe)
	return ok && probe.ObjectDeckUnder(to, targetDeckTieUnits)
}

/*
================
objectDeckProbe

The validator seam lineOfSightStep3Clear asks for an object deck at most
targetDeckTieUnits under a line target: a target spawned a float's noise
over its own deck stands on it. A deck above the target is a roof over it
(the overhang beside asset 1954 in TestLineOfSightFlaggedEntryOnShippedMesh).
================
*/
type objectDeckProbe interface {
	ObjectDeckUnder(p simulation.Spawn, depth float64) bool
}

/*
================
lineOfSightTerrainCell

Whether the cell an endpoint stands on is a terrain cell: the retained
owner when the caller carries one, else the validator's fresh
resolution (the native teleport rule). A cell that cannot be resolved
reads as terrain, keeping the pre-step-3 refusal: step 3 only ever
clears a line on positive evidence of an object or dungeon stand.
================
*/
func lineOfSightTerrainCell(validator ClipPathValidator, at simulation.Spawn, hint simulation.NavOwner) bool {
	owner := hint
	if !owner.Resolved() {
		resolver, ok := validator.(navOwnerResolver)
		if !ok {
			return true
		}
		resolved, _, found := resolver.ResolveNavOwner(at, simulation.NavOwner{})
		if !found {
			return true
		}
		owner = resolved
	}
	return owner.Kind == simulation.NavOwnerTerrain
}

// navOwnerResolver is the validator's fresh surface-owner resolution,
// the cell an endpoint stands on when no owner is retained for it.
type navOwnerResolver interface {
	ResolveNavOwner(at simulation.Spawn, hint simulation.NavOwner) (simulation.NavOwner, float64, bool)
}

/*
================
spawnDistanceSquared

The squared 3D distance between two spawns already in one frame.
================
*/
func spawnDistanceSquared(a, b simulation.Spawn) float64 {
	dx, dy, dz := a.X-b.X, a.Y-b.Y, a.Z-b.Z
	return dx*dx + dy*dy + dz*dz
}

/*
================
lineOfSightSettles

lineOfSightSettles reports whether a continued leg started within the
native completion distance of the target: the movement query (the
same break ClipMovementPathFrom models) compares the squared 3D
distance from the leg's start - not the point it reached - to the
target against 25 and ends the continuation run there. Sector
expansion puts both ends in the world frame first.
================
*/
func lineOfSightSettles(legFrom, to simulation.Spawn) bool {
	dx := to.X + float64(simulation.SectorX(to.RegionID)-simulation.SectorX(legFrom.RegionID))*1920 - legFrom.X
	dz := to.Z + float64(simulation.SectorY(to.RegionID)-simulation.SectorY(legFrom.RegionID))*1920 - legFrom.Z
	dy := to.Y - legFrom.Y
	return dx*dx+dy*dy+dz*dz < lineOfSightSettleDistance*lineOfSightSettleDistance
}

/*
==================
ConstrainMovementFrom

ConstrainMovementFrom is ConstrainMovement for a mover that retains its
surface owner (navowner.go, native source pNavCell). The walk starts from
fromOwner, and the committed goal stands on the surface it reached: its Y
is that surface's height, and the returned walk carries the owner spans the
caller commits with WorldState.CommitWalk. A caller without a retained owner
passes the zero owner and gets the native teleport rule at the start.
==================
*/
func (rt *Runtime) ConstrainMovementFrom(characterName string, from simulation.Spawn, fromOwner simulation.NavOwner, to simulation.Spawn) (simulation.Spawn, simulation.NavWalk, *simulation.MoveError) {
	if !worldgeom.SamePlane(from.RegionID, to.RegionID) {
		return from, simulation.NavWalk{}, &simulation.MoveError{
			NativeErrorCode: simulation.NativeErrorInvalidRequest,
			Reason:          "ground movement cannot cross the outdoor/dungeon authority boundary",
		}
	}
	// Client CRTNavMeshTerrain_Move (404970..40499C) keeps the reached
	// contact point on a blocked step. Validate that clipped approach,
	// not the unreachable requested endpoint, just as direction legs do.
	requested := to
	clipBlocked := false
	if rt.ClientClip != nil {
		to, clipBlocked = rt.ClientClip.ProcessStepFromGate(characterName, from, fromOwner, to, rt.gateFor(characterName))
	}
	if rt.PathGuard != nil {
		// A goal the clip already constrained is native-legal by
		// construction: the stock client composes target clicks past an
		// object edge and rests at the same contact. The endpoint
		// verdict exists for goals no stock client can compose, so it
		// must not discard the rest (Case B2); coverage refusals still
		// refuse, constrained or not.
		report, refusal := rt.PathGuard.InspectMoveFromReport(characterName, from, fromOwner, to)
		if refusal != nil && !(clipConstrained(requested, to, clipBlocked) && endpointBlockedOnly(report)) {
			return from, simulation.NavWalk{}, refusal
		}
	}
	to, walk := rt.walkOwners(from, fromOwner, to)
	return to, walk, nil
}

/*
==================
walkOwners

The surface ownership of an already constrained chord: the owner spans
walked from fromOwner, and the goal lifted onto the surface the walk
reached. Without a nav authority ownership stays unresolved.
==================
*/
func (rt *Runtime) walkOwners(from simulation.Spawn, fromOwner simulation.NavOwner, to simulation.Spawn) (simulation.Spawn, simulation.NavWalk) {
	if rt.Nav == nil {
		return to, simulation.NavWalk{}
	}
	walk := rt.Nav.WalkOwners(from, fromOwner, to)
	if owner, y, ok := rt.Nav.ResolveNavOwner(to, walk.Rest); ok {
		to.Y, walk.Rest = y, owner
	}
	return to, walk
}
