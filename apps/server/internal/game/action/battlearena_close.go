/*
===========================================================================

battlearena_close.go - the Battle Arena's close: the end notice and the
end of decided matches

Port-only (#3910, SRO_BATTLE_ARENA). The end {5, mode} goes to the whole
server at a match's close and at every window's define end; a window's
close first ends the earlier window's decided matches. Each mode is
heard once, and the layers close on the tick after the end
(advanceBattleArenaMatches, battlearena_match.go).

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
battleArenaEndNotices

A mode's close: the end {5, mode} to the whole server, through the
registration notices' broadcast (battleArenaBroadcast). The reference
server's close is the shard manager's, for a mode at the define's end
(EvacuateAfterMs after the verdict): the game server relays the end to
every world it runs, with no recipient test, before it deletes the
instances, and not at the verdict, which sends only the results. The
mode's layers close only after the shard manager hears the close, so
the end reaches a fighter before the move home; the port closes the
layer one tick after the end (advanceBattleArenaMatches). The later
client's end drops its arena state, which every client built at the
arm, and prints UIIT_MGS_ARENA_END. The matches of one window close on
one tick and are heard once.
================
*/
func (rt *Runtime) battleArenaEndNotices(mode int) []simulation.DivisionFrames {
	return rt.battleArenaBroadcast(wire.EncodeBattleArenaEnd(uint8(mode)))
}

/*
================
battleArenaEndDecided

A window's close first ends every decided match still to close: each
sends its mode's end now (once per mode) and closes its layer on a
later tick, as its own close would (advanceBattleArenaMatches). Called
before the window's notices and its fielding.

The reference schedule runs each mode's match define for 900 s and
starts its game only once MORE than the define's 300 s start delay has
passed, so a window opening ten minutes after another starts its game
no earlier than the earlier define's end, whose close sends the end and
then deletes every arena match of every mode it holds: none of the
newer window's yet (inference: the end is handled first at the shared
instant). The newer window's matches therefore keep their rules, and
every client hears the old end before the new arm, which the later
client's end would otherwise undo. The port's close trails its verdict
tick by EvacuateAfterMs, so it can fall a tick after the newer window's
close; under the schedule's ten-minute rule a match decided when a
window closes is always one whose define ends at that instant, so it
ends here. A close with a longer gap finds none.
================
*/
func (rt *Runtime) battleArenaEndDecided(nowMs int64) []simulation.DivisionFrames {
	rt.battleArena.matches.mu.Lock()
	matches := append([]*battleArenaMatch(nil), rt.battleArena.matches.list...)
	rt.battleArena.matches.mu.Unlock()
	var out []simulation.DivisionFrames
	ended := map[int]bool{}
	for _, match := range matches {
		match.mu.Lock()
		due := match.closeMs != 0 && !match.endNoticed
		if due {
			match.closeMs = min(match.closeMs, nowMs)
			match.endNoticed = true
			match.endHeld = true
		}
		match.mu.Unlock()
		if due && !ended[match.plan.Mode] {
			ended[match.plan.Mode] = true
			out = append(out, rt.battleArenaEndNotices(match.plan.Mode)...)
		}
	}
	return out
}

/*
================
battleArenaArenaClose

A window's arena close, at its match define's end: the end {5, mode}
goes to the whole server whether or not the window fielded anyone, as
the reference schedule end runs the close for its mode every time. The
mode's decided matches close their layers on a later tick
(advanceBattleArenaMatches); one that already sent the end keeps it,
so the mode is heard once.
================
*/
func (rt *Runtime) battleArenaArenaClose(mode int, nowMs int64) []simulation.DivisionFrames {
	rt.battleArena.matches.mu.Lock()
	matches := append([]*battleArenaMatch(nil), rt.battleArena.matches.list...)
	rt.battleArena.matches.mu.Unlock()
	heard := false
	for _, match := range matches {
		if match.plan.Mode != mode {
			continue
		}
		match.mu.Lock()
		switch {
		case match.endNoticed:
			heard = true
		case match.closeMs != 0:
			match.closeMs = min(match.closeMs, nowMs)
			match.endNoticed = true
			match.endHeld = true
		}
		match.mu.Unlock()
	}
	if heard {
		return nil
	}
	return rt.battleArenaEndNotices(mode)
}
