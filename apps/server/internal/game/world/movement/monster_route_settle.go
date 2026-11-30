/*
===========================================================================

monster_route_settle.go - the homing search run to its end, for callers
outside the tick

The homing search answers NavigationSearchPending until its slices
settle (monster_route_homing.go): a live mover retries on its next tick.
A caller that plans offline - a test, the load tool's arena bots - has
no tick to wait for, so it calls again until the search settles.

===========================================================================
*/
package movement

import "opensro.online/server/internal/game/world/monster"

// maxSettleCalls bounds the retries: an exhausted search settles after
// budget/slice calls, plus the opening call and one call to spare.
const maxSettleCalls = monsterGlobalRouteProbeBudget/monsterGlobalRouteSliceProbes + 2

/*
================
SettleMonsterGlobalRoute

PlanMonsterGlobalRoute called until the search settles: the same route
the one-shot search returns. Only for callers outside the world tick;
a mover keeps retrying once per tick instead.
================
*/
func (v *WaterValidator) SettleMonsterGlobalRoute(from, goal monster.Pose) *monster.NavigationRoute {
	route := v.PlanMonsterGlobalRoute(from, goal)
	for calls := 1; calls < maxSettleCalls && route != nil && route.Status() == monster.NavigationSearchPending; calls++ {
		route = v.PlanMonsterGlobalRoute(from, goal)
	}
	return route
}
