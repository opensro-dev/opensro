/*
===========================================================================

hired_lead.go - the leading hired Trader drives its hirer's run

Split from hiring.go (which keeps the hire itself, the lead choice and how
a hire ends): the lead's step, the road it picks from where it stands, and
the road geometry that choice needs.

===========================================================================
*/
package caravanai

import "math"

const (
	// HiredLeadStopDistance: the leading hired Trader holds its run while
	// its hirer or another hired Trader of the hire is farther than this,
	// and sets off again once all are within it.
	HiredLeadStopDistance float64 = 80 * UnitsPerMeter
	// HiredLeadRejoinDistance: a lead that went to fetch its hirer walks
	// until the hirer is this near, so it does not turn on the 80m line.
	HiredLeadRejoinDistance float64 = 20 * UnitsPerMeter
	// HiredJoinReach is how near a road's last point a Trader must stand to
	// join the road there (anything farther is no road left to follow).
	HiredJoinReach float64 = 30 * UnitsPerMeter
)

/*
================
stepHiredLeadLocked

The leading hired Trader drives the run. It stands still while another
hired Trader is out of range (HiredLeadStopDistance): they follow it and
come. A hirer out of range does not come by itself, so the lead goes to
fetch it (#6114: the hirer waited outside Hotan's west gate while the
Trader stood at the shop, each waiting for the other).
================
*/
func (r *Runtime) stepHiredLeadLocked(unit *AgentUnit, nowMs int64) {
	if r.hooks.Player == nil {
		return
	}
	p, ok := r.hooks.Player(unit.Division, unit.HiredBy)
	if !ok || r.hiredTraderBehindLocked(unit) {
		unit.lastMoveAtMs, unit.progressAtMs = nowMs, 0
		return
	}
	if r.fetchHirerLocked(unit, p.At, nowMs) {
		return
	}
	if len(unit.Route) == 0 {
		r.planHiredRunLocked(unit, nowMs)
	}
	r.advanceAlongRouteLocked(unit, nowMs)
}

/*
================
fetchHirerLocked

A hirer out of range (HiredLeadStopDistance): the lead walks over until
it is within HiredLeadRejoinDistance (catchingUp holds that walk), then
plans its run afresh from there, since the route it had started from
where it stood. Reports true while it walks.
================
*/
func (r *Runtime) fetchHirerLocked(unit *AgentUnit, hirer Waypoint, nowMs int64) bool {
	gap := WaypointDistance(position(unit), hirer)
	if gap > HiredLeadStopDistance {
		unit.catchingUp = true
	}
	if !unit.catchingUp {
		return false
	}
	if gap <= HiredLeadRejoinDistance {
		unit.catchingUp, unit.Route, unit.WaypointIndex = false, nil, 0
		return false
	}
	r.moveLocked(unit, hirer, stepDistanceFor(unit))
	unit.noteProgress(nowMs)
	return true
}

/*
================
hiredTraderBehindLocked

Another living hired Trader of the lead's hire is out of range.
================
*/
func (r *Runtime) hiredTraderBehindLocked(lead *AgentUnit) bool {
	for _, u := range r.hiresOfLocked(lead.Division, lead.HiredBy) {
		if u == lead || u.Role != RoleTrader || u.HP <= 0 || u.DeadUntilMs > 0 || u.RespawnPending {
			continue
		}
		if WaypointDistance(position(u), position(lead)) > HiredLeadStopDistance {
			return true
		}
	}
	return false
}

/*
================
planHiredRunLocked

A hired Trader that takes the lead heads for the nearest town it may sell
in, from where it stands. In a town it leaves by that town's own roads,
from their start, and the shortest wins. Out on the road it joins the
road that brings it soonest to a town, the walk to the road weighing four
times the road itself (off-road ground is slow and may not be passable),
and never at a road's last point from afar (that would be a straight line
across the map). The town it was hired in counts only after
HireRunMinOutMs out; until then it is never the goal.
================
*/
func (r *Runtime) planHiredRunLocked(unit *AgentUnit, nowMs int64) {
	at := position(unit)
	homeAllowed := unit.hireLeftTown && nowMs-unit.leftTownAtMs >= HireRunMinOutMs
	town, inTown := r.placeAtLocked(at)
	inTown = inTown && town != TownThiefDen
	type plan struct {
		origin, dest TownID
		points       []Waypoint
		index        int
		cost         float64
	}
	var best *plan
	consider := func(key [2]TownID, points []Waypoint) {
		if len(points) < 2 || key[1] == TownThiefDen || key[1] == key[0] || (key[1] == unit.HireTown && !homeAllowed) {
			return
		}
		if inTown && key[0] != town {
			return
		}
		points = append([]Waypoint(nil), points...)
		for i, point := range points {
			if terminal, ok := r.cfg.Terminals[point.Town]; ok {
				points[i] = terminal
			}
		}
		index, cost := 0, roadLength(points, 0)
		if !inTown {
			var offRoad float64
			index, offRoad = routeJoin(at, points)
			if index == len(points)-1 && offRoad > HiredJoinReach {
				return
			}
			cost = 4*offRoad + roadLength(points, index)
		}
		if best == nil || cost < best.cost {
			best = &plan{origin: key[0], dest: key[1], points: points, index: index, cost: cost}
		}
	}
	for key, points := range r.cfg.Highway {
		consider(key, points)
	}
	for key, points := range r.cfg.Detours {
		consider(key, points)
	}
	for key, variants := range r.cfg.Routes {
		for _, points := range variants {
			consider(key, points)
		}
	}
	if best == nil {
		unit.Route, unit.WaypointIndex = r.route(unit), 0
		return
	}
	unit.OriginTown, unit.DestTown = best.origin, best.dest
	unit.Route, unit.WaypointIndex = best.points, best.index
}

/*
================
routeJoin / roadLength

Where a traveller at `at` joins a road and how far off the road it is:
the road segment nearest to it (by the distance to the segment, not to
its ends), joined at the segment's far end. roadLength is the road from
a waypoint to its end.
================
*/
func routeJoin(at Waypoint, points []Waypoint) (int, float64) {
	join, off := 0, WaypointDistance(at, points[0])
	for i := 0; i+1 < len(points); i++ {
		if d := segmentDistance(at, points[i], points[i+1]); d < off {
			join, off = i+1, d
		}
	}
	return join, off
}

// segmentDistance is how far p is from the segment a-b, from the three
// distances alone (they may cross regions).
func segmentDistance(p, a, b Waypoint) float64 {
	pa, pb, ab := WaypointDistance(p, a), WaypointDistance(p, b), WaypointDistance(a, b)
	switch {
	case ab < 1e-6 || pa*pa >= pb*pb+ab*ab:
		return pb
	case pb*pb >= pa*pa+ab*ab:
		return pa
	}
	along := (pa*pa - pb*pb + ab*ab) / (2 * ab)
	return math.Sqrt(max(pa*pa-along*along, 0))
}

func roadLength(points []Waypoint, from int) float64 {
	length := 0.0
	for i := from; i+1 < len(points); i++ {
		length += WaypointDistance(points[i], points[i+1])
	}
	return length
}
