/*
===========================================================================

collectionbook_test.go - the registered-slot snapshot frame (#4898)

===========================================================================
*/
package wire

import (
	"bytes"
	"testing"
)

/*
================
TestCollectionBookSnapshotRoundTrips

Only non-zero masks ride, sorted by theme ID, and the body decodes back
to the same masks.
================
*/
func TestCollectionBookSnapshotRoundTrips(t *testing.T) {
	t.Parallel()

	book := map[uint32]uint32{4: 0x80, 1: 0x03, 2: 0, 3: 0xFF}
	body := EncodeCollectionBookSnapshot(book)
	if body[0] != 3 {
		t.Fatalf("themeCount: %d, want 3", body[0])
	}
	want := []byte{
		3,
		1, 0, 0, 0, 0x03, 0, 0, 0,
		3, 0, 0, 0, 0xFF, 0, 0, 0,
		4, 0, 0, 0, 0x80, 0, 0, 0,
	}
	if !bytes.Equal(body, want) {
		t.Fatalf("body % x, want % x", body, want)
	}
}

/*
================
TestCollectionBookSnapshotEmpty

An empty or nil book is a one-byte snapshot; it tells the client the
shard runs the book with nothing registered.
================
*/
func TestCollectionBookSnapshotEmpty(t *testing.T) {
	t.Parallel()

	for _, book := range []map[uint32]uint32{nil, {}, {1: 0}} {
		if body := EncodeCollectionBookSnapshot(book); !bytes.Equal(body, []byte{0}) {
			t.Fatalf("empty book %v: body % x, want 00", book, body)
		}
	}
}
