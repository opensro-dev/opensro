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

/*
================
waitSession

A session attached to a batch connection on a manual clock, its WELCOME
written.
================
*/
func waitSession(t *testing.T) (*Hub, *Session, *batchConn, *manualClock) {
	t.Helper()
	hub, clock := manualClockHub(t, testCfg())
	sess, err := hub.createSession()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { hub.closeSession(sess, nil) })
	conn := &batchConn{fakeConn: newFakeConn(false)}
	if err := sess.attach(conn, false, 0); err != nil {
		t.Fatal(err)
	}
	wait.Eventually(t, 3*time.Second, "WELCOME written", func() bool { return conn.writeCount() == 1 })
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
pongsAnswered

The PONGs a session has produced so far: written to the connection or
still in its ordered queue behind a hold.
================
*/
func pongsAnswered(sess *Session, conn *fakeConn) int {
	count := 0
	for _, f := range conn.written() {
		if f.Opcode == OpPong {
			count++
		}
	}
	sess.mu.Lock()
	defer sess.mu.Unlock()
	for _, f := range sess.queue {
		if f.Opcode == OpPong {
			count++
		}
	}
	return count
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
	wait.Eventually(t, 3*time.Second, "the PING read and its PONG queued", func() bool {
		return pongsAnswered(sess, conn) == want
	})
}

/*
================
TestPongWaitIsMeasuredFromThePingsReadToItsWrite

Outside a hold a PONG leaves at once: a wait of zero. Under a hold it
leaves at the release: the PING is read 30 ms into a 130 ms hold, so the
hold reads 130 ms and the PONG's wait 100 ms. A write without a PONG
adds no PONG sample.
================
*/
func TestPongWaitIsMeasuredFromThePingsReadToItsWrite(t *testing.T) {
	hub, sess, conn, clock := waitSession(t)

	ping(t, sess, conn.fakeConn, 1)
	wait.Eventually(t, 3*time.Second, "the free PONG's wait recorded", func() bool {
		return samples(hub.Metrics().PongWaitMs) == 1
	})
	if got := hub.Metrics().PongWaitMs.MaxMs; got != 0 {
		t.Fatalf("a PONG outside a hold waited %v ms on a clock that did not move", got)
	}

	if !sess.HoldTickWrites() {
		t.Fatal("HoldTickWrites did not begin a hold")
	}
	clock.Advance(30 * time.Millisecond)
	ping(t, sess, conn.fakeConn, 2)
	clock.Advance(100 * time.Millisecond)
	sess.ReleaseTickWrites()
	wait.Eventually(t, 3*time.Second, "the held PONG's wait recorded", func() bool {
		return samples(hub.Metrics().PongWaitMs) == 2
	})
	metrics := hub.Metrics()
	if got := metrics.PongWaitMs.MaxMs; got != 100 {
		t.Fatalf("pong_wait_ms max = %v, want 100 (read 30 ms into a 130 ms hold)", got)
	}
	if got := metrics.PongWaitMs.Buckets[latency.Bucket(100)]; got != 1 {
		t.Fatalf("pong_wait_ms holds %d samples in the 100 ms bucket, want 1: %+v", got, metrics.PongWaitMs.Buckets)
	}
	if samples(metrics.TickWriteHoldMs) != 1 || metrics.TickWriteHoldMs.MaxMs != 130 {
		t.Fatalf("tick_write_hold_ms = %d samples, max %v ms; want one hold of 130 ms", samples(metrics.TickWriteHoldMs), metrics.TickWriteHoldMs.MaxMs)
	}

	// A write that carries no PONG is no PONG sample.
	writes := conn.writeCount()
	if err := sess.Send(ringTestOp, []byte{9}); err != nil {
		t.Fatal(err)
	}
	wait.Eventually(t, 3*time.Second, "the game frame written", func() bool { return conn.writeCount() == writes+1 })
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
	hub, sess, conn, clock := waitSession(t)
	if !sess.HoldTickWrites() {
		t.Fatal("HoldTickWrites did not begin a hold")
	}
	ping(t, sess, conn.fakeConn, 1)
	clock.Advance(20 * time.Millisecond)
	ping(t, sess, conn.fakeConn, 2)
	clock.Advance(30 * time.Millisecond)
	sess.ReleaseTickWrites()
	wait.Eventually(t, 3*time.Second, "the PONGs' wait recorded", func() bool {
		return samples(hub.Metrics().PongWaitMs) != 0
	})
	metrics := hub.Metrics()
	if samples(metrics.PongWaitMs) != 1 || metrics.PongWaitMs.MaxMs != 50 {
		t.Fatalf("pong_wait_ms = %d samples, max %v ms; want one of 50 ms", samples(metrics.PongWaitMs), metrics.PongWaitMs.MaxMs)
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
	hub, sess, _, clock := waitSession(t)
	sess.ReleaseTickWrites()
	if got := samples(hub.Metrics().TickWriteHoldMs); got != 0 {
		t.Fatalf("releasing an unheld session recorded %d holds", got)
	}
	if !sess.HoldTickWrites() {
		t.Fatal("HoldTickWrites did not begin a hold")
	}
	clock.Advance(8 * time.Millisecond)
	sess.CloseWhenDrained(ByeReasonShutdown)
	sess.ReleaseTickWrites()
	metrics := hub.Metrics()
	if samples(metrics.TickWriteHoldMs) != 1 || metrics.TickWriteHoldMs.MaxMs != 8 {
		t.Fatalf("tick_write_hold_ms = %d samples, max %v ms; want one hold of 8 ms", samples(metrics.TickWriteHoldMs), metrics.TickWriteHoldMs.MaxMs)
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
	hub, clock := manualClockHub(t, testCfg())
	sess, err := hub.createSession()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { hub.closeSession(sess, nil) })
	conn := &batchConn{fakeConn: newFakeConn(true)}
	if err := sess.attach(conn, false, 0); err != nil {
		t.Fatal(err)
	}
	// The writer has taken the WELCOME and waits in its write.
	wait.Eventually(t, 3*time.Second, "the WELCOME's write begun", func() bool { return conn.inFlight.Load() == 1 })
	if !sess.HoldTickWrites() {
		t.Fatal("HoldTickWrites did not begin a hold")
	}
	ping(t, sess, conn.fakeConn, 1)
	clock.Advance(40 * time.Millisecond)
	conn.openGate()
	wait.Eventually(t, 3*time.Second, "the WELCOME written", func() bool { return conn.writeCount() == 1 })
	if got := samples(hub.Metrics().PongWaitMs); got != 0 {
		t.Fatalf("the WELCOME's write recorded %d PONG waits while the PONG is still held", got)
	}
	clock.Advance(60 * time.Millisecond)
	sess.ReleaseTickWrites()
	wait.Eventually(t, 3*time.Second, "the PONG's wait recorded", func() bool {
		return samples(hub.Metrics().PongWaitMs) == 1
	})
	if got := hub.Metrics().PongWaitMs.MaxMs; got != 100 {
		t.Fatalf("pong_wait_ms max = %v, want 100 (40 ms before the WELCOME's write, 60 ms after)", got)
	}
}
