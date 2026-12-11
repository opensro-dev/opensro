/*
===========================================================================

pvpduel_lobby.go - the division's queue at a glance

Port-only, custom (SRO_PVP_QUEUE, pvpduel.go; owner, 2026-12-12: "show
how many are in the queue on the icon of the two swords PVP icon ...
and when you click it, it shows in detail for both 1v1 and 2v2 how many
players are queuing"). The lobby counts the players queued per mode and
the matches running. Every session of the division hears it at the
queue's upkeep (once a second) when it changed since the last word,
so a quiet queue costs nothing; the status answer carries it too, so a
player who just entered the world reads it at once.

===========================================================================
*/

package action

import (
	"math"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/pvprating"
)

/*
================
pvpDuelEvent::lobbyLocked

The division's lobby: a 2v2 entry is a party of two players. Reads the
book without making one. The caller holds mu.
================
*/
func (event *pvpDuelEvent) lobbyLocked(division string) wire.PvpDuelLobby {
	var lobby wire.PvpDuelLobby
	if book := event.books[division]; book != nil {
		lobby.Queued[0] = uint16(min(book.Len(pvprating.Mode1v1), math.MaxUint16))
		lobby.Queued[1] = uint16(min(book.Len(pvprating.Mode2v2)*pvpDuelPartySize, math.MaxUint16))
	}
	for _, m := range event.matches {
		if m.division == division && m.phase != wire.PvpDuelPhaseOver && lobby.Matches < math.MaxUint16 {
			lobby.Matches++
		}
	}
	return lobby
}

/*
================
pvpDuelLobbyFrame

The division's lobby now, for the status answer.
================
*/
func (rt *Runtime) pvpDuelLobbyFrame(division string) wire.Frame {
	event := rt.pvpDuel
	event.mu.Lock()
	defer event.mu.Unlock()
	return pvpDuelFrame(wire.EncodePvpDuelLobby(event.lobbyLocked(division)))
}

/*
================
pvpDuelLobbyChanges

The lobby of every division whose lobby changed since its last word,
for every session there; a division that emptied hears its zeros once.
================
*/
func (rt *Runtime) pvpDuelLobbyChanges() []simulation.DivisionFrames {
	event := rt.pvpDuel
	event.mu.Lock()
	defer event.mu.Unlock()
	divisions := map[string]bool{}
	for division := range event.books {
		divisions[division] = true
	}
	for division := range event.lobby {
		divisions[division] = true
	}
	var out []simulation.DivisionFrames
	for division := range divisions {
		lobby := event.lobbyLocked(division)
		if lobby == event.lobby[division] {
			continue
		}
		event.lobby[division] = lobby
		frame := pvpDuelFrame(wire.EncodePvpDuelLobby(lobby))
		out = append(out, simulation.DivisionFrames{DivisionID: division,
			Frames: []simulation.Frame{{Opcode: frame.Opcode, Payload: frame.Payload}}})
	}
	return out
}
