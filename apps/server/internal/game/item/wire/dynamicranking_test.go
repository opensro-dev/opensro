/*
===========================================================================

dynamicranking_test.go - the Dynamic Ranking snapshot's byte shape

Port-only (#4960): the board byte rides the header, the rows are
capped at the window's fifty, and a long name shortens on a character
boundary (the window decodes names as strict UTF-8).

===========================================================================
*/
package wire

import (
	"encoding/binary"
	"strings"
	"testing"
	"unicode/utf8"
)

// TestDynamicRankingSnapshotShape reads one board back: header, a
// level row, a unique-kills row, and a name past the byte bound
// staying valid UTF-8.
func TestDynamicRankingSnapshotShape(t *testing.T) {
	long := strings.Repeat("€", 40)
	out := EncodeDynamicRankingSnapshot(DynamicRankingBoardUniques, []DynamicRankingRow{
		{Name: "Bo", Level: 100, UniqueKills: 7},
		{Name: long, Level: 99, UniqueKills: 3},
	}, 123)
	at := 8 // serverNowMs
	if got := out[at]; got != DynamicRankingBoardUniques {
		t.Fatalf("board = %d, want %d", got, DynamicRankingBoardUniques)
	}
	at++
	if got := binary.LittleEndian.Uint16(out[at:]); got != 2 {
		t.Fatalf("count = %d, want 2", got)
	}
	at += 2
	length := int(out[at])
	at++
	if name := string(out[at : at+length]); name != "Bo" {
		t.Fatalf("name = %q, want Bo", name)
	}
	at += length
	if got := binary.LittleEndian.Uint16(out[at:]); got != 100 {
		t.Fatalf("level = %d, want 100", got)
	}
	at += 2
	if got := binary.LittleEndian.Uint32(out[at:]); got != 7 {
		t.Fatalf("unique kills = %d, want 7", got)
	}
	at += 4
	length = int(out[at])
	at++
	if length > 64 || length == 0 || !utf8.ValidString(string(out[at:at+length])) {
		t.Fatalf("long name length %d invalid UTF-8 bound", length)
	}
}

// TestDynamicRankingSnapshotCapsAtFifty: rows past the window's
// fifty stay on the site; the snapshot carries fifty.
func TestDynamicRankingSnapshotCapsAtFifty(t *testing.T) {
	rows := make([]DynamicRankingRow, DynamicRankingMaxRows+5)
	out := EncodeDynamicRankingSnapshot(DynamicRankingBoardLevel, rows, 0)
	if got := binary.LittleEndian.Uint16(out[9:]); got != DynamicRankingMaxRows {
		t.Fatalf("count = %d, want %d", got, DynamicRankingMaxRows)
	}
}
