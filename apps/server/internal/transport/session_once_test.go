/*
===========================================================================

session_once_test.go - a keyed frame crosses to a scene once

Frame.OnceKey names content the client keeps for the whole scene (an
item's reference row). These tests pin what the session's record of
queued keys promises: the first copy rides in order ahead of what
follows it, a repeat is not queued, its bytes leave the queue budget,
and the record starts over with every scene and every transport session.

===========================================================================
*/
package transport

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/testsupport/wait"
)

const (
	// onceTestOpcode stands in for the keyed reference delta (control 14).
	onceTestOpcode uint16 = 14
	// onceTestSpawn stands in for the packet that names the reference.
	onceTestSpawn uint16 = 0x30D7
	// onceTestSentinel closes a run, so the written list is complete.
	onceTestSentinel uint16 = 0x3013
	// onceTestKey is the reference's OnceKey.
	onceTestKey uint64 = 1<<32 | 8
)

/*
================
onceTestScene

Opens a live scene on s and returns its revision.
================
*/
func onceTestScene(t *testing.T, s *Session) uint64 {
	t.Helper()
	if err := s.SendSceneReset([]Frame{{Opcode: 0x330a}}); err != nil {
		t.Fatal(err)
	}
	if !s.FinishSceneReentry() {
		t.Fatal("scene did not finish")
	}
	revision, live := s.SceneRevision()
	if !live {
		t.Fatal("scene is not live")
	}
	return revision
}

/*
================
onceTestWritten

Everything written up to the sentinel, which it sends first.
================
*/
func onceTestWritten(t *testing.T, s *Session, fc *fakeConn) []Frame {
	t.Helper()
	if err := s.Send(onceTestSentinel, []byte{1}); err != nil {
		t.Fatal(err)
	}
	var got []Frame
	wait.Eventually(t, 3*time.Second, "the sentinel", func() bool {
		got = fc.written()
		return len(got) > 0 && got[len(got)-1].Opcode == onceTestSentinel
	})
	return got
}

/*
================
onceTestCount
================
*/
func onceTestCount(frames []Frame, opcode uint16) int {
	n := 0
	for _, frame := range frames {
		if frame.Opcode == opcode {
			n++
		}
	}
	return n
}

/*
================
TestOnceKeyCrossesToASceneOnce

The same reference ahead of three spawns, one of them carrying it twice:
it is written once, before the first spawn, and every spawn rides. The
dropped copies leave no bytes in the queue budget.
================
*/
func TestOnceKeyCrossesToASceneOnce(t *testing.T) {
	_, s, fc := attachedSession(t, false)
	revision := onceTestScene(t, s)
	reference := Frame{Opcode: onceTestOpcode, Payload: []byte("row"), OnceKey: onceTestKey}
	batches := [][]Frame{
		{reference, {Opcode: onceTestSpawn, Payload: []byte{1}}},
		{reference, {Opcode: onceTestSpawn, Payload: []byte{2}}},
		{reference, reference, {Opcode: onceTestSpawn, Payload: []byte{3}}},
	}
	for _, batch := range batches {
		if err := s.SendSceneBatch(revision, batch); err != nil {
			t.Fatal(err)
		}
	}
	if !s.OnceQueued(revision, onceTestKey) || s.OnceQueued(revision, onceTestKey+1) {
		t.Fatal("the scene's record does not hold exactly the queued key")
	}
	written := onceTestWritten(t, s, fc)
	if got := onceTestCount(written, onceTestOpcode); got != 1 {
		t.Fatalf("reference written %d times, want once", got)
	}
	at := -1
	for i, frame := range written {
		if frame.Opcode == onceTestOpcode {
			at = i
		}
		if frame.Opcode == onceTestSpawn && (at < 0 || at > i) {
			t.Fatalf("spawn %v written before its reference", frame.Payload)
		}
	}
	if !bytes.Equal(written[at].Payload, []byte("row")) || onceTestCount(written, onceTestSpawn) != 3 {
		t.Fatalf("written %v, want the row and three spawns", written)
	}
	wait.Eventually(t, 3*time.Second, "an empty queue budget", func() bool {
		s.mu.Lock()
		defer s.mu.Unlock()
		return len(s.queue) == 0 && s.queueBytes == 0
	})
}

/*
================
TestOnceKeyStartsOverWithEachScene

A bootstrap may replace what the client kept, and every bootstrap opens
a new scene revision: the next scene is sent the reference again. A push
captured for the replaced scene neither rides nor counts as sent.
================
*/
func TestOnceKeyStartsOverWithEachScene(t *testing.T) {
	_, s, fc := attachedSession(t, false)
	reference := Frame{Opcode: onceTestOpcode, Payload: []byte("row"), OnceKey: onceTestKey}
	first := onceTestScene(t, s)
	if err := s.SendSceneBatch(first, []Frame{reference}); err != nil {
		t.Fatal(err)
	}
	s.BeginSceneAdmission()
	if s.OnceQueued(first, onceTestKey) {
		t.Fatal("a replaced scene still answers for its keys")
	}
	second := onceTestScene(t, s)
	if err := s.SendSceneBatch(first, []Frame{reference}); err != nil {
		t.Fatal(err)
	}
	if s.OnceQueued(second, onceTestKey) {
		t.Fatal("a push for the replaced scene counted for the new one")
	}
	if err := s.SendSceneBatch(second, []Frame{reference, reference}); err != nil {
		t.Fatal(err)
	}
	if got := onceTestCount(onceTestWritten(t, s, fc), onceTestOpcode); got != 2 {
		t.Fatalf("reference written %d times, want once per scene (2)", got)
	}
}

/*
================
TestOnceKeyBelongsToItsTransportSession

A new transport session (a reloaded page, a new socket) holds nothing:
it is sent the reference another session already got. A closed session
releases its record.
================
*/
func TestOnceKeyBelongsToItsTransportSession(t *testing.T) {
	hub, first, firstConn := attachedSession(t, false)
	second, err := hub.createSession()
	if err != nil {
		t.Fatal(err)
	}
	secondConn := newFakeConn(false)
	if err := second.attach(secondConn, false, 0); err != nil {
		t.Fatal(err)
	}
	reference := Frame{Opcode: onceTestOpcode, Payload: []byte("row"), OnceKey: onceTestKey}
	for _, s := range []*Session{first, second} {
		if err := s.SendSceneBatch(onceTestScene(t, s), []Frame{reference}); err != nil {
			t.Fatal(err)
		}
	}
	if got := onceTestCount(onceTestWritten(t, first, firstConn), onceTestOpcode); got != 1 {
		t.Fatalf("first session got the reference %d times, want once", got)
	}
	if got := onceTestCount(onceTestWritten(t, second, secondConn), onceTestOpcode); got != 1 {
		t.Fatalf("second session got the reference %d times, want once", got)
	}
	hub.closeSession(second, nil)
	second.mu.Lock()
	held := second.onceQueued
	second.mu.Unlock()
	if held != nil {
		t.Fatal("a closed session kept its record of queued keys")
	}
}
