/*
===========================================================================

e2e_invite_busy_test.go - an academy invite to a busy target

The reference server's academy invite asks the target's busy byte (a
Battle Arena flag take or placement of theirs) and answers 0x6806; the
v1.150 client reads the refusal's low byte from 0xB6B1.

===========================================================================
*/
package mentor_test

import (
	"bytes"
	"path/filepath"
	"sync/atomic"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/mentor"
)

/*
================
TestMentorInviteRefusesABusyTarget

A master's invite to a busy student answers the master {2, 0x06} on
0xB6B1 and parks no proposal; once the student is free the same invite
prompts them.
================
*/
func TestMentorInviteRefusesABusyTarget(t *testing.T) {
	t.Parallel()
	dir := filepath.Join(t.TempDir(), "authority")
	race := func() *int64 { v := enterworld.RaceChina; return &v }
	gender := func() *int64 { v := enterworld.GenderMale; return &v }
	seeds := []*enterworld.Character{
		{Name: campE2ENameM, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender(), Level: campLevel(60)},
		{Name: campE2ENameS, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender(), Level: campLevel(20)},
	}
	server := startCampServer(t, dir, seeds)
	master := campE2ECharacter(t, server.authority, campE2ENameM)
	stud := campE2ECharacter(t, server.authority, campE2ENameS)
	var busy atomic.Bool
	busy.Store(true)
	server.mentorInv.TargetBusy = func(_ string, target *enterworld.Character) bool {
		return busy.Load() && target.Name == campE2ENameS
	}

	connM := campDialWS(t, server.srv)
	campHelloWS(t, connM)
	campEnterWorld(t, connM, campE2ENameM)
	connS := campDialWS(t, server.srv)
	campHelloWS(t, connS)
	campEnterWorld(t, connS, campE2ENameS)
	campOpenCamp(t, connM, server.authority, master, 60)

	campSendFrame(t, connM, mentor.OpTCInviteRequest, campU32(enterworld.ObjectIDForCharacter(stud)))
	if got := campExpectFrame(t, connM, mentor.OpTCInviteResponse, "busy target refusal"); !bytes.Equal(got, []byte{2, 0x06}) {
		t.Fatalf("0xB6B1 = % X, want [02 06]", got)
	}
	if got := server.mentorInv.PendingInviteCount(); got != 0 {
		t.Fatalf("a busy target's invite parked %d proposal(s)", got)
	}
	campRoundTrip(t, connS, "the busy target heard nothing")

	busy.Store(false)
	campSendFrame(t, connM, mentor.OpTCInviteRequest, campU32(enterworld.ObjectIDForCharacter(stud)))
	if got, want := campExpectFrame(t, connS, mentor.OpInvitationProposal, "free target's prompt"), campPromptOracle(enterworld.ObjectIDForCharacter(master), campE2ENameM); !bytes.Equal(got, want) {
		t.Fatalf("0x3393 prompt = % X, want % X", got, want)
	}
}
