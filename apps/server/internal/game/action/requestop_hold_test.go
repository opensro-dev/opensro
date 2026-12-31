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
	reported := func(key string) (time.Duration, bool) {
		mu.Lock()
		defer mu.Unlock()
		elapsed, found := holds[key]
		return elapsed, found
	}
	work := time.Duration(0)
	handler := h.rt.hubHandler(h.server.Hub, func(string, *enterworld.Character, []byte) OpResult {
		h.clock.Advance(work)
		return OpResult{}
	})

	pickup := wire.TargetInteract{Gid: 42}.Encode()
	handler(session, wire.OpTargetInteract, pickup)
	if elapsed, found := reported(label); found {
		t.Fatalf("a fast request reported %s under %s", elapsed, label)
	}
	if _, found := reported(label + ".pickup"); found {
		t.Fatal("a fast pickup reported a family hold")
	}

	work = simulation.SlowHookThreshold + 50*time.Millisecond
	handler(session, wire.OpTargetInteract, pickup)
	elapsed, found := reported(label)
	if !found || elapsed != work {
		t.Fatalf("slow request: %s reported=%v elapsed=%s, want %s", label, found, elapsed, work)
	}
	if elapsed, found := reported(label + ".pickup"); !found || elapsed != work {
		t.Fatalf("pickup reported=%v elapsed=%s, want %s", found, elapsed, work)
	}
}

/*
================
TestSlowTargetHoldFamilies

The same action with another id must reuse the same metric key.
================
*/
func TestSlowTargetHoldFamilies(t *testing.T) {
	const target = 42
	for _, entry := range []struct {
		payload []byte
		want    string
	}{
		{nil, "unknown"},
		{[]byte{0xff}, "unknown"},
		{wire.TargetInteract{Cancel: true}.Encode(), "cancel"},
		{wire.BasicAttackEngage{TargetGid: target}.Encode(), "attack"},
		{wire.TargetInteract{Gid: target}.Encode(), "pickup"},
		{wire.TargetInteract{Gid: target + 1}.Encode(), "pickup"},
		{wire.FollowTarget{TargetGid: target}.Encode(), "follow"},
		{wire.SkillAction{ActionId: target}.Encode(), "skill"},
		{wire.FortressStructureInteract{TargetGid: target}.Encode(), "structure"},
		{wire.CancelActiveEffectRequest{EffectID: target}.Encode(), "cancelEffect"},
	} {
		if got := targetHoldFamily(wire.ClassifyTargetActionLane(entry.payload)); got != entry.want {
			t.Errorf("request %x reported as %q, want %q", entry.payload, got, entry.want)
		}
	}
}
