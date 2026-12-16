/*
===========================================================================

wiring_caravanmove.go - the caravan actors' ground movement

The movement hook the AI agents step through (caravanai Hooks.Move): every
step takes the normal ground clip; a blocked leg asks the outdoor road
search, and an open leg or a roam is walked as a pre-validated chord over
the following ticks. The actors themselves (identity, look, publication)
are wiring_caravanactors.go's.

===========================================================================
*/
package main

import (
	"math"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/caravanai"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	caravanRoadNodesPerTick   = 64
	caravanRoadAgentTickNodes = 24
	caravanRoadRetryCooldown  = 10
	caravanRoamChordMaxLen    = 320
	caravanRoadChordMaxLen    = 256
	// caravanRoamClimbMax is how far a roam leg's end may stand above the
	// ground under the roamer, in world units (10 a metre). A roam slot is
	// only somewhere to stand near the leader; past a canyon wall the path
	// clips where the wall's foot stops being walkable, up to 20 units up
	// it (#6443), and an escort stood there out of a floor player's line
	// of attack.
	caravanRoamClimbMax = 10
)

/*
================
caravanMove

Every step uses the normal ground clip. Blocked legs ask the existing
outdoor detour planner; missing geometry never authorizes a straight walk.
================
*/
func (game *gameplayPlane) caravanMove(name string, from, to caravanai.Waypoint, distance float32) (caravanai.Waypoint, bool) {
	next, arrived := game.caravanMoveStep(name, from, to, distance)
	if game.thiefCitySafeZoneBlocked(name, from, next) {
		delete(game.caravanChords, name)
		delete(game.caravanRoads, name)
		return from, false
	}
	return next, arrived
}

/*
================
thiefCitySafeZoneBlocked

Prevents an AI Thief from crossing into a non-Den city safe zone or town wall
rectangle (regioninfo.txt ThiefCartTownAreas), and forbids any move inside a
non-Den safe zone while carrying a summoned transport.
================
*/
func (game *gameplayPlane) thiefCitySafeZoneBlocked(name string, from, to caravanai.Waypoint) bool {
	if game.items == nil {
		return false
	}
	c := game.deps.CharacterByName(game.divisionID, name)
	if c == nil || c.Job.Type != domain.JobThief {
		return false
	}
	denRegion := caravanai.TownWaypoint(caravanai.TownThiefDen).RegionID
	if game.caravanAgents != nil {
		if den, ok := game.caravanAgents.Config().Terminals[caravanai.TownThiefDen]; ok && den.RegionID != 0 {
			denRegion = den.RegionID
		}
	}
	fromXZ := worldgeom.RegionXZ{RegionID: from.RegionID, X: float64(from.X), Z: float64(from.Z)}
	toXZ := worldgeom.RegionXZ{RegionID: to.RegionID, X: float64(to.X), Z: float64(to.Z)}
	hasTransport := false
	game.deps.Read(game.divisionID, func() {
		hasTransport = c.ActiveCOS != nil
	})
	if hasTransport {
		return game.items.CitySafeZoneEntered(fromXZ, toXZ, denRegion)
	}
	return !game.items.CitySafeZoneAt(fromXZ, denRegion) && game.items.CitySafeZoneEntered(fromXZ, toXZ, denRegion)
}

