/*
===========================================================================

battlearena_flag_test.go - the Flag rule's frames read as the later
client reads them

===========================================================================
*/
package wire

import (
	"bytes"
	"testing"
)

/*
================
TestBattleArenaFlagFramesLayOutAsTheClientReads

0x80 carries the taker's name, 0x84 the side and the placer's name,
0x88 the two scores; the rest carry no body.
================
*/
func TestBattleArenaFlagFramesLayOutAsTheClientReads(t *testing.T) {
	cases := []struct {
		name string
		got  []byte
		want []byte
	}{
		{"taken ours", EncodeBattleArenaFlagTakenOurs("Ann"), []byte{0xFF, 0x80, 3, 0, 'A', 'n', 'n'}},
		{"taken theirs", EncodeBattleArenaFlagEvent(BattleArenaFlagTakenTheirs), []byte{0xFF, 0x81}},
		{"dropped", EncodeBattleArenaFlagEvent(BattleArenaFlagDropped), []byte{0xFF, 0x83}},
		{"placed", EncodeBattleArenaFlagPlaced(1, "Bo"), []byte{0xFF, 0x84, 1, 2, 0, 'B', 'o'}},
		{"scores", EncodeBattleArenaFlagScores(1001, 2), []byte{0xFF, 0x88, 0xE9, 0x03, 0, 0, 2, 0, 0, 0}},
	}
	for _, tc := range cases {
		if !bytes.Equal(tc.got, tc.want) {
			t.Fatalf("%s = % x, want % x", tc.name, tc.got, tc.want)
		}
	}
}
