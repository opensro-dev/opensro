/*
===========================================================================

requestop_hold_test.go - a slow request hold names its opcode

#4587: the live shard reported sixteen requestOp publication holds up to
573 ms, none of which said which request kept the gate. The request
adapter now reports a slow hold a second time, under its opcode.

===========================================================================
*/
package action

import (
	"fmt"
	"sync"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestSlowRequestHoldNamesItsOpcode

A request whose work outlasts the slow threshold under the gate is
reported under "requestOp.0x<opcode>" with the time it held; a fast
request reports no opcode row.
================
*/
func TestSlowRequestHoldNamesItsOpcode(t *testing.T) {
	h := newPublicationHarness(t, false, 50)
	conn, welcome := h.connect(t, nil)
	h.enter(t, conn)
	session, ok := h.server.Hub.Session(welcome.SessionID)
	if !ok {
		t.Fatal("session not found")
	}
	h.ready(t, conn)
	var mu sync.Mutex
	holds := map[string]time.Duration{}
	h.rt.PublicationHold = func(label string, elapsed time.Duration) {
		mu.Lock()
		holds[label] = elapsed
		mu.Unlock()
	}
	label := fmt.Sprintf(requestOpHoldLabel, wire.OpTargetInteract)
	reported := func() (time.Duration, bool) {
		mu.Lock()
		defer mu.Unlock()
		elapsed, found := holds[label]
		return elapsed, found
	}
	work := time.Duration(0)
	handler := h.rt.hubHandler(h.server.Hub, func(string, *enterworld.Character, []byte) OpResult {
		h.clock.Advance(work)
		return OpResult{}
	})

	handler(session, wire.OpTargetInteract, nil)
	if elapsed, found := reported(); found {
		t.Fatalf("a fast request reported %s under %s", elapsed, label)
	}

	work = simulation.SlowHookThreshold + 50*time.Millisecond
	handler(session, wire.OpTargetInteract, nil)
	elapsed, found := reported()
	if !found || elapsed != work {
		t.Fatalf("slow request: %s reported=%v elapsed=%s, want %s", label, found, elapsed, work)
	}
}
