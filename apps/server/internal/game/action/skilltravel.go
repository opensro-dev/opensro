/*
===========================================================================

skilltravel.go - navigation plans shared by ground travel and target charges

Planning is read-only. The cast owner commits a validated destination with
its resource debit and damage, then publishes that same quantized X/Z pair.
Surface height remains precise so travel cannot bury actors under geometry.

===========================================================================
*/

package action

import (
	"math"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
)

// landingExitSteps is how many seats planSkillMove tries along the chord,
// the requested one first, before it refuses a landing with no exit.
const landingExitSteps = 8

// landingExitProbe is the length of each exit leg landingHasExit walks
// from a seat; landingExitProgress is how far one must get to count.
const landingExitProbe = 12.0
const landingExitProgress = 2.0

// A terrain cell is 20 units wide. A leg longer than its diagonal proves
// we can leave it, even when the point lies in the corner under a deck.
const terrainExitDistance = 30.0
const terrainExitMinimum = 29.0

// landingExitDirections is the number of exit legs, evenly spaced.
const landingExitDirections = 8

// clickReached is how close to the click the walk must end for the
// clicked height to describe the landing.
const clickReached = 1.0

/*
================
skillLanding

How a movement skill picks the surface it lands on.
================
*/
type skillLanding uint8

const (
	landWalked  skillLanding = iota // the cell the walk rests on
	landClicked                     // the cell nearest the clicked height
	landCut                         // the cell nearest the height the walk reached
)

/*
================
skillTravelPlan

Position, retained navigation cell and wire point describe one destination.
================
*/
type skillTravelPlan struct {
	to    simulation.Spawn
	owner simulation.NavOwner
	point wire.SkillCastFacingPoint
}

/*
================
planSkillTravel

The reference server queries movement from the caster's own cell. Navigation refusal leaves
all authority unchanged; clipping retains the surface actually reached.
================
*/
func (rt *Runtime) planSkillTravel(name string, from simulation.Spawn, owner simulation.NavOwner, to simulation.Spawn) (skillTravelPlan, bool) {
	return rt.planSkillMove(name, from, owner, to, landWalked)
}

/*
================
planSkillTeleport

tel2 lands at once: the destination is seated by FindNavCell at the point
itself (nearest |deltaY|, terrain wins ties): the v1.188 server checks a
teleport point afresh, with no owner hint, and keeps an object cell only
when its height difference is strictly smaller than the terrain's. It is
the same rule movement.ts applies to a kind-2 displacement. Never by the
walk's resting surface. Seating with that surface as the hint kept a
terrain owner and dropped a Wizard who teleported across a deck onto the
ground under it (region 0x6687, y -30 -> -111, #3927).

A click past the skill's range is cut on the straight line to it, and the
height there is nobody's click. An arched bridge rises above that line, so
the ground under it was the nearer layer (region 0x61A5: line 82, deck 98,
ground 73). The v1.188 server reads the height after its move query, on
the surface the move reached, and so does landCut.
================
*/
func (rt *Runtime) planSkillTeleport(name string, from simulation.Spawn, owner simulation.NavOwner, to, clicked simulation.Spawn) (skillTravelPlan, bool) {
	landing := landCut
	if groundDistance(to, clicked) <= clickReached {
		landing = landClicked
	}
	return rt.planSkillMove(name, from, owner, to, landing)
}

/*
================
groundDistance

The X/Z distance between two places, across region borders.
================
*/
func groundDistance(a, b simulation.Spawn) float64 {
	return math.Hypot(worldgeom.Delta(
		worldgeom.RegionXZ{RegionID: a.RegionID, X: a.X, Z: a.Z},
		worldgeom.RegionXZ{RegionID: b.RegionID, X: b.X, Z: b.Z},
	))
}

