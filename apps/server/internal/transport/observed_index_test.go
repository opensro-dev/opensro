/*
===========================================================================

observed_index_test.go - watcher and character-session index lifecycle + crowd benchmarks

===========================================================================
*/
package transport

import (
	"fmt"
	"io"
	"testing"

	log "github.com/sirupsen/logrus"
)

/*
================
newLiveIndexedSession
================
*/
func newLiveIndexedSession(tb testing.TB, h *Hub, division, name string, charID uint32) *Session {
	tb.Helper()
	s, err := h.createSession()
	if err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(func() { _, _ = h.retireSession(s, nil) })
	s.BindCharacter(division, name, charID)
	s.BeginSceneAdmission()
	if err := s.SendSceneReset([]Frame{{Opcode: 0x34A5, Payload: []byte{1}}}); err != nil {
		tb.Fatal(err)
	}
	if !s.FinishSceneReentry() {
		tb.Fatal("FinishSceneReentry failed")
	}
	return s
}

/*
================
TestObservedWatcherIndexTracksScopeResetDivisionMoveAndClose
================
*/
func TestObservedWatcherIndexTracksScopeResetDivisionMoveAndClose(t *testing.T) {
	cfg := DefaultConfig()
	cfg.MaxSessions = 64
	h := newHub(cfg)

	alice := newLiveIndexedSession(t, h, "DIV_A", "Alice", 101)
	bob := newLiveIndexedSession(t, h, "DIV_A", "Bob", 102)
	bystander := newLiveIndexedSession(t, h, "DIV_A", "Bystander", 103)

	const targetGID uint32 = 500001
	rev, active := bob.SceneRevision()
	if !active {
		t.Fatal("bob scene not active")
	}
	if err := bob.PublishSceneObjects(rev, []ObjectScopeChange{{GID: targetGID, Visible: true}}, []Frame{{Opcode: 0x30D7, Payload: []byte{1}}}); err != nil {
		t.Fatal(err)
	}
	drainQueued := func(s *Session) int {
		s.mu.Lock()
		defer s.mu.Unlock()
		n := len(s.queue)
		s.queue = nil
		s.queueBytes = 0
		return n
	}
	_ = drainQueued(alice)
	_ = drainQueued(bob)
	_ = drainQueued(bystander)

	// BroadcastObserved delivers only to bob (not alice via exceptSession, not bystander).
	h.BroadcastObserved("DIV_A", alice.ID, targetGID, []Frame{{Opcode: 0xB070, Payload: []byte{9, 9}}})
	if got := drainQueued(bob); got != 1 {
		t.Fatalf("bob received %d frames, want 1", got)
	}
	if got := drainQueued(bystander); got != 0 {
		t.Fatalf("bystander received %d frames, want 0", got)
	}

	// Moving bob to DIV_B moves his observed watcher registration to DIV_B.
	bob.SetWorldSnapshot("DIV_B", struct{}{})
	h.BroadcastObserved("DIV_A", 0, targetGID, []Frame{{Opcode: 0xB070, Payload: []byte{8}}})
	if got := drainQueued(bob); got != 0 {
		t.Fatalf("bob received DIV_A frame after moving to DIV_B: %d", got)
	}
	h.BroadcastObserved("DIV_B", 0, targetGID, []Frame{{Opcode: 0xB070, Payload: []byte{8}}})
	if got := drainQueued(bob); got != 1 {
		t.Fatalf("bob missed DIV_B frame after moving to DIV_B: %d", got)
	}

	// Removing targetGID stops delivery and cleans up the index map.
	if err := bob.PublishSceneObjects(rev, []ObjectScopeChange{{GID: targetGID, Visible: false}}, []Frame{{Opcode: 0x36AB, Payload: []byte{1}}}); err != nil {
		t.Fatal(err)
	}
	_ = drainQueued(bob)
	h.BroadcastObserved("DIV_B", 0, targetGID, []Frame{{Opcode: 0xB070, Payload: []byte{7}}})
	if got := drainQueued(bob); got != 0 {
		t.Fatalf("bob received frame after despawn: %d", got)
	}

	// Re-add then scene reset clears observed registrations.
	if err := bob.PublishSceneObjects(rev, []ObjectScopeChange{{GID: targetGID, Visible: true}}, []Frame{{Opcode: 0x30D7, Payload: []byte{1}}}); err != nil {
		t.Fatal(err)
	}
	bob.BeginSceneAdmission()
	h.observedMu.RLock()
	remaining := len(h.observedByDiv)
	h.observedMu.RUnlock()
	if remaining != 0 {
		t.Fatalf("observedByDiv retained %d division entries after scene reset", remaining)
	}
}

/*
================
BenchmarkBroadcastObserved2500Sessions
================
*/
func BenchmarkBroadcastObserved2500Sessions(b *testing.B) {
	prev := log.StandardLogger().Out
	log.SetOutput(io.Discard)
	b.Cleanup(func() { log.SetOutput(prev) })
	const (
		totalSessions = 2500
		nearbyViewers = 16
		targetGID     = uint32(777001)
	)
	cfg := DefaultConfig()
	cfg.MaxSessions = totalSessions + 16
	cfg.OutboundQueue = 1 << 20
	cfg.OutboundQueueBytes = 1 << 30
	h := newHub(cfg)

	watchers := make([]*Session, 0, nearbyViewers)
	for i := 0; i < totalSessions; i++ {
		s := newLiveIndexedSession(b, h, "global-official", fmt.Sprintf("Player%04d", i), uint32(1000+i))
		if i < nearbyViewers {
			rev, _ := s.SceneRevision()
			if err := s.PublishSceneObjects(rev, []ObjectScopeChange{{GID: targetGID, Visible: true}}, []Frame{{Opcode: 0x30D7, Payload: []byte{1}}}); err != nil {
				b.Fatal(err)
			}
			watchers = append(watchers, s)
		}
	}
	batch := []Frame{{Opcode: 0xB070, Payload: []byte{1, 2, 3, 4, 5, 6, 7, 8}}}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		h.BroadcastObserved("global-official", watchers[0].ID, targetGID, batch)
		if i&255 == 255 {
			for _, w := range watchers {
				w.mu.Lock()
				w.queue = w.queue[:0]
				w.queueBytes = 0
				w.mu.Unlock()
			}
		}
	}
}

/*
================
BenchmarkCharacterSessions2500Sessions
================
*/
func BenchmarkCharacterSessions2500Sessions(b *testing.B) {
	prev := log.StandardLogger().Out
	log.SetOutput(io.Discard)
	b.Cleanup(func() { log.SetOutput(prev) })
	const totalSessions = 2500
	cfg := DefaultConfig()
	cfg.MaxSessions = totalSessions + 16
	h := newHub(cfg)
	for i := 0; i < totalSessions; i++ {
		_ = newLiveIndexedSession(b, h, "global-official", fmt.Sprintf("Player%04d", i), uint32(1000+i))
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		got := h.CharacterSessions("global-official", "player1999")
		if len(got) != 1 {
			b.Fatalf("got %d sessions, want 1", len(got))
		}
	}
}
