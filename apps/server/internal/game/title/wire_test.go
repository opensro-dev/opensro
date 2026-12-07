/*
===========================================================================

wire_test.go - the title window wire contract (#3502)

===========================================================================
*/
package title

import (
	"encoding/binary"
	"testing"
)

/*
================
TestTitleWindowSnapshotBytes

The snapshot lays the worn id and the owned rows out in grant order,
resolving each row's category and format; an owned id the table no
longer carries rides with category zero and an empty format.
================
*/
func TestTitleWindowSnapshotBytes(t *testing.T) {
	if err := InitTitles(writeFixtureDir(t)); err != nil {
		t.Fatal(err)
	}
	body := EncodeTitleWindowSnapshot(5, []TitleOwnership{
		{ID: 5, GrantedAtMs: 111},
		{ID: 999, GrantedAtMs: 222},
	})
	if got := binary.LittleEndian.Uint32(body[0:4]); got != 5 {
		t.Fatalf("worn %d", got)
	}
	if got := binary.LittleEndian.Uint16(body[4:6]); got != 2 {
		t.Fatalf("count %d", got)
	}
	at := 6
	readEntry := func() (uint32, uint8, int64, string) {
		id := binary.LittleEndian.Uint32(body[at : at+4])
		category := body[at+4]
		granted := int64(binary.LittleEndian.Uint64(body[at+5 : at+13]))
		n := int(binary.LittleEndian.Uint16(body[at+13 : at+15]))
		at += 15
		format := string(body[at : at+n])
		at += n
		return id, category, granted, format
	}
	id, category, granted, format := readEntry()
	if id != 5 || category != 2 || granted != 111 || format != "<Snake Slayer> %s" {
		t.Fatalf("entry 1: %d %d %d %q", id, category, granted, format)
	}
	id, category, granted, format = readEntry()
	if id != 999 || category != 0 || granted != 222 || format != "" {
		t.Fatalf("entry 2: %d %d %d %q", id, category, granted, format)
	}
	if at != len(body) {
		t.Fatalf("%d trailing bytes", len(body)-at)
	}
}

/*
================
TestDecodeTitleChoose

Only exactly one u32 is a choice; zero is the untitle.
================
*/
func TestDecodeTitleChoose(t *testing.T) {
	body := make([]byte, 4)
	binary.LittleEndian.PutUint32(body, 5)
	if id, ok := DecodeTitleChoose(body); !ok || id != 5 {
		t.Fatalf("choose = %d %v", id, ok)
	}
	if id, ok := DecodeTitleChoose(make([]byte, 4)); !ok || id != 0 {
		t.Fatalf("untitle = %d %v", id, ok)
	}
	for _, bad := range [][]byte{nil, {1}, {1, 2, 3}, {1, 2, 3, 4, 5}} {
		if _, ok := DecodeTitleChoose(bad); ok {
			t.Fatalf("accepted %d bytes", len(bad))
		}
	}
}
