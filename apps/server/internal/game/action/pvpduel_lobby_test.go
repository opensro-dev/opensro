/*
===========================================================================

pvpduel_lobby_test.go - the division's queue at a glance

The lobby is heard once per change at the upkeep, zeros included, and
rides every status answer (pvpduel_lobby.go).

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

// statusAnswerFrames is a status answer's frame count: the status and
// the lobby.
const statusAnswerFrames = 2

/*
================
lobbyWords

The lobby payloads a tick step sent to the test division.
================
*/
func lobbyWords(sent []simulation.DivisionFrames) [][]byte {
	var out [][]byte
	for _, d := range sent {
		for _, f := range d.Frames {
			if d.DivisionID == testDivision && f.Opcode == wire.OpPvpDuelEvent && f.Payload[0] == wire.PvpDuelEventLobby {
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
	r.request(r.chars[0], wire.PvpDuelJoin, pvprating.Mode1v1)
	one := wire.EncodePvpDuelLobby(wire.PvpDuelLobby{Queued: [2]uint16{1, 0}})
	if words := lobbyWords(upkeep()); len(words) != 1 || !bytes.Equal(words[0], one) {
		t.Fatalf("after a join the division heard %v, want one player queued", words)
	}
	if words := lobbyWords(upkeep()); len(words) != 0 {
		t.Fatalf("a quiet queue spoke again: %v", words)
	}
	status := r.request(r.chars[1], wire.PvpDuelStatus)
	if len(status.Frames) != statusAnswerFrames || !bytes.Equal(status.Frames[1].Payload, one) {
		t.Fatalf("the status answer carried %+v, want the lobby second", status.Frames)
	}
	r.clock.Advance(pvpDuelAskGapMs * time.Millisecond)
	r.request(r.chars[0], wire.PvpDuelLeave)
	zero := wire.EncodePvpDuelLobby(wire.PvpDuelLobby{})
	if words := lobbyWords(upkeep()); len(words) != 1 || !bytes.Equal(words[0], zero) {
		t.Fatalf("after the leave the division heard %v, want the zeros", words)
	}
	if words := lobbyWords(upkeep()); len(words) != 0 {
		t.Fatalf("an empty queue spoke again: %v", words)
	}
}
