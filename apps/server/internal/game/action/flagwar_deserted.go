/*
===========================================================================

flagwar_deserted.go - ends a match that only AI players are left in

Port-only, custom (SRO_FLAGWAR_AI). One player can start a match, so one
player leaving can empty it, and fifteen AI players would fight on for the
rest of the twenty minutes with nobody there. Such a match ends after a
grace, long enough to come back from a lost connection. It has no winner:
taking the flag and logging off is not a way to win. Neither is logging off
right before the end: with nobody there at the last second there is no winner,
grace or not.

A match without AI players keeps the native clock.

===========================================================================
*/
package action

// flagWarDesertedGraceMs is how long an AI match waits for a player to return.
const flagWarDesertedGraceMs int64 = 3 * 60 * 1000

/*
================
flagWarDesertedLocked

Whether no player is in the match and either the grace or the match ran out.
The caller holds the match's mu.
================
*/
func (rt *Runtime) flagWarDesertedLocked(match *flagWarMatch, nowMs int64) bool {
	if len(match.bots) == 0 || rt.flagWarPlayedLocked(match) {
		match.emptySinceMs = 0
		return false
	}
	if match.emptySinceMs == 0 {
		match.emptySinceMs = nowMs
	}
	return nowMs >= match.endsMs || nowMs-match.emptySinceMs >= flagWarDesertedGraceMs
}

/*
================
flagWarPlayedLocked

Whether any player is in the match and online. A disconnected player keeps
the seat, so the seat alone does not say so.
================
*/
func (rt *Runtime) flagWarPlayedLocked(match *flagWarMatch) bool {
	for _, id := range match.order {
		p := match.participants[id]
		if p != nil && p.bot == nil && p.entered && rt.battleArenaPresent(match.division, p.registrant.Name) {
			return true
		}
	}
	return false
}
