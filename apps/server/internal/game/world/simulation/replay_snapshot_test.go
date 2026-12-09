/*
===========================================================================

replay_snapshot_test.go - the scene half of a replay snapshot

A Record press is answered on the next tick with every object the viewer
holds, as spawns, and the live scene is left exactly as it was.

===========================================================================
*/

package simulation

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/item/wire"
)

const (
	// replayTestOpcode stands in for transport.OpReplaySnapshot, which this
	// package cannot import.
	replayTestOpcode = 0x0018
)

// replaySourceStub serves fixed snapshots and drains queued presses once.
type replaySourceStub struct {
	sessions []SessionSnapshot
	presses  []ReplaySnapshotRequest
}

func (s *replaySourceStub) SnapshotSessions() []SessionSnapshot {
	return append([]SessionSnapshot(nil), s.sessions...)
}

func (s *replaySourceStub) DrainReplaySnapshots() []ReplaySnapshotRequest {
	out := s.presses
	s.presses = nil
	return out
}

// replayCapture records the scenes the hook was asked to wrap.
type replayCapture struct {
	scenes []ReplaySnapshotScene
}

func (c *replayCapture) wrap(scene ReplaySnapshotScene) (Frame, bool) {
	c.scenes = append(c.scenes, scene)
	return Frame{Opcode: replayTestOpcode, Payload: []byte{byte(len(scene.Scene))}}, true
}

func spawnGids(frames []Frame) map[uint32]int {
	gids := make(map[uint32]int)
	for _, frame := range frames {
		if frame.Opcode == wire.OpSingleObjectSpawn {
			gids[frame.ScopeGID]++
		}
	}
	return gids
}

func replayFrameCount(frames []Frame, opcode uint16) int {
	n := 0
	for _, frame := range frames {
		if frame.Opcode == opcode {
			n++
		}
	}
	return n
}

// Two players who already see each other: a press by one is answered on
// the next tick with the other's spawn exactly once, pushed to the presser
// alone as one frame, and the peer bookkeeping is untouched.
func TestReplaySnapshotCarriesShownPeersWithoutTouchingTheScene(t *testing.T) {
	a := peerSession("a", "div", 1, "Alpha")
	b := peerSession("b", "div", 2, "Beta")
	source := &replaySourceStub{sessions: []SessionSnapshot{a, b}}
	push := &fakePusher{}
	capture := &replayCapture{}
	ticker := NewTicker(source, push)
	ticker.ReplaySnapshot = capture.wrap

	ticker.RunTick(1000)
	state := ticker.states["div"]
	if !state.shownPeers["a"][PlayerObjectID(2)] {
		t.Fatal("fixture: a does not see b after the first tick")
	}
	watchers := len(state.peerWatchers[PlayerObjectID(2)])

	push.toSession = nil
	source.presses = []ReplaySnapshotRequest{{SessionID: "a", CharacterName: "Alpha"}}
	ticker.RunTick(1100)

	if len(capture.scenes) != 1 {
		t.Fatalf("hook asked %d times, want 1", len(capture.scenes))
	}
	scene := capture.scenes[0]
	if scene.Request.CharacterName != "Alpha" || scene.Session.SessionID != "a" {
		t.Fatalf("scene for %q/%q, want Alpha/a", scene.Request.CharacterName, scene.Session.SessionID)
	}
	if got := spawnGids(scene.Scene)[PlayerObjectID(2)]; got != 1 {
		t.Fatalf("scene spawns b %d times, want 1", got)
	}
	if got := replayFrameCount(sessionFrames(push, "a"), replayTestOpcode); got != 1 {
		t.Fatalf("a received %d snapshot frames, want 1", got)
	}
	if got := replayFrameCount(sessionFrames(push, "b"), replayTestOpcode); got != 0 {
		t.Fatalf("b received %d snapshot frames, want none", got)
	}
	for _, frame := range sessionFrames(push, "a") {
		if frame.Opcode == replayTestOpcode && (frame.ScopeGID != 0 || frame.OnceKey != 0) {
			t.Fatal("the snapshot frame carries publication metadata")
		}
	}
	if len(state.shownPeers["a"]) != 1 || len(state.peerWatchers[PlayerObjectID(2)]) != watchers {
		t.Fatal("the snapshot changed the peer bookkeeping")
	}

	// One-shot: the next tick builds nothing.
	ticker.RunTick(1200)
	if len(capture.scenes) != 1 {
		t.Fatalf("hook asked %d times after a second tick, want 1", len(capture.scenes))
	}
}

