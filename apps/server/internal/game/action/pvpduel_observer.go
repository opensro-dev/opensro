/*
===========================================================================

pvpduel_observer.go - a completed ranked match, seen at its verdict

Port-only, custom (SRO_SERVER_MISSIONS with SRO_PVP_QUEUE). The Server
Mission Engine's pvp-match-completed kind (servermission/pvpchampionship)
counts each ranked match the duel completes (match.completed: first to
three round wins, or the round cap), whatever its verdict: a win or a
void draw alike. The PvP Queue alone decides what a valid match is
(owner, 2026-12-13): the mission adds no check of its own. Forfeits
(leash, logout) and the stop's void never complete a match, so they
never reach the observer; rounds never do, only the verdict.

The observer is told once per match (pvpDuelFinish keeps the first
verdict), whether or not the Elo settled and whatever Activity Honor
does. The key names the match across restarts: the in-memory match id
starts again at 1 on every boot, so the verdict's instant goes with it.
With the switch off PvpMatchObserver is nil and nothing here runs.

===========================================================================
*/
package action

import "fmt"

/*
================
PvpMatchObserver

PvpMatchCompleted gets a completed match's division, its key (unique
across restarts) and the verdict's instant. It runs on the duel's tick,
outside the duel's lock.
================
*/
type PvpMatchObserver interface {
	PvpMatchCompleted(division, key string, atMs int64)
}

/*
================
pvpDuelMatchKey

The verdict's instant (ns) and the boot's match id: an id reused after a
restart comes with another instant.
================
*/
func pvpDuelMatchKey(match *pvpDuelMatch, atNs int64) string {
	return fmt.Sprintf("%d/%d", atNs, match.id)
}
