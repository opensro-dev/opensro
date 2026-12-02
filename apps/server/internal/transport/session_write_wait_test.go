/*
===========================================================================

session_write_wait_test.go - the waits a session's output can meet

A player's ping display times one PING to its PONG on the gameplay
socket. Two histograms put a number on the server's share of it:
pong_wait_ms, from a PING's read to the write that carried its PONG,
and tick_write_hold_ms, how long the tick's write window kept a
session's writer held.

These tests pin what each histogram is measured from, and to, on a
manual clock and a connection that completes one write at a time. The
PONG is made to wait by a write in flight when its PING is read, which
holds whether or not the tick's hold also delays it: whether a PING
inside a hold waits for the tick is the write window's rule
(session_write.go), not the histograms'.

===========================================================================
*/
package transport

import (
	"sync"
	"testing"
	"time"

	"opensro.online/server/internal/platform/latency"
	"opensro.online/server/internal/testsupport/wait"
)

const (
	waitEventually = 3 * time.Second

	// A PONG queued behind a write in flight: its wait runs through
	// both spans, before and after that write completes.
	waitBeforeOtherWrite = 40 * time.Millisecond
	waitAfterOtherWrite  = 60 * time.Millisecond

	// Two PINGs behind one write in flight: the first waits both spans,
	// and its stamp is the one kept.
	waitBetweenPings  = 20 * time.Millisecond
	waitAfterLastPing = 30 * time.Millisecond

	// A hold a draining close ends.
	waitClosedHold = 8 * time.Millisecond

	waitFirstPingToken  byte = 1
	waitSecondPingToken byte = 2
	waitGameFrameLabel  byte = 9

	// stepConnBacklog is more writes than any test here lets through.
	stepConnBacklog = 16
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
stepConn

A batch connection that completes one transport write per let: a write
waits in flight until the test lets it through, as a socket whose peer
is slow to read holds a write. flight is the frames of the write that
waits, so a test can see a frame the writer has taken.
================
*/
type stepConn struct {
	*batchConn
	lets     chan struct{}
	flightMu sync.Mutex
	flight   []Frame
}

/*
================
stepConn.setFlight
================
*/
func (c *stepConn) setFlight(frames []Frame) {
	c.flightMu.Lock()
	c.flight = frames
	c.flightMu.Unlock()
}

/*
================
stepConn.inFlight

The frames of the write waiting for its let.
================
*/
func (c *stepConn) inFlight() []Frame {
	c.flightMu.Lock()
	defer c.flightMu.Unlock()
	return append([]Frame(nil), c.flight...)
}

/*
================
stepConn.WriteFrames
================
*/
func (c *stepConn) WriteFrames(frames []Frame) error {
	c.setFlight(frames)
	select {
	case <-c.lets:
	case <-c.closed:
		return nil
	}
	c.setFlight(nil)
	return c.batchConn.WriteFrames(frames)
}

/*
================
stepConn.WriteFrame
================
*/
func (c *stepConn) WriteFrame(fr Frame) error {
	return c.WriteFrames([]Frame{fr})
}

/*
================
stepConn.let

Lets one write through and waits until the connection has recorded it.
================
*/
func (c *stepConn) let(t *testing.T) {
	t.Helper()
	want := c.writeCount() + 1
	c.lets <- struct{}{}
	wait.Eventually(t, waitEventually, "the let write recorded", func() bool { return c.writeCount() == want })
}

/*
================
waitSession

A session on a manual clock, attached to a connection whose WELCOME is
still in flight: the writer has taken it and waits for the test's let.
================
*/
func waitSession(t *testing.T) (*Hub, *Session, *stepConn, *manualClock) {
	t.Helper()
	hub, clock := manualClockHub(t, testCfg())
	sess, err := hub.createSession()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { hub.closeSession(sess, nil) })
	conn := &stepConn{batchConn: &batchConn{fakeConn: newFakeConn(false)}, lets: make(chan struct{}, stepConnBacklog)}
	if err := sess.attach(conn, false, 0); err != nil {
		t.Fatal(err)
	}
	wait.Eventually(t, waitEventually, "the WELCOME taken by the writer", func() bool { return len(conn.inFlight()) == 1 })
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

The PONGs a session has produced so far: written to the connection, in
the write waiting for its let, or still in its ordered queue. A PONG
between two of those places for an instant is missed for that instant,
never counted twice.
================
*/
func pongsAnswered(sess *Session, conn *stepConn) int {
	sess.mu.Lock()
	queued := pongsIn(sess.queue)
	sess.mu.Unlock()
	return pongsIn(conn.written()) + pongsIn(conn.inFlight()) + queued
}

/*
================
ping

Sends one PING up the connection and returns once the session has read
it and queued its PONG, so the clock can move knowing the read's stamp
is behind it.
================
*/
func ping(t *testing.T, sess *Session, conn *stepConn, token byte) {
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

A PING is read while another write (the WELCOME) is in flight. That
write's completion is not the PONG's: the stamp stays, and the wait runs
on through both spans to the write that carries the PONG. A later write
without a PONG adds no sample.
================
*/
func TestPongWaitIsMeasuredFromThePingsReadToItsWrite(t *testing.T) {
	hub, sess, conn, clock := waitSession(t)
	ping(t, sess, conn, waitFirstPingToken)
	clock.Advance(waitBeforeOtherWrite)
	conn.let(t)
	if got := samples(hub.Metrics().PongWaitMs); got != 0 {
		t.Fatalf("the WELCOME's write recorded %d PONG waits while the PONG is still to be written", got)
	}
	clock.Advance(waitAfterOtherWrite)
	conn.let(t)
	waited := pongWaits(t, hub, 1)
	if want := ms(waitBeforeOtherWrite + waitAfterOtherWrite); waited.MaxMs != want || waited.Buckets[latency.Bucket(want)] != 1 {
		t.Fatalf("pong_wait_ms = max %v ms, buckets %v; want one sample of %v ms", waited.MaxMs, waited.Buckets, want)
	}

	// A write that carries no PONG is no PONG sample.
	if err := sess.Send(ringTestOp, []byte{waitGameFrameLabel}); err != nil {
		t.Fatal(err)
	}
	conn.let(t)
	if got := samples(hub.Metrics().PongWaitMs); got != 1 {
		t.Fatalf("a write without a PONG left %d PONG samples, want 1", got)
	}
}

/*
================
TestPongWaitKeepsTheOldestUnansweredPing

Two PINGs read behind one write in flight are answered by one write.
It is one sample, measured from the first PING: the longer wait is the
one a player saw.
================
*/
func TestPongWaitKeepsTheOldestUnansweredPing(t *testing.T) {
	hub, sess, conn, clock := waitSession(t)
	ping(t, sess, conn, waitFirstPingToken)
	clock.Advance(waitBetweenPings)
	ping(t, sess, conn, waitSecondPingToken)
	clock.Advance(waitAfterLastPing)
	conn.let(t)
	conn.let(t)
	waited := pongWaits(t, hub, 1)
	if want := ms(waitBetweenPings + waitAfterLastPing); waited.MaxMs != want {
		t.Fatalf("pong_wait_ms max = %v ms, want %v (measured from the first PING)", waited.MaxMs, want)
	}
	if got := pongsIn(conn.written()); got != 2 {
		t.Fatalf("%d PONGs written, want both", got)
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
	hub, sess, conn, clock := waitSession(t)
	conn.let(t)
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
