/*
===========================================================================

itemsockets_test.go - the socket leg of an item body (#3911)

===========================================================================
*/
package wire

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestItemBodySockets

A body with sockets reads back whole, beside options, a binding and a rental;
one without them is the native body.
================
*/
func TestItemBodySockets(t *testing.T) {
	const rental = 4242
	SetRentRefs([]uint32{rental})
	defer SetRentRefs(nil)
	plain := ItemBody{RefObjID: 77, TypeFlags: PackTypeFlags(3, 1, 6, 2), Plus: 5, VarianceBits: 9, Durability: 60, MagicOptions: []uint64{4, 5}}
	bare := plain.Encode()
	for name, change := range map[string]func(*ItemBody){
		"plain":    func(*ItemBody) {},
		"bound":    func(b *ItemBody) { b.CharacterBound = true },
		"rental":   func(b *ItemBody) { b.RefObjID, b.RentExpiresUnixMs = rental, 1234567 },
		"no blues": func(b *ItemBody) { b.MagicOptions = nil },
	} {
		body := plain
		change(&body)
		body.Sockets = domain.ItemSockets{0: {Made: true}, 2: {Made: true, Stone: 0x01020304, Level: 5}}
		encoded := body.Encode()
		if len(encoded) != body.EncodedSize() {
			t.Errorf("%s: %d bytes, EncodedSize says %d", name, len(encoded), body.EncodedSize())
		}
		r := NewReader(encoded)
		got, err := readItemBody(r, body.TypeFlags, IsRentRef)
		if err != nil || r.Done() != nil || got.Sockets != body.Sockets || got.RefObjID != body.RefObjID {
			t.Errorf("%s: read %+v, %v, %v", name, got, err, r.Done())
		}
	}
	unfilled := plain
	unfilled.Sockets = domain.ItemSockets{}
	if !bytes.Equal(unfilled.Encode(), bare) {
		t.Error("a body without sockets changed")
	}
}
