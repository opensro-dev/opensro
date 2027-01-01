/*
===========================================================================

pvpduel_surrender.go - a ranked duel given up by choice

Port-only, custom (SRO_PVP_QUEUE, pvpduel.go). A fighter may give the
match up at any time after the first fight began, standing or fallen. It
is a forfeit, as a logout is: the other side wins the Elo, and no honor,
mission or daily quest counts the match. In 2v2 one fighter's surrender
ends it for both. Before the first fight there is nothing to give up, so
the button cannot be used to choose one's opponents.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// pvpDuelSurrendered is the early stop's reason for a surrender.
const pvpDuelSurrendered = "surrender"

/*
================
pvpDuelMatch::beforeFirstFight
================
*/
func (match *pvpDuelMatch) beforeFirstFight() bool {
	return match.round == 1 && match.phase == wire.PvpDuelPhaseCountdown
}

/*
================
pvpDuelSurrender

The surrender request. The caller holds the division lock.
================
*/
func (rt *Runtime) pvpDuelSurrender(c *enterworld.Character) OpResult {
	event := rt.pvpDuel
	event.mu.Lock()
	match, f := event.matchOf(c)
	event.mu.Unlock()
	if f == nil || match.phase == wire.PvpDuelPhaseOver || match.beforeFirstFight() {
		return OpResult{DiagnosticRefusal: "pvp-duel-surrender"}
	}
	rt.pvpDuelStopEarly(match, 1-f.side, pvpDuelSurrendered, rt.Now().UnixMilli())
	return OpResult{}
}
