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

// The layout round-trips frame order, opcodes, payloads (empty ones
// included) and where the entry ends, and drops delivery metadata.
func TestReplaySnapshotRoundTrip(t *testing.T) {
	frames := []Frame{
		{Opcode: OpEnterWorldResult, Payload: []byte{1, 0, 0, 0, 0, 0, 0, 0, 0}},
		{Opcode: 0x30D7, Payload: []byte{9, 8, 7}, OnceKey: 42},
		{Opcode: 0x3012},
	}
	decoded, entry, err := DecodeReplaySnapshot(EncodeReplaySnapshot(frames, 2))
	if err != nil {
		t.Fatal(err)
	}
	if entry != 2 {
		t.Fatalf("entry = %d, want 2", entry)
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

// A truncated or padded payload, or an entry past the frames, is refused
// whole, never half a scene.
func TestReplaySnapshotRefusesBadLengths(t *testing.T) {
	encoded := EncodeReplaySnapshot([]Frame{{Opcode: 0x30D7, Payload: []byte{1, 2, 3}}}, 1)
	pastEntry := append([]byte(nil), encoded...)
	pastEntry[replaySnapshotCountBytes] = 2
	for name, payload := range map[string][]byte{
		"empty":      nil,
		"truncated":  encoded[:len(encoded)-1],
		"trailing":   append(append([]byte(nil), encoded...), 0),
		"past entry": pastEntry,
	} {
		if _, _, err := DecodeReplaySnapshot(payload); err == nil {
			t.Fatalf("%s payload decoded", name)
		}
	}
}

// An entry count outside the frames is clamped when encoding: a scene
// with no entry frames answers nothing at ENTER_WORLD, never past its end.
func TestReplaySnapshotClampsTheEntry(t *testing.T) {
	frames := []Frame{{Opcode: 0x30D7}}
	for asked, want := range map[int]int{-1: 0, 0: 0, 1: 1, 5: 1} {
		_, entry, err := DecodeReplaySnapshot(EncodeReplaySnapshot(frames, asked))
		if err != nil || entry != want {
			t.Fatalf("entry %d encoded as %d (%v), want %d", asked, entry, err, want)
		}
	}
}
