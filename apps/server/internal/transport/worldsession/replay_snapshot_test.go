/*
===========================================================================

replay_snapshot_test.go - admitting Record presses and wrapping the scene

===========================================================================
*/

package worldsession

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

// A press counts only from a bound session whose scene loaded, and at
// most once per ReplaySnapshotMinInterval; the drain hands each admitted
// press to the ticker once, keyed by the session's scene.
func TestReplaySnapshotPressAdmission(t *testing.T) {
	t.Parallel()
	srv := startServer(t)
	_, welcome := dialAndHello(t, srv)
	sess, _ := srv.Hub.Session(welcome.SessionID)
	bridge := New(srv.Hub)
	now := time.Unix(1000, 0)

	if bridge.requestReplaySnapshot(sess, now) {
		t.Fatal("an unbound session's press was admitted")
	}
	sess.BindCharacter("DIV_A", "Alice", 0)
	if bridge.requestReplaySnapshot(sess, now) {
		t.Fatal("a press before the scene loaded was admitted")
	}
	sess.TryMarkWorldReady()
	if !bridge.requestReplaySnapshot(sess, now) {
		t.Fatal("a loaded session's press was refused")
	}
	if bridge.requestReplaySnapshot(sess, now.Add(ReplaySnapshotMinInterval-time.Millisecond)) {
		t.Fatal("a second press inside the interval was admitted")
	}
	presses := bridge.DrainReplaySnapshots()
	if len(presses) != 1 || presses[0].CharacterName != "Alice" || presses[0].SessionID != SessionSceneID(sess) {
		t.Fatalf("drained %+v, want one press by Alice on her scene", presses)
	}
	if again := bridge.DrainReplaySnapshots(); len(again) != 0 {
		t.Fatalf("a second drain returned %d presses, want none", len(again))
	}
	if !bridge.requestReplaySnapshot(sess, now.Add(ReplaySnapshotMinInterval)) {
		t.Fatal("a press after the interval was refused")
	}
}

// The entry frames come first, then the game-ready answers and the tick's
// scene, in one frame with no scope metadata and the entry's end marked;
// a refused entry wraps nothing.
func TestReplaySnapshotWrapsEntryThenScene(t *testing.T) {
	t.Parallel()
	entry := func(simulation.ReplaySnapshotScene) (ReplayFrames, bool) {
		return ReplayFrames{
			Entry: []simulation.Frame{{Opcode: transport.OpEnterWorldResult, Payload: []byte{1}}},
			Ready: []simulation.Frame{{Opcode: 0x3809, Payload: []byte{3}}},
		}, true
	}
	scene := simulation.ReplaySnapshotScene{Scene: []simulation.Frame{{Opcode: 0x30D7, Payload: []byte{2}, ScopeGID: 7, ScopeVisible: true}}}
	frame, ok := wrapReplaySnapshot(scene, entry)
	if !ok || frame.Opcode != transport.OpReplaySnapshot || frame.ScopeGID != 0 {
		t.Fatalf("wrapped %+v (%v), want one unscoped OpReplaySnapshot", frame, ok)
	}
	frames, entryFrames, err := transport.DecodeReplaySnapshot(frame.Payload)
	if err != nil {
		t.Fatal(err)
	}
	if entryFrames != 1 {
		t.Fatalf("entry = %d frames, want 1", entryFrames)
	}
	if len(frames) != 3 || frames[0].Opcode != transport.OpEnterWorldResult || frames[1].Opcode != 0x3809 || frames[2].Opcode != 0x30D7 || !bytes.Equal(frames[2].Payload, []byte{2}) {
		t.Fatalf("snapshot frames = %+v, want the entry, the game-ready answer, then the spawn", frames)
	}
	refuse := func(simulation.ReplaySnapshotScene) (ReplayFrames, bool) { return ReplayFrames{}, false }
	if _, ok := wrapReplaySnapshot(scene, refuse); ok {
		t.Fatal("a refused entry was wrapped")
	}
}