/*
================
caravanMoveStep
================
*/
func (game *gameplayPlane) caravanMoveStep(name string, from, to caravanai.Waypoint, distance float32) (caravanai.Waypoint, bool) {
	if caravanai.WaypointDistance(from, to) < 0.01 {
		return from, true
	}
	if next, arrived, ok := game.stepCaravanChord(name, from, to, distance); ok {
		return next, arrived
	}
	if to.Roam {
		if game.caravanRoads != nil {
			delete(game.caravanRoads, name)
		}
		return game.planRoamChord(name, from, to, distance)
	}
	if game.caravanRoads == nil {
		game.caravanRoads = make(map[string]*caravanRoad)
	}
	road := game.caravanRoads[name]
	if road != nil && caravanai.WaypointDistance(road.goal, to) > 64 {
		delete(game.caravanRoads, name)
		road = nil
	}
	if road != nil && road.failed {
		if road.cooldown > 1 && caravanai.WaypointDistance(road.from, from) < 1 && caravanai.WaypointDistance(road.goal, to) < 16 {
			road.cooldown--
			return from, false
		}
		delete(game.caravanRoads, name)
		road = nil
	}
	plane := movement.NewPlanes(game.movement, game.water).For(from.RegionID)
	a := simulation.Spawn{RegionID: from.RegionID, X: float64(from.X), Y: float64(from.Y), Z: float64(from.Z)}
	if road == nil {
		if next, arrived, ok := game.planOpenRoadChord(name, from, to, distance); ok {
			return next, arrived
		}
	}
	target := to
	if road != nil {
		if road.route == nil {
			nodes := caravanRoadNodesPerTick
			if game.caravanRoadBudgeted {
				nodes = game.grantCaravanRoadNodes(road)
			}
			if nodes <= 0 {
				return from, false
			}
			road.route = road.search.Advance(nodes)
			if road.route != nil {
				// The route owns its points. Release the search heap and visited grid.
				road.search = nil
			}
		}
		if road.route == nil {
			return from, false
		}
		if road.route.Status() != monster.NavigationRouteReady {
			road.failed = true
			road.cooldown = caravanRoadRetryCooldown
			road.from = from
			return from, false
		}
		if road.index < road.route.Len() {
			if road.checkedThrough <= road.index {
				road.checkedThrough = road.index + 1
				if next, ok := game.planCaravanDetour(name, road, from, to, distance); ok {
					return next, false
				}
			}
			p := road.route.Point(road.index)
			target = caravanai.Waypoint{RegionID: p.RegionID, X: float32(p.X), Y: float32(p.Y), Z: float32(p.Z)}
		}
	}
	region, x, z, arrived := caravanai.StepWaypoint(from.RegionID, from.X, from.Z, target, distance)
	goal := simulation.Spawn{RegionID: region, X: float64(x), Y: a.Y, Z: float64(z)}
	if road != nil {
		goal.Y = float64(target.Y)
	}
	path := plane.PlanPath(monster.Pose{RegionID: a.RegionID, X: a.X, Y: a.Y, Z: a.Z}, simulation.NavOwner{}, monster.Pose{RegionID: goal.RegionID, X: goal.X, Y: goal.Y, Z: goal.Z})
	if path == nil || path.Result()&(monster.NavResultBlocked|monster.NavResultClipped) != 0 {
		if road == nil {
			leg := to
			game.caravanRoads[name] = &caravanRoad{from: from, goal: to, search: game.water.NewRoadSearch(monster.Pose{RegionID: a.RegionID, X: a.X, Y: a.Y, Z: a.Z}, monster.Pose{RegionID: leg.RegionID, X: float64(leg.X), Y: float64(leg.Y), Z: float64(leg.Z)})}
			return from, false
		}
		if path != nil && path.Result()&monster.NavResultBlocked == 0 {
			rest := path.Rest()
			nextWp := caravanai.Waypoint{RegionID: rest.RegionID, X: float32(rest.X), Y: float32(rest.Y), Z: float32(rest.Z)}
			if caravanai.WaypointDistance(from, nextWp) >= 0.25 {
				if caravanai.WaypointDistance(nextWp, target) < 1.0 && road.index+1 < road.route.Len() {
					road.index++
				} else {
					delete(game.caravanRoads, name)
				}
				return nextWp, false
			}
		}
		delete(game.caravanRoads, name)
		return from, false
	}
	next := path.Rest()
	if arrived && road != nil {
		road.index++
		if road.index < road.route.Len() {
			arrived = false
		} else {
			delete(game.caravanRoads, name)
			arrived = caravanai.WaypointDistance(caravanai.Waypoint{RegionID: next.RegionID, X: float32(next.X), Z: float32(next.Z)}, to) < 0.01
		}
	}
	if arrived {
		delete(game.caravanRoads, name)
	}
	return caravanai.Waypoint{RegionID: next.RegionID, X: float32(next.X), Y: float32(next.Y), Z: float32(next.Z)}, arrived
}

/*
================
caravanRoad
================
*/
type caravanRoad struct {
	from           caravanai.Waypoint
	goal           caravanai.Waypoint
	search         *movement.RoadSearch
	route          *monster.NavigationRoute
	index          int
	checkedThrough int
	failed         bool
	cooldown       int
	// refused is set when the last tick's budget had no node left for this
	// search; the next tick sets one aside for it (grantCaravanRoadNodes).
	refused bool
}

