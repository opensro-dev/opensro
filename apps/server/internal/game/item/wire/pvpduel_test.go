/*
===========================================================================

pvpduel_test.go - the ranked duel's frames, byte for byte

The client decodes these layouts (pvpduel.go's header); a change here
is a protocol change on both sides.

===========================================================================
*/
package wire

import (
	"bytes"
	"testing"
)

/*
================
TestPvpDuelFramesAreFrozen
================
*/
func TestPvpDuelFramesAreFrozen(t *testing.T) {
	own := PvpDuelBoardRow{Rank: 2, Name: "Bo", Level: 80, Rating: 1016, Wins: 1, Losses: 0}
	cases := []struct {
		name string
		got  []byte
		want []byte
	}{
		{"refusal", EncodePvpDuelRefusal(PvpDuelRefuseEscape), []byte{2, 11}},
		{"lobby", EncodePvpDuelLobby(PvpDuelLobby{Queued: [2]uint16{3, 4}, Matches: 0x102}), []byte{7, 3, 0, 4, 0, 2, 1}},
		{"leash", EncodePvpDuelLeash(true, 5000), []byte{4, 1, 0x88, 0x13, 0, 0}},
		// The spectators' list and watch words, as the client's
		// pvp-duel-watch.test.mjs reads them.
		{"matches", EncodePvpDuelMatches(PvpDuelLivePage{Page: 0, Pages: 3, Matches: []PvpDuelLive{{ID: 7, Mode: 1,
			Phase: PvpDuelPhaseFight, Round: 2, Wins: [2]uint8{1, 0}, Fighters: []PvpDuelFighter{
				{Side: 0, Name: "Al", Rating: 1000}, {Side: 1, Name: "Bo", Rating: 1000}}}}}),
			[]byte{8, 0, 0, 3, 0, 1, 7, 0, 0, 0, 1, 2, 2, 1, 0, 2, 0, 2, 'A', 'l', 0xE8, 0x03, 1, 2, 'B', 'o', 0xE8, 0x03}},
		{"watch", EncodePvpDuelWatch(7), []byte{9, 7, 0, 0, 0}},
		{"ready", EncodePvpDuelReady(true, 1, 2), []byte{10, 1, 1, 2}},
		{"result", EncodePvpDuelResult(PvpDuelWin, -16, 1016), []byte{5, 1, 0xF0, 0xFF, 0xF8, 0x03}},
		{"status", EncodePvpDuelStatus(PvpDuelStatusInfo{QueuedMode: 1, WaitedMs: 1, EstimateMs: 2,
			Standings: [2]PvpDuelStanding{{Rating: 1000, Wins: 3, Losses: 4, Rank: 5}}}),
			[]byte{1, 1, 1, 0, 0, 0, 2, 0, 0, 0,
				0xE8, 0x03, 3, 0, 0, 0, 4, 0, 0, 0, 5, 0, 0, 0,
				0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0}},
		{"duel", EncodePvpDuelState(PvpDuelState{Mode: 1, Phase: PvpDuelPhaseFight, Round: 2, Ours: 1, Theirs: 0,
			PhaseLeftMs: 1000, Region: 0x6460, X: 1, Z: 2, Radius: 500,
			Fighters: []PvpDuelFighter{{Side: PvpDuelSideTheirs, Name: "Al", Rating: 1000}}}),
			[]byte{3, 1, 2, 2, 1, 0, 0xE8, 0x03, 0, 0, 0x60, 0x64, 0, 0, 0x80, 0x3F, 0, 0, 0, 0x40, 0xF4, 0x01,
				1, 1, 2, 'A', 'l', 0xE8, 0x03}},
		{"board", EncodePvpDuelBoard(PvpDuelBoardPage{Mode: 2, Page: 0, Pages: 1, Total: 1, Rows: []PvpDuelBoardRow{own}, Own: &own}),
			[]byte{6, 2, 0, 0, 1, 0, 1, 0, 0, 0, 1,
				2, 0, 0, 0, 2, 'B', 'o', 80, 0, 0xF8, 0x03, 1, 0, 0, 0, 0, 0, 0, 0,
				1, 2, 0, 0, 0, 2, 'B', 'o', 80, 0, 0xF8, 0x03, 1, 0, 0, 0, 0, 0, 0, 0}},
	}
	for _, tc := range cases {
		if !bytes.Equal(tc.got, tc.want) {
			t.Errorf("%s = % x\nwant % x", tc.name, tc.got, tc.want)
		}
	}
}
