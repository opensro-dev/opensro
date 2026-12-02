/*
===========================================================================

session_write_wait_test.go - the waits the tick's write window adds

A player's ping display times one PING to its PONG on the gameplay
socket. The PONG queues in order, so a session the tick has pushed to
answers only when the tick releases its writer. These tests pin the two
histograms that put a number on that (tick_write_hold_ms and
pong_wait_ms) on a manual clock: what a wait is measured from, and to.

===========================================================================
*/
package transport

import (
	"testing"
	"time"

	"opensro.online/server/internal/platform/latency"
	"opensro.online/server/internal/testsupport/wait"
)

const (
	waitEventually = 3 * time.Second

	// One hold with a PING read inside it: the hold lasts both spans,
	// the PONG waits the second.
	waitHoldBeforePing = 30 * time.Millisecond
	waitHoldAfterPing  = 100 * time.Millisecond

	// Two PINGs under one hold: the first waits both spans, and its
	// stamp is the one kept.
	waitBetweenPings  = 20 * time.Millisecond
	waitAfterLastPing = 30 * time.Millisecond

	// A PONG held while another write (the WELCOME, behind a gate)
	// leaves: its wait runs through both spans.
	waitBeforeOtherWrite = 40 * time.Millisecond
	waitAfterOtherWrite  = 60 * time.Millisecond

	// A hold a draining close ends.
	waitClosedHold = 8 * time.Millisecond

	waitFirstPingToken  byte = 1
	waitSecondPingToken byte = 2
	waitGameFrameLabel  byte = 9
)

/*
================
ms

A duration in the histograms' unit.
================
*/
func ms(d time.Duration) float64 {
	return float64(d) / float64(time.Millisecond)
}

/*
================
waitSession

A session attached to a batch connection on a manual clock, its WELCOME
written unless the connection is gated.
================
*/
func waitSession(t *testing.T, gated bool) (*Hub, *Session, *batchConn, *manualClock) {
	t.Helper()
	hub, clock := manualClockHub(t, testCfg())
	sess, err := hub.createSession()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { hub.closeSession(sess, nil) })
	conn := &batchConn{fakeConn: newFakeConn(gated)}
	if err := sess.attach(conn, false, 0); err != nil {
		t.Fatal(err)
	}
	if gated {
		// The writer has taken the WELCOME and waits in its write.
		wait.Eventually(t, waitEventually, "the WELCOME's write begun", func() bool { return conn.inFlight.Load() == 1 })
		return hub, sess, conn, clock
	}
	wait.Eventually(t, waitEventually, "WELCOME written", func() bool { return conn.writeCount() == 1 })
	return hub, sess, conn, clock
}

/*
================
samples

How many samples a served histogram holds.
================
*/
func samples(h Histogram) uint64 {
	var total uint64
	for _, n := range h.Buckets {
		total += n
	}
	return total
}

/*
================
pongsIn
================
*/
func pongsIn(frames []Frame) int {
	count := 0
	for _, f := range frames {
		if f.Opcode == OpPong {
			count++
		}
	}
	return count
}

/*
================
pongsAnswered

The PONGs a session has produced so far: written to the connection or
still in its ordered queue behind a hold.
================
*/
func pongsAnswered(sess *Session, conn *fakeConn) int {
	sess.mu.Lock()
	queued := pongsIn(sess.queue)
	sess.mu.Unlock()
	return pongsIn(conn.written()) + queued
}

/*
================
ping

Sends one PING up the connection and returns once the session has read
it and queued its PONG, so the clock can move knowing the read's stamp
is behind it.
================
*/
func ping(t *testing.T, sess *Session, conn *fakeConn, token byte) {
	t.Helper()
	want := pongsAnswered(sess, conn) + 1
	conn.inbound <- Frame{Opcode: OpPing, Payload: []byte{token}}
	wait.Eventually(t, waitEventually, "the PING read and its PONG queued", func() bool {
		return pongsAnswered(sess, conn) == want
	})
}

/*
================
pongWaits

Waits until pong_wait_ms holds want samples, and returns it.
================
*/
func pongWaits(t *testing.T, hub *Hub, want uint64) Histogram {
	t.Helper()
	wait.Eventually(t, waitEventually, "the PONG's wait recorded", func() bool {
		return samples(hub.Metrics().PongWaitMs) == want
	})
	return hub.Metrics().PongWaitMs
}

