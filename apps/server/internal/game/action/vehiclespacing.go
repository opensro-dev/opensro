/*
===========================================================================

vehiclespacing.go - an unridden vehicle's random spot near its owner

Native (#5716, audit #4490 U11-14): a ride or transport its owner is not
riding does not stand frozen where it was left, and it never jumps to
him. The reference server's follow-state choice gives attack and pickup
pets the formation follow and every other companion the controller-
spacing state: while its owner is within 65 it keeps a random spot
about him - a direction from a 36-step table at a radius of its
preferred spacing plus its controller's size plus a random 1 to 5 -
and at 65 or more the state ends and it stands idle. Relocation to the
owner exists only for attack/pickup pets and fellows, so a vehicle is
never moved to its owner: not across planes, not when its way is
blocked.

This file models that state for the two vehicle bands (1 ride, 2
transport) whenever the companion does not follow (Runtime.companion
Follows: natively never, or with the port-only transport follow off).
The trade transport's parked tether is the state's other half and is
kept beside it (parkedVehicleTether). The preferred spacing and
controller size the native radius adds are not carried by the port's
companion data, so vehicleSpacingBaseRadius fixes the base and only
the traced random part varies: the one port-chosen value here.

===========================================================================
*/

package action

import (
	"math"
	"math/rand"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// vehicleSpacingReach ends the native spacing state: a vehicle
	// whose owner stands farther goes idle where it stands (traced in
	// the reference server's controller-spacing state).
	vehicleSpacingReach = 65.0
	// vehicleSpacingDirections counts the native random spot
	// directions: a 36-entry unit-vector table, one every ten degrees.
	vehicleSpacingDirections = 36
	// vehicleSpacingBaseRadius stands in for the native spot radius
	// base (the creature's stored preferred spacing plus its
	// controller's size), which the port's companion data does not
	// carry; only the random part below varies per pick.
	vehicleSpacingBaseRadius = 10.0
	// vehicleSpotRadiusJitter is the native random radius part: a
	// draw of 0..4, added as 1..5 past the base.
	vehicleSpotRadiusJitter = 5
	// vehicleSpotArrival is how close to its spot the vehicle stops.
	vehicleSpotArrival = 2.0
	// vehicleSpotAnchorDrift is how far the owner may wander from the
	// pose a spot was picked around before a fresh spot is picked
	// about the new pose (port-chosen: the native state re-judges on
	// its AI timer, which the port does not model).
	vehicleSpotAnchorDrift = 10.0
)

// vehicleSpotDraw is the spot pick's random word, a var so tests can
// script the draws (the quest gate's roll seam is the precedent).
var vehicleSpotDraw = rand.Uint32

/*
================
unriddenVehicleBand

The bands an unridden vehicle carries: 1 (a ride) or 2 (a trade
transport). Both take the native spacing state; the port-only transport
follow and the parked tether key on the transport alone (isVehicleCOS).
================
*/
func unriddenVehicleBand(tid uint16) bool {
	band := tid >> 11
	return band >= 1 && band <= 2
}

/*
================
parkedVehicleTether

The parked trade transport's hold on its trader: natively the first
primary actor is a vehicle, so it holds its owner within the trade
tether range of where it stands.
================
*/
func (rt *Runtime) parkedVehicleTether(division string, snapshot *enterworld.Character, cos *enterworld.CharacterCOS, nowMs int64) *simulation.Tether {
	return &simulation.Tether{Anchor: rt.companionLiveSpawn(division, snapshot, cos, nowMs),
		Range: simulation.TradeTransportTetherRange, Reason: simulation.TetherTradeTransport}
}