/*
================
planSkillMove

The shared planner. The walk still refuses or clips the destination; only
the landing seat differs between travel and teleport.

Port-only, not native; the default by owner decision 2026-11-24 (#2807: "we
dont need to copy native bugs"). The v1.188 server commits a clipped stop on
any standable cell, so Aerial Teleport could seat a character on a tree's
object cell it can never walk off. A landing must have a walkable exit: the
requested seat is kept when it has one, otherwise the stop is pulled back
along the chord to the furthest seat that does, and a cast with no such
seat is refused (the caster keeps its place and its resources).
================
*/
func (rt *Runtime) planSkillMove(name string, from simulation.Spawn, owner simulation.NavOwner, to simulation.Spawn, landing skillLanding) (skillTravelPlan, bool) {
	if rt.ConstrainMovement == nil && rt.ConstrainWalk == nil {
		return skillTravelPlan{}, false
	}
	plan, ok := rt.planSkillSeat(name, from, owner, to, landing)
	if !ok {
		return skillTravelPlan{}, false
	}
	if rt.landingHasExit(name, plan) {
		return plan, true
	}
	a := worldgeom.RegionXZ{RegionID: from.RegionID, X: from.X, Z: from.Z}
	b := worldgeom.RegionXZ{RegionID: plan.to.RegionID, X: plan.to.X, Z: plan.to.Z}
	if landing == landClicked {
		landing = landCut
	}
	for step := 1; step < landingExitSteps; step++ {
		fraction := 1 - float64(step)/landingExitSteps
		p := worldgeom.Interpolate(a, b, fraction)
		back := simulation.Spawn{RegionID: p.RegionID, X: p.X, Y: from.Y + (to.Y-from.Y)*fraction, Z: p.Z, Angle: to.Angle}
		if candidate, ok := rt.planSkillSeat(name, from, owner, back, landing); ok && rt.landingHasExit(name, candidate) {
			return candidate, true
		}
	}
	return skillTravelPlan{}, false
}

/*
================
landingHasExit

A short walk can succeed entirely inside a large sealed object (asset
861 in BR-261227-0242-4D23). Check the final seat first, then probe for
an exit on its own navigation layer.
================
*/
func (rt *Runtime) landingHasExit(name string, plan skillTravelPlan) bool {
	if rt.placementEnclosed(plan.to) {
		return false
	}
	probeLength, minimum := landingExitProbe, landingExitProgress
	if plan.owner.Kind == simulation.NavOwnerTerrain {
		probeLength, minimum = terrainExitDistance, terrainExitMinimum
	}
	for i := 0; i < landingExitDirections; i++ {
		angle := 2 * math.Pi * float64(i) / landingExitDirections
		seat := worldgeom.RegionXZ{RegionID: plan.to.RegionID, X: plan.to.X, Z: plan.to.Z}
		// A leg near a region edge crosses the seam into the next region.
		end := worldgeom.NormalizeOutdoor(worldgeom.RegionXZ{RegionID: seat.RegionID, X: seat.X + probeLength*math.Cos(angle), Z: seat.Z + probeLength*math.Sin(angle)})
		probe := simulation.Spawn{RegionID: end.RegionID, X: end.X, Y: plan.to.Y, Z: end.Z, Angle: plan.to.Angle}
		walked, _, err := rt.constrainWalk(name, plan.to, plan.owner, probe)
		if err != nil {
			continue
		}
		dx, dz := worldgeom.Delta(seat, worldgeom.RegionXZ{RegionID: walked.RegionID, X: walked.X, Z: walked.Z})
		if math.Hypot(dx, dz) >= minimum {
			return true
		}
	}
	return false
}

/*
================
planSkillSeat

One destination: the walk refuses or clips it, then the landing is seated.
A walk stopped short of the click lands on the surface it reached.
================
*/
func (rt *Runtime) planSkillSeat(name string, from simulation.Spawn, owner simulation.NavOwner, to simulation.Spawn, landing skillLanding) (skillTravelPlan, bool) {
	requested := to
	to, walk, err := rt.constrainWalk(name, from, owner, to)
	if err != nil {
		return skillTravelPlan{}, false
	}
	height := to.Y
	if landing == landClicked && groundDistance(to, requested) <= clickReached {
		height = requested.Y
	}
	to.X, to.Z = math.Trunc(to.X), math.Trunc(to.Z)
	owner = walk.Rest
	if rt.ResolveNavOwner != nil && landing != landWalked {
		owner, to.Y = rt.seatTeleport(to, walk.Rest, height)
	} else if rt.ResolveNavOwner != nil {
		if resolved, y, ok := rt.ResolveNavOwner(to, walk.Rest); ok {
			owner, to.Y = resolved, y
		}
	}
	point, ok := wire.NewSkillCastFacingPoint(to.RegionID, to.X, to.Y, to.Z)
	if !ok {
		return skillTravelPlan{}, false
	}
	return skillTravelPlan{to: to, owner: owner, point: point}, true
}

