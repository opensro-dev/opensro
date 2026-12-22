/*
===========================================================================
cast_retirement_test.go - observe server action windows independently of packets.
===========================================================================
*/
package action

import (
	"encoding/binary"
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

const cancelledCastMode = 2

/*
================
normalCastToken

These single-caster fixtures have at most one natural action bracket.
================
*/
func normalCastToken(t *testing.T, rt *Runtime) uint32 {
	t.Helper()
	rt.pendingSkillFinalizesMu.Lock()
	defer rt.pendingSkillFinalizesMu.Unlock()
	var token uint32
	for _, pending := range rt.pendingSkillFinalizes {
		if !pending.normalEnd {
			continue
		}
		if token != 0 {
			t.Fatal("overlapping normal cast brackets")
		}
		token = binary.LittleEndian.Uint32(pending.frame.Payload[2:])
		if token == 0 {
			t.Fatal("cast bracket has no token")
		}
	}
	return token
}

/*
================
tickNaturalCast

Observe retirement even if a queued press replaces the action on the same tick.
Protocol 34 reserves mode 2 for an interrupted ordinary cast.
================
*/
func tickNaturalCast(t *testing.T, rt *Runtime, now int64, token uint32) ([]simulation.DivisionFrames, bool) {
	t.Helper()
	before := normalCastToken(t, rt)
	routed := rt.TickHook()(now)
	if hasSkillEffectModeForToken(routed, cancelledCastMode, token) {
		t.Fatalf("ordinary cast %d cancelled at %d", token, now)
	}
	return routed, before == token && normalCastToken(t, rt) != token
}

/*
================
requireNaturalEnd

An explicit drain must retire the original bracket without cancelling it.
================
*/
func requireNaturalEnd(t *testing.T, rt *Runtime, due int64) {
	t.Helper()
	token := normalCastToken(t, rt)
	if token == 0 {
		t.Fatal("missing natural cast bracket")
	}
	if got := rt.drainSkillFinalizes(due); hasSkillEffectModeForToken(got, cancelledCastMode, token) {
		t.Fatalf("normal end sent a cancellation for %d", token)
	}
	if normalCastToken(t, rt) != 0 {
		t.Fatalf("cast %d still pending at %d", token, due)
	}
}
