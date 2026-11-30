/*
===========================================================================

battlearena_test.go - the Battle Arena registration frames, byte for byte

===========================================================================
*/
package wire

import (
	"bytes"
	"reflect"
	"testing"
)

/*
================
TestDecodeBattleArenaRequestReadsEachShape
================
*/
func TestDecodeBattleArenaRequestReadsEachShape(t *testing.T) {
	cases := []struct {
		name    string
		payload []byte
		want    BattleArenaRequest
	}{
		{"cancel", []byte{2}, BattleArenaRequest{Action: 2}},
		{"random score", []byte{1, 0, 1}, BattleArenaRequest{Action: 1, Mode: 0, Rule: 1}},
		{"job flag", []byte{1, 3, 2}, BattleArenaRequest{Action: 1, Mode: 3, Rule: 2}},
		{"guild with entrants and a short tail", []byte{1, 2, 1, 0xA0, 0x86, 0x01, 0x00, 0xA1, 0x86, 0x01, 0x00, 0x07},
			BattleArenaRequest{Action: 1, Mode: 2, Rule: 1, Entrants: []uint32{100000, 100001}}},
	}
	for _, tc := range cases {
		got, err := DecodeBattleArenaRequest(tc.payload)
		if err != nil {
			t.Fatalf("%s: %v", tc.name, err)
		}
		if !reflect.DeepEqual(got, tc.want) {
			t.Fatalf("%s: got %+v, want %+v", tc.name, got, tc.want)
		}
	}
}

/*
================
TestDecodeBattleArenaRequestRefusesShortApplies
================
*/
func TestDecodeBattleArenaRequestRefusesShortApplies(t *testing.T) {
	for _, payload := range [][]byte{{}, {1}, {1, 0}} {
		if _, err := DecodeBattleArenaRequest(payload); err == nil {
			t.Errorf("% X: want a refusal", payload)
		}
	}
}

/*
================
TestBattleArenaAnswerBytes
================
*/
func TestBattleArenaAnswerBytes(t *testing.T) {
	cases := []struct {
		name string
		got  []byte
		want []byte
	}{
		{"refusal", EncodeBattleArenaRefusal(0x05), []byte{0xFF, 0x05}},
		{"accepted apply", EncodeBattleArenaAccepted(1, 1), []byte{0xFF, 0x00, 0x01, 0x01}},
		{"accepted cancel", EncodeBattleArenaAccepted(3, 2), []byte{0xFF, 0x00, 0x03, 0x02}},
		{"open, score and flag", EncodeBattleArenaNotice(0x02, 0, 0x60), []byte{0x02, 0x00, 0x60, 0x00}},
		{"closed", EncodeBattleArenaNotice(0x03, 1, 0), []byte{0x03, 0x01, 0x00, 0x00}},
		{"manager state tail", AppendArenaManagerState([]byte{0xAA}, 0x8000), []byte{0xAA, 0x00, 0x80}},
	}
	for _, tc := range cases {
		if !bytes.Equal(tc.got, tc.want) {
			t.Errorf("%s: % X, want % X", tc.name, tc.got, tc.want)
		}
	}
}
