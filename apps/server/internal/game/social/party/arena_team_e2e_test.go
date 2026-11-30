/*
===========================================================================

arena_team_e2e_test.go - party proposals across Battle Arena teams

The reference server's party target check refuses a target on the other
Battle Arena team (0x2C28) for
the form request and the in-party proposal; team mates party as anywhere
else. The arena's team is the character's event membership (port-only,
#3910).

===========================================================================
*/

package party_test

import (
	"path/filepath"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/party"
)

// The arena layer the test's teams share, and the refusal byte.
const (
	arenaTestLayer     uint32 = 0x2d000001
	arenaOtherTeamCode byte   = 0x28
)

/*
================
setArenaTeam
================
*/
func setArenaTeam(t *testing.T, server e2eServer, name string, team uint8) {
	t.Helper()
	setCharacter(t, server, name, func(c *enterworld.Character) {
		c.EventMembership = &domain.EventMembership{ID: arenaTestLayer, Team: team}
	})
}

/*
================
TestPartyInviteAcrossArenaTeamsIsRefused

A proposer on team 0 inviting a team-1 fighter, or a player with no
team, hears 0x28 and the target sees no prompt; a team mate gets the
prompt, and once partied the in-party proposal to the other team is
refused the same way.
================
*/
func TestPartyInviteAcrossArenaTeamsIsRefused(t *testing.T) {
	server := startPartyServer(t, filepath.Join(t.TempDir(), "authority"), true)
	connA := dialWS(t, server.srv)
	helloWS(t, connA)
	enterWorld(t, connA, e2eNameA)
	connB := dialWS(t, server.srv)
	helloWS(t, connB)
	enterWorld(t, connB, e2eNameB)
	connC := dialWS(t, server.srv)
	helloWS(t, connC)
	enterWorld(t, connC, e2eNameC)

	setArenaTeam(t, server, e2eNameA, 0)
	setArenaTeam(t, server, e2eNameB, 1)
	sendFrame(t, connA, party.OpPartyInviteRequest, inviteFrame(gidB, 0x03))
	expectExactFrame(t, connA, party.OpCreatePartyAck, []byte{2, arenaOtherTeamCode}, "the other team")
	sendFrame(t, connA, party.OpPartyInviteRequest, inviteFrame(gidC, 0x03))
	expectExactFrame(t, connA, party.OpCreatePartyAck, []byte{2, arenaOtherTeamCode}, "a player with no team")
	gameReadyBarrier(t, connB, "the other team saw no prompt")
	if got := server.runtime.Registry().PendingInviteCount(); got != 0 {
		t.Fatalf("pending invites after the team refusals = %d, want 0", got)
	}

	setArenaTeam(t, server, e2eNameC, 0)
	sendFrame(t, connA, party.OpPartyInviteRequest, inviteFrame(gidC, 0x03))
	expectPartyPrompt(t, connC, gidA, "a team mate", 2, 3)

	server.runtime.Registry().TakePendingInvite(e2eDivision, e2eNameC)
	if _, reason := server.runtime.Registry().Form(e2eDivision, party.Member{MemberID: gidA, Name: e2eNameA},
		party.Member{MemberID: gidC, Name: e2eNameC}, 0x03); reason != "" {
		t.Fatal(reason)
	}
	sendFrame(t, connA, party.OpPartyJoinInviteRequest, u32le(gidB))
	expectExactFrame(t, connA, party.OpPartyJoinInviteAck, []byte{2, arenaOtherTeamCode}, "joining the other team")
}
