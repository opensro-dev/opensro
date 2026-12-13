/*
===========================================================================

pvpduel_observer.go - a contested ranked match, seen at its verdict

Port-only, custom (SRO_SERVER_MISSIONS with SRO_PVP_QUEUE). The Server
Mission Engine's pvp-match-completed kind (servermission/pvpchampionship)
counts each ranked match that ends with a real verdict between two sides
that both fought: the duel's own participation rule (duelBonuses), the
one Activity Honor pays on. Forfeits (leash, logout), void draws, the
stop's void and matches one side did not really fight never reach the
observer; rounds never do, only the verdict.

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

PvpMatchCompleted gets a contested match's division, its key (unique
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

/*
================
Runtime.duelEffortTracked

Whether a fighter's effort is worth counting: someone reads it (the
honor payout or the Server Mission observer). Neither installed keeps
the duel's native cost.
================
*/
func (rt *Runtime) duelEffortTracked() bool {
	return rt.HonorAwards != nil || rt.PvpMatchObserver != nil
}
