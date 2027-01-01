/*
===========================================================================

pvpduel_lobby.go - the division's queue at a glance

Port-only, custom (SRO_PVP_QUEUE, pvpduel.go; owner, 2026-12-12: "show
how many are in the queue on the icon of the two swords PVP icon ...
and when you click it, it shows in detail for both 1v1 and 2v2 how many
players are queuing"). The lobby counts the players queued per mode and
the matches running. A client asks for it with the status ask's lobby
flag (wire.PvpDuelStatusLobby): the answer carries it at once, and the
asker hears it again at the queue's upkeep (once a second) whenever it
changed since the last word, so a quiet queue costs nothing. An answer
that differs from the last word (the queue moved between two upkeeps)
unsettles the division: its next upkeep speaks to every listener even
when the lobby is back at the last word, or the asker would keep a count
nobody corrects. Only those
listeners hear it: a client older than the lobby never sets the flag,
and it refuses an event kind it does not know, which ends its session.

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
pvpDuelStatusAnswer

The status answer, and the lobby word for an asker that sets the flag,
who then hears every change.
================
*/
func (rt *Runtime) pvpDuelStatusAnswer(division string, characterID int64, payload []byte) OpResult {
	frames := []wire.Frame{rt.pvpDuelStatusFrame(division, characterID)}
	var flags uint8
	if len(payload) > pvpDuelStatusFlags {
		flags = payload[pvpDuelStatusFlags]
	}
	event := rt.pvpDuel
	event.mu.Lock()
	defer event.mu.Unlock()
	event.noteReadyAware(characterID, flags)
	if flags&wire.PvpDuelStatusLobby == 0 {
		return OpResult{Frames: frames}
	}
	event.forgetListener(characterID)
	if event.listeners[division] == nil {
		event.listeners[division] = map[int64]bool{}
	}
	event.listeners[division][characterID] = true
	lobby := event.lobbyLocked(division)
	if lobby != event.lobby[division] {
		event.unsettled[division] = true
	}
	return OpResult{Frames: append(frames, pvpDuelFrame(wire.EncodePvpDuelLobby(lobby)))}
}

/*
================
pvpDuelEvent::forgetListener

Drops a character from every division's listeners. The caller holds mu.
================
*/
func (event *pvpDuelEvent) forgetListener(characterID int64) {
	for _, listeners := range event.listeners {
		delete(listeners, characterID)
	}
}

/*
================
pvpDuelEvent::lobbyFramesLocked

One lobby word for each listener of the division, each its own payload
(the Pusher owns what it is handed). The caller holds mu.
================
*/
func (event *pvpDuelEvent) lobbyFramesLocked(division string, lobby wire.PvpDuelLobby) []simulation.DivisionFrames {
	var out []simulation.DivisionFrames
	for id := range event.listeners[division] {
		out = append(out, simulation.DivisionFrames{DivisionID: division, OnlyCharacterID: id,
			Frames: []simulation.Frame{{Opcode: wire.OpPvpDuelEvent, Payload: wire.EncodePvpDuelLobby(lobby)}}})
	}
	return out
}

/*
================
pvpDuelLobbyChanges

The lobby of every division whose lobby changed since its last word, or
that an answer unsettled, for each of its listeners; a division that
emptied says its zeros once.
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
		if lobby == event.lobby[division] && !event.unsettled[division] {
			continue
		}
		event.lobby[division] = lobby
		delete(event.unsettled, division)
		out = append(out, event.lobbyFramesLocked(division, lobby)...)
	}
	return out
}
