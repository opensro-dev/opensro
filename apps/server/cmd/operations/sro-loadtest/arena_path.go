/*
===========================================================================

arena_path.go - the arena bot's legs: waypoints over the built navmesh

Port-only test tooling (#3910). A native click-to-move is one clipped
segment, so a bot that clicks straight at a far target stops at the
first wall. The bot plans its way with the server's own planner - the
monster homing search over the built movement authority
(movement.NewAuthorityValidator, the GameWorld's own validator), which
walks the same geometry and surface owners every mover does - and then
clicks each waypoint in turn. Without the built data (or when the
search finds nothing) it falls back to straight steps of
straightStepUnits, which the server clips; that is the documented
fallback, never a guess about the terrain.

===========================================================================
*/

package main

import (
	"math"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
)

// straightStepUnits is one fallback click's length: short enough that
// a wall the server clips at loses one step, not the walk.
const straightStepUnits = 60.0

/*
================
pathPlanner

Waypoints from one place to another, ending at the goal.
================
*/
type pathPlanner interface {
	route(from, goal botPos) []botPos
}

/*
================
straightPlanner
================
*/
type straightPlanner struct{}

/*
================
straightPlanner.route

Straight steps on the shared outdoor grid; a step that crosses into
another region is re-expressed in that region's local frame, as a
click there would be.
================
*/
func (straightPlanner) route(from, goal botPos) []botPos {
	distance := from.distance(goal)
	if math.IsInf(distance, 0) || distance <= straightStepUnits {
		return []botPos{goal}
	}
	fx, fz := from.worldXZ()
	gx, gz := goal.worldXZ()
	steps := int(math.Ceil(distance / straightStepUnits))
	out := make([]botPos, 0, steps)
	for step := 1; step < steps; step++ {
		t := float64(step) / float64(steps)
		out = append(out, fromWorldXZ(fx+(gx-fx)*t, from.Y+(goal.Y-from.Y)*t, fz+(gz-fz)*t))
	}
	return append(out, goal)
}

/*
================
fromWorldXZ

A point on the outdoor grid back in its region's local frame.
================
*/
func fromWorldXZ(x, y, z float64) botPos {
	rx, rz := math.Floor(x/regionSpan), math.Floor(z/regionSpan)
	return botPos{Region: uint16(rz)<<8 | uint16(rx), X: x - rx*regionSpan, Y: y, Z: z - rz*regionSpan}
}

/*
================
navPlanner

The server's homing route search over the built movement authority.
================
*/
type navPlanner struct {
	validator *movement.WaterValidator
	fallback  straightPlanner
}

/*
================
newNavPlanner

The planner over a world authority directory (gamedata.Paths'
WorldAuthorityDir); an empty directory gives the straight planner.
================
*/
func newNavPlanner(worldAuthorityDir string) pathPlanner {
	if worldAuthorityDir == "" {
		return straightPlanner{}
	}
	return navPlanner{validator: movement.NewAuthorityValidator(worldAuthorityDir)}
}

/*
================
navPlanner.route
================
*/
func (p navPlanner) route(from, goal botPos) []botPos {
	planned := p.validator.SettleMonsterGlobalRoute(toPose(from), toPose(goal))
	if planned == nil || planned.Status() != monster.NavigationRouteReady || planned.Len() == 0 {
		return p.fallback.route(from, goal)
	}
	out := make([]botPos, 0, planned.Len()+1)
	for index := range planned.Len() {
		point := planned.Point(index)
		out = append(out, botPos{Region: point.RegionID, X: point.X, Y: point.Y, Z: point.Z})
	}
	if last := out[len(out)-1]; last.distance(goal) > 1 {
		out = append(out, goal)
	}
	return out
}

/*
================
toPose
================
*/
func toPose(p botPos) monster.Pose {
	return monster.Pose{RegionID: p.Region, X: p.X, Y: p.Y, Z: p.Z}
}
