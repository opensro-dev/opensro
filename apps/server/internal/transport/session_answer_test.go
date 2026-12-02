/*
===========================================================================

session_answer_test.go - a session's own request does not wait for the tick

The tick's write window holds a session's writer until the tick's last
push (session_write.go). An answer the client is waiting for - the PONG
its ping display times, a handler's reply to the frame it just sent -
ends that hold when it is queued (Session.answerNow). These tests pin
what leaves, in what order, and that the tick can hold the session
again; the last one runs requests against a tick's pushes for the lock
order.

===========================================================================
*/
package transport

import (
	"bytes"
	"sync"
	"testing"
	"time"

	"opensro.online/server/internal/testsupport/wait"
)

const (
	// answerTestOp is a client command the tests give a handler; its
	// reply rides ringTestOp, as the tick's frames do.
	answerTestOp uint16 = 0x7021

	// Frame labels, the one payload byte each test frame carries.
	answerTickLabel     byte = 1
	answerNextTickLabel byte = 2
	answerReplyLabel    byte = 5
	answerQuietLabel    byte = 0
	answerPingToken     byte = 7
	answerCommandLabel  byte = 8

	// The transport writes of a session so far: the WELCOME, then the
	// answer's write, then the tick's last.
	answerWelcomeWrites = 1
	answerAnswerWrites  = 2
	answerLastWrites    = 3

	answerEventually = 3 * time.Second
	answerQuiet      = 50 * time.Millisecond

	// The stress run: a tick of stressPushesPerTick frames, stressTicks
	// times, against stressRequests client frames on the same session.
	stressTicks         = 300
	stressPushesPerTick = 6
	stressRequests      = 300
	stressDeadline      = 60 * time.Second
	stressDrain         = 10 * time.Second
)

/*
================
heldSession

A session whose writer the tick holds, with one tick frame queued
behind the hold and nothing but the WELCOME written.
================
*/
func heldSession(t *testing.T) (*Hub, *Session, *batchConn) {
	t.Helper()
	hub, sess, conn := batchSession(t)
	if !sess.HoldTickWrites() {
		t.Fatal("HoldTickWrites did not begin a hold")
	}
	if err := sess.Send(ringTestOp, []byte{answerTickLabel}); err != nil {
		t.Fatal(err)
	}
	wait.Consistently(t, answerQuiet, "the tick's frame held", func() bool { return conn.writeCount() == answerWelcomeWrites })
	return hub, sess, conn
}

/*
================
TestPongLeavesInsideATick

A PING read while the tick holds the session is answered at once: the
PONG leaves in one write behind the tick frame queued ahead of it, and
nobody released the hold but the session.
================
*/
func TestPongLeavesInsideATick(t *testing.T) {
	_, sess, conn := heldSession(t)
	conn.inbound <- Frame{Opcode: OpPing, Payload: []byte{answerPingToken}}
	wait.Eventually(t, answerEventually, "the PONG written inside the tick", func() bool { return conn.writeCount() == answerAnswerWrites })
	write := conn.write(answerAnswerWrites - 1)
	inOrder := len(write) == 2 && write[0].Opcode == ringTestOp && write[1].Opcode == OpPong
	if !inOrder || !bytes.Equal(write[1].Payload, []byte{answerPingToken}) {
		t.Fatalf("the answer's write carried %+v, want the tick's frame then the PONG", write)
	}
	if sess.TickWritesHeld() {
		t.Fatal("the session is still held after it answered")
	}
}

/*
================
TestHandlerAnswerLeavesInsideATick

A handler's reply to the frame the client just sent leaves when the
handler returns, behind the tick frame queued ahead of it. The tick's
next push holds the session again, and that frame waits for the tick.
================
*/
func TestHandlerAnswerLeavesInsideATick(t *testing.T) {
	hub, sess, conn := heldSession(t)
	hub.Handle(answerTestOp, func(s *Session, _ uint16, payload []byte) {
		_ = s.Send(ringTestOp, []byte{payload[0] + 1})
	})
	conn.inbound <- Frame{Opcode: answerTestOp, Payload: []byte{answerCommandLabel}}
	wait.Eventually(t, answerEventually, "the handler's answer written inside the tick", func() bool { return conn.writeCount() == answerAnswerWrites })
	if got, want := payloadBytes(conn.write(answerAnswerWrites-1)), []byte{answerTickLabel, answerCommandLabel + 1}; !bytes.Equal(got, want) {
		t.Fatalf("the answer's write carried %v, want %v", got, want)
	}

	// The tick pushes again: its bridge takes the hold back (holdForTick).
	if !sess.HoldTickWrites() {
		t.Fatal("the tick could not hold the session again after its answer")
	}
	if err := sess.Send(ringTestOp, []byte{answerNextTickLabel}); err != nil {
		t.Fatal(err)
	}
	wait.Consistently(t, answerQuiet, "the tick's next frame held", func() bool { return conn.writeCount() == answerAnswerWrites })
	sess.ReleaseTickWrites()
	wait.Eventually(t, answerEventually, "the tick's last frame written", func() bool { return conn.writeCount() == answerLastWrites })
	if got, want := payloadBytes(conn.write(answerLastWrites-1)), []byte{answerNextTickLabel}; !bytes.Equal(got, want) {
		t.Fatalf("the tick's last write carried %v, want %v", got, want)
	}
}