/*
================
TestPongWaitIsMeasuredFromThePingsReadToItsWrite

Outside a hold a PONG leaves at once: a wait of zero. Under a hold it
leaves at the release: the PING is read waitHoldBeforePing into the
hold, so the hold reads both spans and the PONG's wait the second. A
write without a PONG adds no PONG sample.
================
*/
func TestPongWaitIsMeasuredFromThePingsReadToItsWrite(t *testing.T) {
	hub, sess, conn, clock := waitSession(t, false)

	ping(t, sess, conn.fakeConn, waitFirstPingToken)
	if got := pongWaits(t, hub, 1).MaxMs; got != 0 {
		t.Fatalf("a PONG outside a hold waited %v ms on a clock that did not move", got)
	}

	if !sess.HoldTickWrites() {
		t.Fatal("HoldTickWrites did not begin a hold")
	}
	clock.Advance(waitHoldBeforePing)
	ping(t, sess, conn.fakeConn, waitSecondPingToken)
	clock.Advance(waitHoldAfterPing)
	sess.ReleaseTickWrites()
	waited := pongWaits(t, hub, 2)
	if want := ms(waitHoldAfterPing); waited.MaxMs != want || waited.Buckets[latency.Bucket(want)] != 1 {
		t.Fatalf("pong_wait_ms = max %v ms, buckets %v; want one sample of %v ms", waited.MaxMs, waited.Buckets, want)
	}
	held := hub.Metrics().TickWriteHoldMs
	if want := ms(waitHoldBeforePing + waitHoldAfterPing); samples(held) != 1 || held.MaxMs != want {
		t.Fatalf("tick_write_hold_ms = %d samples, max %v ms; want one hold of %v ms", samples(held), held.MaxMs, want)
	}

	// A write that carries no PONG is no PONG sample.
	writes := conn.writeCount()
	if err := sess.Send(ringTestOp, []byte{waitGameFrameLabel}); err != nil {
		t.Fatal(err)
	}
	wait.Eventually(t, waitEventually, "the game frame written", func() bool { return conn.writeCount() == writes+1 })
	if got := samples(hub.Metrics().PongWaitMs); got != 2 {
		t.Fatalf("a write without a PONG left %d PONG samples, want 2", got)
	}
}

/*
================
TestPongWaitKeepsTheOldestUnansweredPing

Two PINGs read under one hold are answered by one write. It is one
sample, measured from the first PING: the longer wait is the one a
player saw.
================
*/
func TestPongWaitKeepsTheOldestUnansweredPing(t *testing.T) {
	hub, sess, conn, clock := waitSession(t, false)
	if !sess.HoldTickWrites() {
		t.Fatal("HoldTickWrites did not begin a hold")
	}
	ping(t, sess, conn.fakeConn, waitFirstPingToken)
	clock.Advance(waitBetweenPings)
	ping(t, sess, conn.fakeConn, waitSecondPingToken)
	clock.Advance(waitAfterLastPing)
	sess.ReleaseTickWrites()
	waited := pongWaits(t, hub, 1)
	if want := ms(waitBetweenPings + waitAfterLastPing); waited.MaxMs != want {
		t.Fatalf("pong_wait_ms max = %v ms, want %v (measured from the first PING)", waited.MaxMs, want)
	}
}

/*
================
TestPongWaitIgnoresAWriteThatCarriesNoPong

A write that leaves while the PONG is still held (here the WELCOME, kept
back by a gated connection) must not take the PONG's stamp: the PONG's
wait runs on to the write that carries it.
================
*/
func TestPongWaitIgnoresAWriteThatCarriesNoPong(t *testing.T) {
	hub, sess, conn, clock := waitSession(t, true)
	if !sess.HoldTickWrites() {
		t.Fatal("HoldTickWrites did not begin a hold")
	}
	ping(t, sess, conn.fakeConn, waitFirstPingToken)
	clock.Advance(waitBeforeOtherWrite)
	conn.openGate()
	wait.Eventually(t, waitEventually, "the WELCOME written", func() bool { return conn.writeCount() == 1 })
	if got := samples(hub.Metrics().PongWaitMs); got != 0 {
		t.Fatalf("the WELCOME's write recorded %d PONG waits while the PONG is still held", got)
	}
	clock.Advance(waitAfterOtherWrite)
	sess.ReleaseTickWrites()
	waited := pongWaits(t, hub, 1)
	if want := ms(waitBeforeOtherWrite + waitAfterOtherWrite); waited.MaxMs != want {
		t.Fatalf("pong_wait_ms max = %v ms, want %v (both sides of the WELCOME's write)", waited.MaxMs, want)
	}
}

/*
================
TestTickWriteHoldIsRecordedOncePerHold

Releasing a session that is not held records nothing, and a close that
ends a hold records it as any release does.
================
*/
func TestTickWriteHoldIsRecordedOncePerHold(t *testing.T) {
	hub, sess, _, clock := waitSession(t, false)
	sess.ReleaseTickWrites()
	if got := samples(hub.Metrics().TickWriteHoldMs); got != 0 {
		t.Fatalf("releasing an unheld session recorded %d holds", got)
	}
	if !sess.HoldTickWrites() {
		t.Fatal("HoldTickWrites did not begin a hold")
	}
	clock.Advance(waitClosedHold)
	sess.CloseWhenDrained(ByeReasonShutdown)
	sess.ReleaseTickWrites()
	held := hub.Metrics().TickWriteHoldMs
	if want := ms(waitClosedHold); samples(held) != 1 || held.MaxMs != want {
		t.Fatalf("tick_write_hold_ms = %d samples, max %v ms; want one hold of %v ms", samples(held), held.MaxMs, want)
	}
}