/*
================
caravanChord

A pre-validated straight ground segment (up to 256-320 units) sampled across
subsequent 100ms ticks without repeating full-mesh PlanPath raycasts on each
20-75cm micro-step.
================
*/
type caravanChord struct {
	road       *caravanRoad
	nextIndex  int
	at         caravanai.Waypoint
	target     caravanai.Waypoint
	path       *monster.NavigationPath
	walked     float64
	length     float64
	reachesEnd bool
}

/*
================
stepCaravanChord
================
*/
func (game *gameplayPlane) stepCaravanChord(name string, from, to caravanai.Waypoint, distance float32) (caravanai.Waypoint, bool, bool) {
	chord := game.caravanChords[name]
	if chord == nil || chord.path == nil {
		return caravanai.Waypoint{}, false, false
	}
	if (chord.road != nil && chord.road != game.caravanRoads[name]) ||
		caravanai.WaypointDistance(chord.at, from) > 0.05 || math.Abs(float64(chord.at.Y-from.Y)) > 0.1 ||
		caravanai.WaypointDistance(chord.target, to) > 0.5 || chord.target.Roam != to.Roam {
		delete(game.caravanChords, name)
		return caravanai.Waypoint{}, false, false
	}
	chord.walked += float64(distance)
	if chord.walked >= chord.length {
		end := chord.path.Rest()
		next := caravanai.Waypoint{RegionID: end.RegionID, X: float32(end.X), Y: float32(end.Y), Z: float32(end.Z)}
		arrived := chord.reachesEnd
		if chord.road != nil {
			chord.road.index = chord.nextIndex
			if chord.nextIndex == chord.road.route.Len() {
				delete(game.caravanRoads, name)
				arrived = caravanai.WaypointDistance(next, to) < 0.01
			}
		}
		delete(game.caravanChords, name)
		return next, arrived, true
	}
	pose := chord.path.PoseAt(chord.walked / chord.length)
	next := caravanai.Waypoint{RegionID: pose.RegionID, X: float32(pose.X), Y: float32(pose.Y), Z: float32(pose.Z)}
	chord.at = next
	return next, false, true
}

/*
================
storeCaravanChord
================
*/
func (game *gameplayPlane) storeCaravanChord(name string, to caravanai.Waypoint, path *monster.NavigationPath, distance float32, chordLen float64, reachesEnd bool) caravanai.Waypoint {
	if game.caravanChords == nil {
		game.caravanChords = make(map[string]*caravanChord)
	}
	pose := path.PoseAt(float64(distance) / chordLen)
	next := caravanai.Waypoint{RegionID: pose.RegionID, X: float32(pose.X), Y: float32(pose.Y), Z: float32(pose.Z)}
	game.caravanChords[name] = &caravanChord{
		at:         next,
		target:     to,
		path:       path,
		walked:     float64(distance),
		length:     chordLen,
		reachesEnd: reachesEnd,
	}
	return next
}

/*
================
planCaravanDetour

Try one shortcut and the original segment at most once per route point.
Keep the original cursor until the actor walks the entire admitted segment.
================
*/
func (game *gameplayPlane) planCaravanDetour(name string, road *caravanRoad, from, to caravanai.Waypoint, distance float32) (caravanai.Waypoint, bool) {
	plane := movement.NewPlanes(game.movement, game.water).For(from.RegionID)
	start := monster.Pose{RegionID: from.RegionID, X: float64(from.X), Y: float64(from.Y), Z: float64(from.Z)}
	last := min(road.index+4, road.route.Len()-1)
	triedShortcut := false
	for i := last; i >= road.index; i-- {
		if triedShortcut && i != road.index {
			continue
		}
		p := road.route.Point(i)
		end := caravanai.Waypoint{RegionID: p.RegionID, X: float32(p.X), Y: float32(p.Y), Z: float32(p.Z)}
		length := caravanai.WaypointDistance(from, end)
		if length > caravanRoadChordMaxLen || length <= float64(distance)*2 {
			continue
		}
		path := plane.PlanPath(start, simulation.NavOwner{}, p)
		if path != nil && path.Result()&(monster.NavResultBlocked|monster.NavResultClipped) == 0 && math.Abs(path.Rest().Y-p.Y) < 1 {
			next := game.storeCaravanChord(name, to, path, distance, length, false)
			chord := game.caravanChords[name]
			chord.road = road
			chord.nextIndex = i + 1
			return next, true
		}
		triedShortcut = true
	}
	return from, false
}