/*
================
TestRequestOutsideATickHoldsNothingBack

Without a hold nothing changes: the handler's reply is written as it
always was, and a handler with no reply writes nothing.
================
*/
func TestRequestOutsideATickHoldsNothingBack(t *testing.T) {
	hub, _, conn := batchSession(t)
	hub.Handle(answerTestOp, func(s *Session, _ uint16, payload []byte) {
		if payload[0] != answerQuietLabel {
			_ = s.Send(ringTestOp, payload)
		}
	})
	conn.inbound <- Frame{Opcode: answerTestOp, Payload: []byte{answerReplyLabel}}
	wait.Eventually(t, answerEventually, "the reply written", func() bool { return conn.writeCount() == answerAnswerWrites })
	before := hub.Metrics().FramesIn
	conn.inbound <- Frame{Opcode: answerTestOp, Payload: []byte{answerQuietLabel}}
	wait.Eventually(t, answerEventually, "the quiet request read", func() bool { return hub.Metrics().FramesIn == before+1 })
	wait.Consistently(t, answerQuiet, "a handler with no reply wrote nothing", func() bool { return conn.writeCount() == answerAnswerWrites })
}

//============================================================================
// The stress run
//============================================================================

/*
================
sequenceBytes
================
*/
func sequenceBytes(sequence int) []byte {
	return []byte{byte(sequence >> 8), byte(sequence)}
}

/*
================
playTick

One tick as the session sees it: hold, push the tick's frames, release.
================
*/
func playTick(t *testing.T, sess *Session, tick int) {
	held := sess.HoldTickWrites()
	for push := 0; push < stressPushesPerTick; push++ {
		if err := sess.Send(ringTestOp, sequenceBytes(tick*stressPushesPerTick+push)); err != nil {
			t.Errorf("tick %d push %d: %v", tick, push, err)
		}
	}
	if held {
		sess.ReleaseTickWrites()
	}
}

/*
================
playClient

The client's side: PINGs and commands, turn about, up the connection.
================
*/
func playClient(conn *batchConn) {
	for request := 0; request < stressRequests; request++ {
		frame := Frame{Opcode: answerTestOp, Payload: sequenceBytes(request)}
		if request%2 == 0 {
			frame.Opcode = OpPing
		}
		conn.inbound <- frame
	}
}

/*
================
writtenCounts

The tick frames and the answers (PONGs and command replies) a
connection has been written.
================
*/
func writtenCounts(conn *batchConn) (pushed, answered int) {
	for _, f := range conn.written() {
		switch f.Opcode {
		case ringTestOp:
			pushed++
		case OpPong, answerTestOp:
			answered++
		}
	}
	return pushed, answered
}

/*
================
firstTickFrameOutOfOrder

The first tick frame that did not arrive in the order it was queued:
its sequence number and the one that was due. ok is true when every
tick frame arrived in order.
================
*/
func firstTickFrameOutOfOrder(frames []Frame) (got, due int, ok bool) {
	for _, f := range frames {
		if f.Opcode != ringTestOp {
			continue
		}
		if sequence := int(f.Payload[0])<<8 | int(f.Payload[1]); sequence != due {
			return sequence, due, false
		}
		due++
	}
	return 0, due, true
}

/*
================
TestRequestsRunAgainstATicksPushes

The stress run for the lock order: one goroutine plays the tick (hold,
push, release, over and over), another the client (PINGs and commands
up the connection), on the same session. A lock taken in the wrong
order parks the run and the deadline fails it; every frame must still
arrive once and in the order it was queued. Real time on purpose: the
interleavings are the test.
================
*/
func TestRequestsRunAgainstATicksPushes(t *testing.T) {
	hub, sess, conn := batchSession(t)
	hub.Handle(answerTestOp, func(s *Session, _ uint16, payload []byte) {
		_ = s.Send(answerTestOp, payload)
	})

	var run sync.WaitGroup
	run.Add(2)
	go func() {
		defer run.Done()
		for tick := 0; tick < stressTicks; tick++ {
			playTick(t, sess, tick)
		}
	}()
	go func() {
		defer run.Done()
		playClient(conn)
	}()
	done := make(chan struct{})
	go func() {
		run.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(stressDeadline):
		t.Fatal("the tick's pushes and the client's requests did not finish: a lock is held across another")
	}

	// A request the inbound budget shed has no answer; every other one does.
	wait.Eventually(t, stressDrain, "every frame written", func() bool {
		pushed, answered := writtenCounts(conn)
		shed := int(hub.Metrics().RateLimitedFrames)
		return pushed == stressTicks*stressPushesPerTick && answered == stressRequests-shed
	})
	if got, due, ok := firstTickFrameOutOfOrder(conn.written()); !ok {
		t.Fatalf("tick frame %d arrived where %d was due", got, due)
	}
}
