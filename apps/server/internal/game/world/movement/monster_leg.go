/*
===========================================================================

monster_leg.go - whether the monster planner walks one scripted leg

Port-only, not native (SRO_JOB_WAR's routes). The jobwar-route tool lays
a route with these checks and the server refuses, at load, a route file
one of whose legs fails them: both read the same planner the walking
Behemoth uses (PlanMonsterPath's clipped chord, PlanMonsterRoute's
bounded local detour).

===========================================================================
*/
package movement

import (
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// monsterChordArrivedUnits is how close a chord's rest must come to its
// goal to count as clear.
const monsterChordArrivedUnits = 1.0

/*
================
MonsterChordClear

True when the monster planner walks the straight chord from a to b to
its end.
================
*/
func (v *WaterValidator) MonsterChordClear(a, b monster.Pose) bool {
	path := v.PlanMonsterPath(a, b)
	if path == nil {
		return false
	}
	rest := path.Rest()
	return simulation.WorldDistance2D(simulation.Spawn{RegionID: rest.RegionID, X: rest.X, Z: rest.Z},
		simulation.Spawn{RegionID: b.RegionID, X: b.X, Z: b.Z}) < monsterChordArrivedUnits
}

/*
================
MonsterLegWalkable

True when the leg from a to b walks: its chord is clear, or the bounded
local detour reaches b (the route tool keeps exactly those legs; any
other it reports BLOCKED).
================
*/
func (v *WaterValidator) MonsterLegWalkable(a, b monster.Pose) bool {
	if v.MonsterChordClear(a, b) {
		return true
	}
	detour := v.PlanMonsterRoute(a, b)
	return detour != nil && detour.Status() == monster.NavigationRouteReady
}