/*
================
seatTeleport

A teleport's landing cell: of the cells at the point, the one nearest the
given height (FindNavCell, terrain wins ties). The point is seated
afresh, with no owner hint (#3927), and the cell the walk itself rests on
is weighed beside it. The quantized point can sit just off the edge of
the deck the walk ended on, where the fresh query no longer finds that
deck and answers with the terrain far below it: a Wizard teleporting on
Lord Yarkan's arena deck (region 0x697E, y 583) was seated on the
terrain at y 338 inside a closed pocket under the arena (#6107). The
walk's resting cell is a cell at the point too, so it stays a candidate.
================
*/
func (rt *Runtime) seatTeleport(to simulation.Spawn, rest simulation.NavOwner, height float64) (simulation.NavOwner, float64) {
	owner, y := rest, to.Y
	best := math.Inf(1)
	at := to
	at.Y = height
	if fresh, freshY, ok := rt.ResolveNavOwner(at, simulation.NavOwner{}); ok {
		owner, y, best = fresh, freshY, math.Abs(freshY-height)
	}
	// A fresh cell at that height itself: none can be nearer.
	if best == 0 || !rest.Resolved() {
		return owner, y
	}
	if held, heldY, ok := rt.ResolveNavOwner(to, rest); ok && math.Abs(heldY-height) < best {
		owner, y = held, heldY
	}
	return owner, y
}

/*
================
commitSkillTravel

The caller owns the character write door and has completed all refusal checks.
Replacing the movement segment makes the arrival the next authoritative pose.
================
*/
func (rt *Runtime) commitSkillTravel(key string, character *enterworld.Character, plan skillTravelPlan) {
	state := rt.Worlds.Update(key, func() simulation.WorldState { return simulation.SeedWorldState(character) }, func(w *simulation.WorldState) {
		w.Spawn = plan.to
		w.MoveSegment = nil
		w.SetGoalOwner(plan.owner)
		w.SpawnSet = true
		w.MovementSourceSeeded = true
		w.LifeRevision++
	})
	writeBackTeleport(character, state)
	rt.notePlacement(character, "skill-travel")
	character.World.MoveSegment = nil
}

/*
================
chargeSkillGoal

The reference server's tel3 branch caps the three-dimensional displacement at its range.
Within range it backs off the target by both body radii along that vector,
preserving target height before the navigation query resolves the surface.
================
*/
func chargeSkillGoal(from, target simulation.Spawn, limit uint32, contactRadius float64) (simulation.Spawn, bool) {
	goal, valid := positionSkillGoal(from, target, limit)
	if !valid || contactRadius < 0 || math.IsNaN(contactRadius) || math.IsInf(contactRadius, 0) {
		return simulation.Spawn{}, false
	}
	a := worldgeom.RegionXZ{RegionID: from.RegionID, X: from.X, Z: from.Z}
	b := worldgeom.RegionXZ{RegionID: target.RegionID, X: target.X, Z: target.Z}
	dx, dz := worldgeom.Delta(a, b)
	dy := target.Y - from.Y
	distance := math.Sqrt(dx*dx + dy*dy + dz*dz)
	if distance > float64(limit) || distance == 0 {
		return goal, true
	}
	point := worldgeom.Interpolate(a, b, 1-contactRadius/distance)
	return simulation.Spawn{RegionID: point.RegionID, X: point.X, Y: target.Y, Z: point.Z, Angle: from.Angle}, true
}
