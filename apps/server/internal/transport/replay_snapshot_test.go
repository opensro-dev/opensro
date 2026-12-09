/*
===========================================================================

replay_snapshot_test.go - the OpReplaySnapshot layout

===========================================================================
*/
package transport

import (
	"bytes"
	"testing"
)

// The layout round-trips frame order, opcodes and payloads, empty ones
// included, and drops delivery metadata.
func TestReplaySnapshotRoundTrip(t *testing.T) {
	frames := []Frame{
		{Opcode: OpEnterWorldResult, Payload: []byte{1, 0, 0, 0, 0, 0, 0, 0, 0}},
		{Opcode: 0x30D7, Payload: []byte{9, 8, 7}, OnceKey: 42},
		{Opcode: 0x3012},
	}
	decoded, err := DecodeReplaySnapshot(EncodeReplaySnapshot(frames))
	if err != nil {
		t.Fatal(err)
	}
	if len(decoded) != len(frames) {
		t.Fatalf("decoded %d frames, want %d", len(decoded), len(frames))
	}
	for i, frame := range decoded {
		if frame.Opcode != frames[i].Opcode || !bytes.Equal(frame.Payload, frames[i].Payload) {
			t.Fatalf("frame %d = %04X %v, want %04X %v", i, frame.Opcode, frame.Payload, frames[i].Opcode, frames[i].Payload)
		}
		if frame.OnceKey != 0 {
			t.Fatalf("frame %d kept its once key", i)
		}
	}
}

// A truncated or padded payload is refused whole, never half a scene.
func TestReplaySnapshotRefusesBadLengths(t *testing.T) {
	encoded := EncodeReplaySnapshot([]Frame{{Opcode: 0x30D7, Payload: []byte{1, 2, 3}}})
	for name, payload := range map[string][]byte{
		"empty":     nil,
		"truncated": encoded[:len(encoded)-1],
		"trailing":  append(append([]byte(nil), encoded...), 0),
	} {
		if _, err := DecodeReplaySnapshot(payload); err == nil {
			t.Fatalf("%s payload decoded", name)
		}
	}
}
