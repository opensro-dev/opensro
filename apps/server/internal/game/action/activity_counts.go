/*
===========================================================================

activity_counts.go - anonymous lobby counts for the event calendar

===========================================================================
*/
package action

import "sync"

// Each snapshot holds just one event lock. No store or session lookup.
func (rt *Runtime) ActivityCounts(division string) map[string]int {
	if rt == nil {
		return nil
	}
	counts := map[string]int{"capture-the-flag": waitingInDivision(&rt.flagWar.mu, &rt.flagWar.registrants, division, func(e FlagWarRegistrant) string { return e.Division })}
	if e := rt.styria; e != nil {
		counts["styria-clash"] = waitingInDivision(&e.mu, &e.registrants, division, func(r StyriaRegistrant) string { return r.Division })
	}
	if e := rt.battleArena; e != nil && e.book != nil {
		counts["battle-arena"] = e.book.Applicants(division)
	}
	if e := rt.pvpDuel; e != nil {
		e.mu.Lock()
		lobby := e.lobbyLocked(division)
		e.mu.Unlock()
		counts["1v1"], counts["2v2"] = int(lobby.Queued[0]), int(lobby.Queued[1])
	}
	return counts
}

func waitingInDivision[T any](mu *sync.Mutex, rows *map[string]T, division string, owner func(T) string) int {
	mu.Lock()
	defer mu.Unlock()
	n := 0
	for _, r := range *rows {
		if owner(r) == division {
			n++
		}
	}
	return n
}
