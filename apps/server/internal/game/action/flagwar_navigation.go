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

// Validate each detour against the character's own mesh and gate rules.
// Never move the actor directly or cross a locked door.
func (rt *Runtime) flagWarDetour(m *flagWarMatch, c *enterworld.Character, to simulation.Spawn, attempt int, now int64) simulation.Spawn {
	from, owner := rt.liveNav(simulation.WorldKey(m.division, c.Name), c, now)
	clear := func(pt simulation.Spawn) bool {
		if pt.RegionID != from.RegionID || simulation.WorldDistance2D(from, pt) < 8 {
			return false
		}
		end, _, err := rt.constrainWalk(c.Name, from, owner, pt)
		return err == nil && simulation.WorldDistance2D(end, pt) < 3
	}
	if rt.PlanCompanionRoute != nil && attempt == 1 {
		for _, pt := range rt.PlanCompanionRoute(from, to) {
			if clear(pt) {
				return pt
			}
		}
	}
	// The cave planner can return no route from a clipped wall edge.
	// Step back onto the passage centreline, then retry the original goal.
	exit, door, inside := 1760., 1300., 1500.
	if from.X < 960 {
		exit, door, inside = 160, 620, 420
	}
	candidates := [...]simulation.Spawn{
		flagWarPoint(exit, 0), flagWarPoint(exit, 200), flagWarPoint(inside, 200),
		flagWarPoint(door, 200), flagWarPoint(door, 20), flagWarPoint(door, -340),
		flagWarPoint(from.X, 200), flagWarPoint(door, from.Z), flagWarPoint(from.X, -340),
	}
	best, cost := simulation.Spawn{}, math.MaxFloat64
	for _, pt := range candidates {
		d := simulation.WorldDistance2D(from, pt)
		if d > 360 || !clear(pt) {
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
	for i := 0; i < 8; i++ {
		angle := float64((attempt+i)%8) * math.Pi / 4
		pt := flagWarPoint(from.X+40*math.Cos(angle), from.Z+40*math.Sin(angle))
		if clear(pt) {
			return pt
		}
	}
	return best
}
