package wire

import (
	"bytes"
	"testing"
)

func TestItemOptionsDeltaBuildAndPayload(t *testing.T) {
	f := ItemOptionsDeltaFrame(13, []uint64{1<<32 | 7, 2<<32 | 9})
	want := []byte{13, 0x20, 2,
		7, 0, 0, 0, 1, 0, 0, 0,
		9, 0, 0, 0, 2, 0, 0, 0}
	if f.Opcode != 0x3040 || !bytes.Equal(f.Payload, want) {
		t.Fatalf("%+v", f)
	}
	empty := ItemOptionsDeltaFrame(6, nil)
	if empty.Opcode != 0x3040 || !bytes.Equal(empty.Payload, []byte{6, 0x20, 0}) {
		t.Fatalf("%+v", empty)
	}
	// The frame copies its options: a later count spend on the row must
	// not rewrite the packet already queued.
	options := []uint64{3<<32 | 7}
	sent := ItemOptionsDeltaFrame(6, options)
	options[0] = 1<<32 | 7
	if !bytes.Equal(sent.Payload, []byte{6, 0x20, 1, 7, 0, 0, 0, 3, 0, 0, 0}) {
		t.Fatalf("%+v", sent)
	}
}
