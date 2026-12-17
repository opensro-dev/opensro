/*
===========================================================================

invitation_expiry_e2e_test.go - expiration of form and join invitations

===========================================================================
*/
package party_test

import (
	"fmt"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/social/party"
)

/*
================
TestPartyInvitationExpirationOverWire
================
*/
func TestPartyInvitationExpirationOverWire(t *testing.T) {
	for _, kind := range []party.PendingInviteKind{party.PendingInviteForm, party.PendingInviteJoin} {
		t.Run(fmt.Sprint(kind), func(t *testing.T) {
			server := startPartyServer(t, filepath.Join(t.TempDir(), "authority"), true)
			a := dialWS(t, server.srv)
			helloWS(t, a)
			enterWorld(t, a, e2eNameA)
			b := dialWS(t, server.srv)
			helloWS(t, b)
			enterWorld(t, b, e2eNameB)
			server.runtime.Registry().SetPendingInviteAt(e2eDivision, e2eNameB, party.PendingInvite{Kind: kind, InviterName: e2eNameA}, 1000)
			server.runtime.ExpireInvitations(31000)
			gameReadyBarrier(t, a, "not expired at equality")
			gameReadyBarrier(t, b, "prompt remains at equality")
			server.runtime.ExpireInvitations(31001)
			ack := party.OpCreatePartyAck
			if kind == party.PendingInviteJoin {
				ack = party.OpPartyJoinInviteAck
			}
			expectExactFrame(t, a, ack, []byte{2, 16}, "proposer timeout")
			expectExactFrame(t, b, party.OpPartyJoinAck, []byte{2, 16}, "invitee prompt retirement")
			sendFrame(t, b, party.OpInvitationProposal, consentFrame(1))
			gameReadyBarrier(t, b, "late acceptance cannot form a party")
			server.runtime.ExpireInvitations(32000)
			gameReadyBarrier(t, a, "no repeated timeout")
			if server.runtime.Registry().Count() != 0 || server.runtime.Registry().PendingInviteCount() != 0 {
				t.Fatal("expired invitation retained authority")
			}
		})
	}
}