// A monster the bootstrap list delivered is in the scope set without a
// live spawn ever being pushed; the snapshot still spawns it, once.
func TestReplaySnapshotCarriesScopedMonsters(t *testing.T) {
	ops, instance := monsterLegFixture(t, passiveTactics())
	registry := ops.Monsters
	mover, _ := registry.Mover(monsterTestDivision, instance.Gid)
	mover.BehaviorDeadlineMs = math.MaxInt64
	registry.CommitMover(monsterTestDivision, instance.Gid, mover)

	viewer := playerSessionAt(7, 1000, 1000)
	source := &replaySourceStub{sessions: []SessionSnapshot{viewer}}
	capture := &replayCapture{}
	ticker := NewTicker(source, &fakePusher{})
	ticker.Monsters = ops
	ticker.ReplaySnapshot = capture.wrap

	now := registry.CurrentTimeMillis()
	ticker.RunTick(now)
	shown := len(ticker.states[monsterTestDivision].monsters.scopeShown("viewer"))
	if shown == 0 {
		t.Fatal("fixture: the viewer holds no monster after the first tick")
	}
	source.presses = []ReplaySnapshotRequest{{SessionID: "viewer", CharacterName: "Viewer"}}
	ticker.RunTick(now + 100)

	if len(capture.scenes) != 1 {
		t.Fatalf("hook asked %d times, want 1", len(capture.scenes))
	}
	if got := spawnGids(capture.scenes[0].Scene)[instance.Gid]; got != 1 {
		t.Fatalf("scene spawns the monster %d times, want 1", got)
	}
	if got := len(ticker.states[monsterTestDivision].monsters.scopeShown("viewer")); got != shown {
		t.Fatalf("scope set holds %d monsters after the snapshot, want %d", got, shown)
	}
}

// Off (no hook wired): presses are never drained, nothing is pushed.
func TestReplaySnapshotOffDrainsNothing(t *testing.T) {
	a := peerSession("a", "div", 1, "Alpha")
	source := &replaySourceStub{sessions: []SessionSnapshot{a}}
	push := &fakePusher{}
	ticker := NewTicker(source, push)

	source.presses = []ReplaySnapshotRequest{{SessionID: "a", CharacterName: "Alpha"}}
	ticker.RunTick(1000)
	if len(source.presses) != 1 {
		t.Fatal("a ticker without the hook drained the presses")
	}
	if got := replayFrameCount(sessionFrames(push, "a"), replayTestOpcode); got != 0 {
		t.Fatalf("a received %d snapshot frames with the feature off, want none", got)
	}
}

// A refused entry (the hook says no) pushes nothing.
func TestReplaySnapshotRefusedEntryPushesNothing(t *testing.T) {
	a := peerSession("a", "div", 1, "Alpha")
	source := &replaySourceStub{sessions: []SessionSnapshot{a}}
	push := &fakePusher{}
	ticker := NewTicker(source, push)
	ticker.ReplaySnapshot = func(ReplaySnapshotScene) (Frame, bool) { return Frame{}, false }

	source.presses = []ReplaySnapshotRequest{{SessionID: "a", CharacterName: "Alpha"}}
	ticker.RunTick(1000)
	if got := replayFrameCount(sessionFrames(push, "a"), replayTestOpcode); got != 0 {
		t.Fatalf("a received %d snapshot frames for a refused entry, want none", got)
	}
}