/*
================
planRoamChord
================
*/
func (game *gameplayPlane) planRoamChord(name string, from, to caravanai.Waypoint, distance float32) (caravanai.Waypoint, bool) {
	plane := movement.NewPlanes(game.movement, game.water).For(from.RegionID)
	fromPose := monster.Pose{RegionID: from.RegionID, X: float64(from.X), Y: float64(from.Y), Z: float64(from.Z)}
	span := max(distance, float32(caravanRoamChordMaxLen))
	subRegion, subX, subZ, subArrived := caravanai.StepWaypoint(from.RegionID, from.X, from.Z, to, span)
	path := plane.PlanPath(fromPose, simulation.NavOwner{}, monster.Pose{RegionID: subRegion, X: float64(subX), Y: fromPose.Y, Z: float64(subZ)})
	if path == nil && span > distance {
		subRegion, subX, subZ, subArrived = caravanai.StepWaypoint(from.RegionID, from.X, from.Z, to, distance)
		path = plane.PlanPath(fromPose, simulation.NavOwner{}, monster.Pose{RegionID: subRegion, X: float64(subX), Y: fromPose.Y, Z: float64(subZ)})
	}
	if path == nil || path.Result()&monster.NavResultBlocked != 0 {
		return from, false
	}
	rest := path.Rest()
	restWp := caravanai.Waypoint{RegionID: rest.RegionID, X: float32(rest.X), Y: float32(rest.Y), Z: float32(rest.Z)}
	chordLen := caravanai.WaypointDistance(from, restWp)
	clipped := path.Result()&monster.NavResultClipped != 0
	if clipped && chordLen < 0.25 {
		return from, false
	}
	if game.roamClimbs(from, restWp) {
		return from, false
	}
	reachesEnd := subArrived && !clipped
	if float64(distance) >= chordLen || chordLen < 0.01 {
		return restWp, reachesEnd
	}
	return game.storeCaravanChord(name, to, path, distance, chordLen, reachesEnd), false
}

/*
================
roamClimbs

Whether a roam leg ending at end stands more than caravanRoamClimbMax
above the ground under the roamer. The terrain answers for both: the
path planner's end keeps the start's height, not the ground's. Port-only
like the roaming itself: such a leg is not walked, and the roamer waits
for its next slot. Road legs are untouched: a route climbs where the
road does.
================
*/
func (game *gameplayPlane) roamClimbs(from, end caravanai.Waypoint) bool {
	if game.water == nil {
		return false
	}
	start, startOK := game.water.WalkableSpawnHeightAt(from.RegionID, float64(from.X), float64(from.Y), float64(from.Z))
	stop, stopOK := game.water.WalkableSpawnHeightAt(end.RegionID, float64(end.X), float64(end.Y), float64(end.Z))
	return startOK && stopOK && stop > start+caravanRoamClimbMax
}

/*
================
planOpenRoadChord
================
*/
func (game *gameplayPlane) planOpenRoadChord(name string, from, to caravanai.Waypoint, distance float32) (caravanai.Waypoint, bool, bool) {
	rem := caravanai.WaypointDistance(from, to)
	lookahead := min(float32(caravanRoadChordMaxLen), float32(rem))
	if lookahead <= distance*2 {
		return caravanai.Waypoint{}, false, false
	}
	plane := movement.NewPlanes(game.movement, game.water).For(from.RegionID)
	fromPose := monster.Pose{RegionID: from.RegionID, X: float64(from.X), Y: float64(from.Y), Z: float64(from.Z)}
	subRegion, subX, subZ, subArrived := caravanai.StepWaypoint(from.RegionID, from.X, from.Z, to, lookahead)
	path := plane.PlanPath(fromPose, simulation.NavOwner{}, monster.Pose{RegionID: subRegion, X: float64(subX), Y: fromPose.Y, Z: float64(subZ)})
	if path == nil || path.Result()&(monster.NavResultBlocked|monster.NavResultClipped) != 0 {
		return caravanai.Waypoint{}, false, false
	}
	rest := path.Rest()
	restWp := caravanai.Waypoint{RegionID: rest.RegionID, X: float32(rest.X), Y: float32(rest.Y), Z: float32(rest.Z)}
	chordLen := caravanai.WaypointDistance(from, restWp)
	if float64(distance) >= chordLen || chordLen < 0.01 {
		return restWp, subArrived, true
	}
	return game.storeCaravanChord(name, to, path, distance, chordLen, subArrived), false, true
}
