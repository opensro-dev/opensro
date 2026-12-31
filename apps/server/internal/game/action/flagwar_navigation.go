/*
===========================================================================
flagwar_navigation.go - Stalled walk recovery on the arena mesh
===========================================================================
*/
package action

import (
	"math"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

// A movement acknowledgement can end at a wall. Measure progress from
// reconciled positions, independently of requests and their clipped goals.
type flagWarProgress struct {
	anchor   simulation.Spawn
	since    int64
	via      simulation.Spawn
	attempts int
}

/*
================
check
================
*/
func (s *flagWarProgress) check(at simulation.Spawn, goal flagWarGoal, now int64) (flagWarGoal, bool) {
	if goal.at.RegionID == 0 || simulation.WorldDistance2D(at, goal.at) < 6 {
		*s = flagWarProgress{}
		return goal, false
	}
	if s.via.RegionID != 0 && simulation.WorldDistance2D(at, s.via) < 6 {
		s.via = simulation.Spawn{}
		s.anchor, s.since = at, now
	}
	if s.anchor.RegionID == 0 || simulation.WorldDistance2D(at, s.anchor) >= 12 {
		s.anchor, s.since = at, now
		if s.via.RegionID == 0 {
			s.attempts = 0
		}
	}
	if now-s.since >= 2400 {
		s.since = now
		s.via = simulation.Spawn{}
		s.attempts++
		return goal, true
	}
	if s.via.RegionID != 0 {
		return flagWarGoal{at: s.via}, false
	}
	return goal, false
}

/*
================
flagWarDetour

Validate each detour against the character's own mesh and gate rules.
Never move the actor directly or cross a locked door.
================
*/
func (rt *Runtime) flagWarDetour(m *flagWarMatch, c *enterworld.Character, to simulation.Spawn, attempt int, now int64) simulation.Spawn {
	const (
		minStep          = 8
		arrivalTolerance = 3
		maxLeg           = 360
		sidestep         = 40
	)
	from, owner := rt.liveNav(simulation.WorldKey(m.division, c.Name), c, now)
	clear := func(pt simulation.Spawn) bool {
		if pt.RegionID != from.RegionID || simulation.WorldDistance2D(from, pt) < minStep {
			return false
		}
		end, _, err := rt.constrainWalk(c.Name, from, owner, pt)
		return err == nil && simulation.WorldDistance2D(end, pt) < arrivalTolerance
	}
	var route []simulation.Spawn
	if rt.PlanCompanionRoute != nil && attempt == 1 {
		route = rt.PlanCompanionRoute(from, to)
	}
	for _, pt := range route {
		if clear(pt) {
			return pt
		}
	}
	// The cave planner can return no route from a clipped wall edge.
	// Step back onto the passage centreline, then retry the original goal.
	side := 0
	if from.X < flagWarMidX {
		side = 1
	}
	exit, door, inside := flagWarSideX(side, flagWarExitX), flagWarSideX(side, flagWarDoorX), flagWarSideX(side, flagWarInsideX)
	candidates := [...]simulation.Spawn{
		flagWarPoint(exit, 0), flagWarPoint(exit, flagWarRoomZ), flagWarPoint(inside, flagWarRoomZ),
		flagWarPoint(door, flagWarRoomZ), flagWarPoint(door, flagWarDoorZ), flagWarPoint(door, flagWarPassageZ),
		flagWarPoint(from.X, flagWarRoomZ), flagWarPoint(door, from.Z), flagWarPoint(from.X, flagWarPassageZ),
	}
	best, cost := simulation.Spawn{}, math.MaxFloat64
	for _, pt := range candidates {
		d := simulation.WorldDistance2D(from, pt)
		if d > maxLeg || !clear(pt) {
			continue
		}
		score := d + simulation.WorldDistance2D(pt, to)
		if score < cost {
			best, cost = pt, score
		}
	}
	if best.RegionID != 0 && attempt == 1 {
		return best
	}
	// Alternate the side on consecutive failures rather than replaying
	// the same blocked leg indefinitely.
	for i := 0; i < flagWarDirections; i++ {
		angle := float64((attempt+i)%flagWarDirections) * 2 * math.Pi / flagWarDirections
		pt := flagWarPoint(from.X+sidestep*math.Cos(angle), from.Z+sidestep*math.Sin(angle))
		if clear(pt) {
			return pt
		}
	}
	return best
}
