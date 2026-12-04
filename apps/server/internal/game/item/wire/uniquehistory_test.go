/*
===========================================================================

uniquehistory_test.go - the Unique History snapshot's byte shape

Port-only (#4961): a name past the u8 byte bound shortens on a
character boundary, never inside one, because the window decodes
names as strict UTF-8 and refuses the whole answer over a split
character.

===========================================================================
*/
package wire

import (
	"encoding/binary"
	"strings"
	"testing"
	"unicode/utf8"
)

// TestUniqueHistoryLongNamesStayDecodable encodes one kill whose name
// and killer are 40 three-byte characters each (120 bytes; a plain
// 64-byte cut lands inside a character), then reads the row back:
// both fields fit the bound and stay valid UTF-8.
func TestUniqueHistoryLongNamesStayDecodable(t *testing.T) {
	long := strings.Repeat("€", 40)
	out := EncodeUniqueHistorySnapshot([]UniqueHistoryRow{
		{RefObjID: 7, Name: long, Killer: long, AtMs: 99},
	}, 123)
	at := 8 // serverNowMs
	if got := binary.LittleEndian.Uint16(out[at:]); got != 1 {
		t.Fatalf("count = %d, want 1", got)
	}
	at += 2 + 4 // count, refObjID
	for field := 0; field < 2; field++ {
		length := int(out[at])
		at++
		if length > 64 || length == 0 {
			t.Fatalf("field %d length = %d, want 1..64", field, length)
		}
		if !utf8.ValidString(string(out[at : at+length])) {
			t.Fatalf("field %d is not valid UTF-8: %q", field, out[at:at+length])
		}
		at += length
	}
	if got := binary.LittleEndian.Uint64(out[at:]); got != 99 {
		t.Fatalf("atMs = %d, want 99", got)
	}
}
