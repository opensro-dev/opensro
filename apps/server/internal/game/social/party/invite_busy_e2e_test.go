/*
===========================================================================

invite_busy_e2e_test.go - a busy player cannot be proposed a party

The reference server's party target check refuses a target held busy (a
Battle Arena flag take or placement of theirs) with 0x2C06, right after
the hit range and before any prompt exists.

===========================================================================
*/

package party_test

import (
	"path/filepath"
	"sync/atomic"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/party"
)

/*
================
TestPartyInviteRefusesABusyTarget

While B is busy A's proposal answers {2, 6} and B sees no prompt; once
B is free the proposal lands.
================
*/
func TestPartyInviteRefusesABusyTarget(t *testing.T) {
	first := startPartyServer(t, filepath.Join(t.TempDir(), "authority"), true)
	var busy atomic.Bool
	busy.Store(true)
	first.runtime.TargetBusy = func(_ string, target *enterworld.Character) bool {
		return busy.Load() && target.Name == e2eNameB
	}
	connA := dialWS(t, first.srv)
	helloWS(t, connA)
	enterWorld(t, connA, e2eNameA)
	connB := dialWS(t, first.srv)
	helloWS(t, connB)
	enterWorld(t, connB, e2eNameB)

	sendFrame(t, connA, party.OpPartyInviteRequest, inviteFrame(gidB, 0x03))
	expectExactFrame(t, connA, party.OpCreatePartyAck, []byte{2, 6}, "a busy target")
	gameReadyBarrier(t, connB, "the busy B saw no prompt")
	if got := first.runtime.Registry().PendingInviteCount(); got != 0 {
		t.Fatalf("pending invites after the busy refusal = %d, want 0", got)
	}

	busy.Store(false)
	sendFrame(t, connA, party.OpPartyInviteRequest, inviteFrame(gidB, 0x03))
	expectPartyPrompt(t, connB, gidA, "a free target", 2, 3)
}