/*
================
advanceVehicleSpacing

One spacing tick for an unridden vehicle: inside its reach it walks to
(and keeps) its random spot about its owner; past the reach, or with
its owner somewhere it cannot be walked to, it stops where it stands.
Nothing here relocates the vehicle: the follower only ever walks.
================
*/
func (rt *Runtime) advanceVehicleSpacing(key petOwnerKey, state *petSession, snapshot *enterworld.Character, cos *enterworld.CharacterCOS, ref *enterworld.CharacterRef, nowMs int64) []simulation.Frame {
	follower := rt.vehicleSpacingFollower(key, state, snapshot, cos, nowMs)
	follower.SetRoutePlanner(rt.PlanCompanionRoute)
	// The trader's trail past walls is the port-only follow's alone;
	// spacing walks the plain step or stands.
	follower.SetOwnerTrail(false)
	block := rt.cosAbnormal(key.division, snapshot.Name, cos.GID)
	walk, run := cosParameter(ref, cos, block, movementWalkParameter), cosParameter(ref, cos, block, movementRunParameter)
	follower.SetMovementSpeeds(walk, rt.cosPacedRun(ref, run), nowMs)
	if rt.companionMovementBlocked(key.division, snapshot, cos) {
		return follower.Stop(nowMs)
	}
	owner := rt.liveSpawn(simulation.WorldKey(key.division, snapshot.Name), snapshot, nowMs)
	if !vehicleSpacingEngaged(follower.Position(nowMs), owner) {
		return follower.Stop(nowMs)
	}
	spot := vehicleSpot(state, follower, owner, nowMs)
	var constraint func(simulation.Spawn, simulation.Spawn) (simulation.Spawn, *simulation.MoveError)
	if rt.ConstrainMovement != nil {
		constraint = func(from, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) {
			return rt.ConstrainMovement(snapshot.Name, from, to)
		}
	}
	return follower.Approach(spot, float64(rt.cosPacedRun(ref, run)), nowMs, vehicleSpotArrival, constraint)
}

/*
================
vehicleSpacingFollower

The vehicle's walking follower, bound where the vehicle stands when it
has none: the parked pose the mover kept (companionLiveSpawn), never
its owner's pose. A rebind forgets the kept spot.
================
*/
func (rt *Runtime) vehicleSpacingFollower(key petOwnerKey, state *petSession, snapshot *enterworld.Character, cos *enterworld.CharacterCOS, nowMs int64) *simulation.PetFollower {
	if follower := state.mover.AnyFollower(); follower != nil && follower.GID() == cos.GID && state.refObjID == cos.RefObjID {
		return follower
	}
	follower := state.mover.FollowFrom(cos.GID, rt.companionLiveSpawn(key.division, snapshot, cos, nowMs))
	state.generation++
	state.refObjID = cos.RefObjID
	state.spacingSet = false
	return follower
}

/*
================
vehicleSpacingEngaged

Whether the spacing state holds between the vehicle's pose and its
owner's: the owner is somewhere the vehicle can be walked to (the
follow's region-compatibility predicate) and inside the reach.
================
*/
func vehicleSpacingEngaged(pose, owner simulation.Spawn) bool {
	if !monster.FollowLocationCompatible(pose.RegionID, owner.RegionID) {
		return false
	}
	return simulation.WorldDistance2D(pose, owner) < vehicleSpacingReach
}

/*
================
vehicleSpot

The vehicle's kept random spot about its owner. A fresh one is picked
when none is kept, or when the vehicle stands idle and its owner has
wandered from the pose the kept spot was picked around; while the
vehicle walks, the kept spot stands.
================
*/
func vehicleSpot(state *petSession, follower *simulation.PetFollower, owner simulation.Spawn, nowMs int64) simulation.Spawn {
	if state.spacingSet && (follower.Moving(nowMs) || simulation.WorldDistance2D(state.spacingAnchor, owner) <= vehicleSpotAnchorDrift) {
		return state.spacingSpot
	}
	direction := float64(vehicleSpotDraw()%vehicleSpacingDirections) * (2 * math.Pi / vehicleSpacingDirections)
	radius := vehicleSpacingBaseRadius + 1 + float64(vehicleSpotDraw()%vehicleSpotRadiusJitter)
	spot := simulation.Spawn{RegionID: owner.RegionID, X: owner.X + radius*math.Cos(direction), Y: owner.Y, Z: owner.Z + radius*math.Sin(direction)}
	state.spacingSpot, state.spacingAnchor, state.spacingSet = spot, owner, true
	return spot
}
