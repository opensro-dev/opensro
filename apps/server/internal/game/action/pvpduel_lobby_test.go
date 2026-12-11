/*
===========================================================================

pvpduel_lobby_test.go - the division's queue at a glance

The lobby is heard once per change at the upkeep, zeros included, by
the characters that asked for it with the status ask's lobby flag; a
flagless ask (a client older than the lobby) never hears it
(pvpduel_lobby.go).

===========================================================================
*/

package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/pvprating"
)

// statusAnswerFrames is a flagged status answer's frame count: the
// status and the lobby.
const statusAnswerFrames = 2

/*
================
lobbyWords

The lobby payloads a tick step sent to one character of the test
division.
================
*/
func lobbyWords(sent []simulation.DivisionFrames, characterID int64) [][]byte {
	var out [][]byte
	for _, d := range sent {
		if d.DivisionID != testDivision || d.OnlyCharacterID != characterID {
			continue
		}
		for _, f := range d.Frames {
			if f.Opcode == wire.OpPvpDuelEvent && f.Payload[0] == wire.PvpDuelEventLobby {
				out = append(out, f.Payload)
			}
		}
	}
	return out
}

/*
================
TestPvpDuelLobbyIsHeardOncePerChange
================
*/
func TestPvpDuelLobbyIsHeardOncePerChange(t *testing.T) {
	r := newDuelRig(t)
	upkeep := func() []simulation.DivisionFrames {
		r.clock.Advance(pvpDuelUpkeepMs * time.Millisecond)
		return r.rt.advancePvpDuel(r.clock.NowMs())
	}
	listener := r.chars[1].ID
	zero := wire.EncodePvpDuelLobby(wire.PvpDuelLobby{})
	status := r.request(r.chars[1], wire.PvpDuelStatus, wire.PvpDuelStatusLobby)
	if len(status.Frames) != statusAnswerFrames || !bytes.Equal(status.Frames[1].Payload, zero) {
		t.Fatalf("the flagged status answer carried %+v, want the lobby second", status.Frames)
	}
	r.request(r.chars[0], wire.PvpDuelJoin, pvprating.Mode1v1)
	one := wire.EncodePvpDuelLobby(wire.PvpDuelLobby{Queued: [2]uint16{1, 0}})
	sent := upkeep()
	if words := lobbyWords(sent, listener); len(words) != 1 || !bytes.Equal(words[0], one) {
		t.Fatalf("after a join the listener heard %v, want one player queued", words)
	}
	if words := lobbyWords(sent, r.chars[0].ID); len(words) != 0 {
		t.Fatalf("a character that never asked heard %v", words)
	}
	if words := lobbyWords(upkeep(), listener); len(words) != 0 {
		t.Fatalf("a quiet queue spoke again: %v", words)
	}
	r.clock.Advance(pvpDuelAskGapMs * time.Millisecond)
	r.request(r.chars[0], wire.PvpDuelLeave)
	if words := lobbyWords(upkeep(), listener); len(words) != 1 || !bytes.Equal(words[0], zero) {
		t.Fatalf("after the leave the listener heard %v, want the zeros", words)
	}
	if words := lobbyWords(upkeep(), listener); len(words) != 0 {
		t.Fatalf("an empty queue spoke again: %v", words)
	}
}

/*
================
TestPvpDuelFlaglessStatusNeverHearsTheLobby

A client older than the lobby refuses event 7 and loses its session:
its one-byte status ask gets the status alone, and no change after it
reaches that client.
================
*/
func TestPvpDuelFlaglessStatusNeverHearsTheLobby(t *testing.T) {
	r := newDuelRig(t)
	status := r.request(r.chars[1], wire.PvpDuelStatus)
	if len(status.Frames) != 1 || status.Frames[0].Payload[0] != wire.PvpDuelEventStatus {
		t.Fatalf("a flagless status answer carried %+v, want the status alone", status.Frames)
	}
	r.request(r.chars[0], wire.PvpDuelJoin, pvprating.Mode1v1)
	r.clock.Advance(pvpDuelUpkeepMs * time.Millisecond)
	for _, d := range r.rt.advancePvpDuel(r.clock.NowMs()) {
		for _, f := range d.Frames {
			if f.Opcode == wire.OpPvpDuelEvent && f.Payload[0] == wire.PvpDuelEventLobby {
				t.Fatalf("a lobby word went out with no listener: %+v", d)
			}
		}
	}
}

/*
================
TestPvpDuelLobbyCorrectsAnAnswerBetweenUpkeeps

The review of #6253: a listener asked while one player was queued (the
answer said one), the player left before the next upkeep, and the upkeep
saw zero, the same as its last word, so it said nothing and the icon
kept one forever. The answer unsettles the division; the next upkeep
speaks its zeros.
================
*/
func TestPvpDuelLobbyCorrectsAnAnswerBetweenUpkeeps(t *testing.T) {
	r := newDuelRig(t)
	upkeep := func() [][]byte {
		r.clock.Advance(pvpDuelUpkeepMs * time.Millisecond)
		return lobbyWords(r.rt.advancePvpDuel(r.clock.NowMs()), r.chars[1].ID)
	}
	upkeep()
	r.request(r.chars[0], wire.PvpDuelJoin, pvprating.Mode1v1)
	answer := r.request(r.chars[1], wire.PvpDuelStatus, wire.PvpDuelStatusLobby).Frames[1].Payload
	if answer[1] != 1 {
		t.Fatalf("the answer = %v, want one queued", answer)
	}
	r.request(r.chars[0], wire.PvpDuelLeave)
	words := upkeep()
	if len(words) != 1 || words[0][1] != 0 {
		t.Fatalf("after the queue drained the listener heard %v, want one word of zeros", words)
	}
	if words = upkeep(); len(words) != 0 {
		t.Fatalf("a settled division spoke again: %v", words)
	}
}
