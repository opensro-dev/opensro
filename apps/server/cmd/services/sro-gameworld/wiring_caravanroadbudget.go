/*
===========================================================================

wiring_caravanroadbudget.go - the AI caravans' shared road search budget

A blocked caravan finds its way round with an incremental road search
(movement.RoadSearch) that resumes every agent tick. All the searches of
one tick share caravanRoadTickBudget nodes. The agents run in stable
roster order, so draining the budget first come first served starved the
caravans later in the roster for as long as earlier ones kept searching.
Each pending search is granted an even share instead, and a search the
budget refused has a node set aside for it on the next tick, so every
search advances within a tick or two whatever its place in the roster.
The roster order itself, which party lead and combat also read, is
untouched.

===========================================================================
*/
package main

// caravanRoadTickBudget is the road search nodes every caravan together
// may probe in one agent tick. Each node is a ground clip (about 100 us);
// the live shard spent the whole 64 every tick, 6.6 ms of a 100 ms tick
// (2026-12-12 capture), so the budget is halved and shared evenly
// (grantCaravanRoadNodes).
const caravanRoadTickBudget = 32

/*
================
planCaravanRoadTick

Opens one agent tick's road budget: every search still pending (no route
yet) gets an even share, at least one node and at most one agent's tick
allowance, and the searches the last tick refused get one node each held
back for them.
================
*/
func (game *gameplayPlane) planCaravanRoadTick() {
	pending, refused := 0, 0
	for _, road := range game.caravanRoads {
		if road.route != nil {
			continue
		}
		pending++
		if road.refused {
			refused++
		}
	}
	game.caravanRoadBudget = caravanRoadTickBudget
	game.caravanRoadShare = caravanRoadAgentTickNodes
	if pending > 0 {
		game.caravanRoadShare = max(1, min(caravanRoadAgentTickNodes, caravanRoadTickBudget/pending))
	}
	game.caravanRoadReserve = min(refused, caravanRoadTickBudget)
}

/*
================
grantCaravanRoadNodes

The nodes one search may expand this tick; zero refuses it and marks it
for a held-back node next tick. A search that is not owed a node never
spends the nodes held back for those that are, so the budget left always
covers the reserve.
================
*/
func (game *gameplayPlane) grantCaravanRoadNodes(road *caravanRoad) int {
	if road.refused && game.caravanRoadReserve > 0 {
		game.caravanRoadReserve--
	}
	nodes := min(game.caravanRoadShare, game.caravanRoadBudget-game.caravanRoadReserve)
	if nodes <= 0 {
		road.refused = true
		return 0
	}
	road.refused = false
	game.caravanRoadBudget -= nodes
	return nodes
}
