/*
===========================================================================

replay_snapshot.go - the OpReplaySnapshot envelope

Port-only, custom: the developer replay recorder (client Experimental row
"Replay recorder") presses Record mid-session. A replay is rebuilt from the
server stream, which normally starts at world entry, so the server answers
the press with the frames a fresh entry would receive at that moment,
packed into one control frame the live client stores and never applies.
The layout marks where the entry ends: a fresh client receives the first
frames for its ENTER_WORLD and the rest (the game-ready answers, then the
scene) only after its GAME_READY, so a replay hands them over at the same
two moments. This file owns only the frozen layout; the game plane
builds the frames.

===========================================================================
*/
package transport

import (
	"encoding/binary"
	"fmt"
)

const (
	// replaySnapshotCountBytes is the leading u32 frame count.
	replaySnapshotCountBytes = 4
	// replaySnapshotEntryBytes is the u32 count of leading frames that
	// answer ENTER_WORLD; the rest answer GAME_READY.
	replaySnapshotEntryBytes = 4
	// replaySnapshotHeaderBytes is the two counts.
	replaySnapshotHeaderBytes = replaySnapshotCountBytes + replaySnapshotEntryBytes
	// replaySnapshotLengthBytes is each frame's u32 length prefix.
	replaySnapshotLengthBytes = 4
	// replaySnapshotOpcodeBytes is each frame's u16 opcode.
	replaySnapshotOpcodeBytes = 2
)

/*
================
EncodeReplaySnapshot

Packs frames as [u32 count][u32 entry] then [u32 frameLen][u16 opcode]
[payload] each; the first entry frames answer ENTER_WORLD, the rest
GAME_READY (entry is clamped to the count). Scope, Current and OnceKey
are delivery metadata and do not travel: the snapshot publishes nothing
to the live scene.
================
*/
func EncodeReplaySnapshot(frames []Frame, entry int) []byte {
	size := replaySnapshotHeaderBytes
	for _, frame := range frames {
		size += replaySnapshotLengthBytes + replaySnapshotOpcodeBytes + len(frame.Payload)
	}
	out := make([]byte, size)
	binary.LittleEndian.PutUint32(out, uint32(len(frames)))
	binary.LittleEndian.PutUint32(out[replaySnapshotCountBytes:], uint32(min(max(entry, 0), len(frames))))
	at := replaySnapshotHeaderBytes
	for _, frame := range frames {
		binary.LittleEndian.PutUint32(out[at:], uint32(replaySnapshotOpcodeBytes+len(frame.Payload)))
		at += replaySnapshotLengthBytes
		binary.LittleEndian.PutUint16(out[at:], frame.Opcode)
		at += replaySnapshotOpcodeBytes
		at += copy(out[at:], frame.Payload)
	}
	return out
}

/*
================
DecodeReplaySnapshot

The inverse of EncodeReplaySnapshot, for tests and tools: the frames and
how many lead as the entry. Refuses a truncated or overlong payload, or
an entry past the count, rather than returning a partial scene.
================
*/
func DecodeReplaySnapshot(b []byte) ([]Frame, int, error) {
	if len(b) < replaySnapshotHeaderBytes {
		return nil, 0, fmt.Errorf("transport: REPLAYSNAPSHOT payload %d bytes, need at least %d", len(b), replaySnapshotHeaderBytes)
	}
	count := binary.LittleEndian.Uint32(b)
	entry := binary.LittleEndian.Uint32(b[replaySnapshotCountBytes:])
	if entry > count {
		return nil, 0, fmt.Errorf("transport: REPLAYSNAPSHOT entry %d past its %d frames", entry, count)
	}
	at := replaySnapshotHeaderBytes
	var frames []Frame
	for range count {
		frame, next, err := decodeReplaySnapshotFrame(b, at)
		if err != nil {
			return nil, 0, err
		}
		frames = append(frames, frame)
		at = next
	}
	if at != len(b) {
		return nil, 0, fmt.Errorf("transport: REPLAYSNAPSHOT has %d trailing bytes", len(b)-at)
	}
	return frames, int(entry), nil
}

/*
================
decodeReplaySnapshotFrame
================
*/
func decodeReplaySnapshotFrame(b []byte, at int) (Frame, int, error) {
	if len(b)-at < replaySnapshotLengthBytes {
		return Frame{}, 0, fmt.Errorf("transport: REPLAYSNAPSHOT frame length truncated at %d", at)
	}
	length := int(binary.LittleEndian.Uint32(b[at:]))
	at += replaySnapshotLengthBytes
	if length < replaySnapshotOpcodeBytes || len(b)-at < length {
		return Frame{}, 0, fmt.Errorf("transport: REPLAYSNAPSHOT frame of %d bytes at %d does not fit", length, at)
	}
	opcode := binary.LittleEndian.Uint16(b[at:])
	payload := append([]byte(nil), b[at+replaySnapshotOpcodeBytes:at+length]...)
	return Frame{Opcode: opcode, Payload: payload}, at + length, nil
}
