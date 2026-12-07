/*
===========================================================================

e2e_invite_reach_test.go - the academy invitation's reach test and
current-level class places over the real transport

The 0x76B1 invitation finds its target through the hit-range reach
test (600, the same plane, the sectors the same or neighbouring) and
classes the target by its CURRENT level: below 0x28 an apprentice
place (5 per camp), 0x28..0x3b an assistant place (2 per camp), at
0x3c no invitation at all.

===========================================================================
*/
package mentor_test

import (
	"bytes"
	"path/filepath"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/mentor"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

// campDrainFrames reads until the barrier PONG returns, discarding the
// game frames queued ahead of it (campRoundTrip's ordering argument,
// but tolerant of the frames it passes).
func campDrainFrames(t *testing.T, c *websocket.Conn, what string) {
	t.Helper()
	marker := []byte("drain")
	campSendFrame(t, c, transport.OpPing, marker)
	c.SetReadDeadline(time.Now().Add(5 * time.Second))
	for {
		_, data, err := c.ReadMessage()
		if err != nil {
			t.Fatalf("%s: barrier PONG never arrived: %v", what, err)
		}
		f, err := transport.DecodeFrame(data)
		if err != nil {
			t.Fatalf("%s: decoding ws frame: %v", what, err)
		}
		if f.Opcode == transport.OpPong && bytes.Equal(f.Payload, marker) {
			return
		}
	}
}

// campMemberOf reads the camp's stored roster and returns one member's
// row (the class the admission committed, and the level it recorded).
func campMemberOf(t *testing.T, server campE2EServer, campID, charID int64) enterworld.TrainingCampMemberRecord {
	t.Helper()
	_, members, ok := server.authority.TrainingCamps().Camp(campE2EDivision, campID)
	if !ok {
		t.Fatalf("camp %d resolves to no stored row", campID)
	}
	for _, member := range members {
		if member.CharID == charID {
			return member
		}
	}
	t.Fatalf("character %d is not a member of camp %d (%d member(s))", charID, campID, len(members))
	return enterworld.TrainingCampMemberRecord{}
}

// TestMentorInviteReachEndToEndOverWire pins the reach test: a target
// over 600 away in the same sector, a target in a neighbouring sector
// but still over 600 away, and a target on the dungeon plane all
// refuse silently; a target within 600 - including just across a
// sector seam - gets the prompt and joins on accept.
func TestMentorInviteReachEndToEndOverWire(t *testing.T) {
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
	gidM := enterworld.ObjectIDForCharacter(master)
	gidS := enterworld.ObjectIDForCharacter(stud)

	connM := campDialWS(t, server.srv)
	campHelloWS(t, connM)
	campEnterWorld(t, connM, campE2ENameM)
	connS := campDialWS(t, server.srv)
	campHelloWS(t, connS)
	campEnterWorld(t, connS, campE2ENameS)
	campOpenCamp(t, connM, server.authority, master, 60)

	// The master stands at the fixture pose (sector 0x6A48, 900/900).
	// The student over 600 away INSIDE the same sector refuses.
	server.poses[campE2ENameS] = simulation.Spawn{RegionID: 0x6A48, X: 100, Z: 100}
	campSendFrame(t, connM, mentor.OpTCInviteRequest, campU32(gidS))
	campElicitGuildRefusal(t, connM, "far same-sector invite elicitation")
	if got := server.mentorInv.PendingInviteCount(); got != 0 {
		t.Fatalf("a same-sector invite past the reach parked %d proposal(s)", got)
	}
	// A neighbouring sector still refuses while the distance is over 600.
	server.poses[campE2ENameS] = simulation.Spawn{RegionID: 0x6A49, X: 100, Z: 900}
	campSendFrame(t, connM, mentor.OpTCInviteRequest, campU32(gidS))
	campElicitGuildRefusal(t, connM, "far neighbouring-sector invite elicitation")
	if got := server.mentorInv.PendingInviteCount(); got != 0 {
		t.Fatalf("a neighbouring-sector invite past the reach parked %d proposal(s)", got)
	}
	// The dungeon plane refuses at any distance (no shared plane).
	server.poses[campE2ENameS] = simulation.Spawn{RegionID: 0x8001, X: 900, Z: 900}
	campSendFrame(t, connM, mentor.OpTCInviteRequest, campU32(gidS))
	campElicitGuildRefusal(t, connM, "dungeon-plane invite elicitation")
	if got := server.mentorInv.PendingInviteCount(); got != 0 {
		t.Fatalf("a dungeon-plane invite parked %d proposal(s)", got)
	}

	// Side by side again: the prompt lands, and the refuse is the
	// pinned pair with the master's rejection notice.
	delete(server.poses, campE2ENameS)
	campSendFrame(t, connM, mentor.OpTCInviteRequest, campU32(gidS))
	if got, want := campExpectFrame(t, connS, mentor.OpInvitationProposal, "S's in-reach prompt"), campPromptOracle(gidM, campE2ENameM); !bytes.Equal(got, want) {
		t.Fatalf("0x3393 prompt = % X, want % X", got, want)
	}
	campSendFrame(t, connS, mentor.OpInvitationProposal, []byte{0x02, 0x00})
	if got, want := campExpectFrame(t, connM, mentor.OpTCStatus, "M's rejection notice"), []byte{0x0A, 0x02, 0x11}; !bytes.Equal(got, want) {
		t.Fatalf("0x3AC5 rejection notice = % X, want % X", got, want)
	}

	// Just across the sector seam, well within 600: the prompt lands
	// and the accept commits the apprentice row.
	server.poses[campE2ENameM] = simulation.Spawn{RegionID: 0x6A48, X: 1850, Z: 900}
	server.poses[campE2ENameS] = simulation.Spawn{RegionID: 0x6A49, X: 60, Z: 900}
	campSendFrame(t, connM, mentor.OpTCInviteRequest, campU32(gidS))
	campExpectFrame(t, connS, mentor.OpInvitationProposal, "S's cross-seam prompt")
	campSendFrame(t, connS, mentor.OpInvitationProposal, []byte{0x01, 0x01})
	roster := []campE2EMember{
		{gid: gidM, name: campE2ENameM, kind: mentor.MemberKindMaster, level: 60},
		{gid: gidS, name: campE2ENameS, kind: mentor.MemberKindStudent, level: 20},
	}
	if got, want := campExpectFrame(t, connS, mentor.OpTCStatus, "the joiner's seed"), campSeedOracle(gidS, roster); !bytes.Equal(got, want) {
		t.Fatalf("joiner's 0x3AC5 seed = % X, want % X", got, want)
	}
	if got, want := campExpectFrame(t, connM, mentor.OpTCStatus, "the master's join row"), campJoinOracle(roster[1]); !bytes.Equal(got, want) {
		t.Fatalf("master's 0x3AC5 join row = % X, want % X", got, want)
	}
}

// TestMentorInviteClassesEndToEndOverWire pins the class places: 41
// and 45 join as ASSISTANTS (kind 1, byte-asserted on the seed), the
// third assistant-level target refuses once both assistant places are
// taken while apprentice places stay open, and a target at 39 whose
// watermark reads 45 classes as an apprentice by its CURRENT level.
func TestMentorInviteClassesEndToEndOverWire(t *testing.T) {
	t.Parallel()
	dir := filepath.Join(t.TempDir(), "authority")

	race := func() *int64 { v := enterworld.RaceChina; return &v }
	gender := func() *int64 { v := enterworld.GenderMale; return &v }
	seeds := []*enterworld.Character{
		{Name: campE2ENameM, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender(), Level: campLevel(60)},
		{Name: campE2ENameV, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender(), Level: campLevel(41)},
		{Name: campE2ENameA, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender(), Level: campLevel(45)},
		{Name: campE2ENameP, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender(), Level: campLevel(50)},
		{Name: campE2ENameD, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender(), Level: campLevel(39), MaxLevel: campLevel(45)},
		{Name: campE2ENameS, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender(), Level: campLevel(20)},
	}
	server := startCampServer(t, dir, seeds)
	master := campE2ECharacter(t, server.authority, campE2ENameM)
	vet := campE2ECharacter(t, server.authority, campE2ENameV)
	aide := campE2ECharacter(t, server.authority, campE2ENameA)
	drop := campE2ECharacter(t, server.authority, campE2ENameD)
	stud := campE2ECharacter(t, server.authority, campE2ENameS)
	gidM := enterworld.ObjectIDForCharacter(master)
	gidV := enterworld.ObjectIDForCharacter(vet)
	gidA := enterworld.ObjectIDForCharacter(aide)
	gidP := enterworld.ObjectIDForCharacter(campE2ECharacter(t, server.authority, campE2ENameP))
	gidD := enterworld.ObjectIDForCharacter(drop)
	gidS := enterworld.ObjectIDForCharacter(stud)

	connM := campDialWS(t, server.srv)
	campHelloWS(t, connM)
	campEnterWorld(t, connM, campE2ENameM)
	connV := campDialWS(t, server.srv)
	campHelloWS(t, connV)
	campEnterWorld(t, connV, campE2ENameV)
	connA := campDialWS(t, server.srv)
	campHelloWS(t, connA)
	campEnterWorld(t, connA, campE2ENameA)
	connP := campDialWS(t, server.srv)
	campHelloWS(t, connP)
	campEnterWorld(t, connP, campE2ENameP)
	connD := campDialWS(t, server.srv)
	campHelloWS(t, connD)
	campEnterWorld(t, connD, campE2ENameD)
	connS := campDialWS(t, server.srv)
	campHelloWS(t, connS)
	campEnterWorld(t, connS, campE2ENameS)
	campOpenCamp(t, connM, server.authority, master, 60)

	// 41 takes an assistant place; the seed carries the kind-1 row.
	campSendFrame(t, connM, mentor.OpTCInviteRequest, campU32(gidV))
	if got, want := campExpectFrame(t, connV, mentor.OpInvitationProposal, "V's prompt"), campPromptOracle(gidM, campE2ENameM); !bytes.Equal(got, want) {
		t.Fatalf("0x3393 prompt = % X, want % X", got, want)
	}
	campSendFrame(t, connV, mentor.OpInvitationProposal, []byte{0x01, 0x01})
	roster := []campE2EMember{
		{gid: gidM, name: campE2ENameM, kind: mentor.MemberKindMaster, level: 60},
		{gid: gidV, name: campE2ENameV, kind: mentor.MemberKindSubMentor, level: 41},
	}
	if got, want := campExpectFrame(t, connV, mentor.OpTCStatus, "the assistant's seed"), campSeedOracle(gidV, roster); !bytes.Equal(got, want) {
		t.Fatalf("assistant's 0x3AC5 seed = % X, want % X", got, want)
	}
	if got, want := campExpectFrame(t, connM, mentor.OpTCStatus, "the master's join row"), campJoinOracle(roster[1]); !bytes.Equal(got, want) {
		t.Fatalf("master's 0x3AC5 join row = % X, want % X", got, want)
	}
	if member := campMemberOf(t, server, master.ID, vet.ID); member.Kind != mentor.MemberKindSubMentor || member.JoinLevel != 41 {
		t.Fatalf("V's stored row = kind %d join level %d, want kind %d join level 41", member.Kind, member.JoinLevel, mentor.MemberKindSubMentor)
	}

	// 45 takes the second assistant place.
	campSendFrame(t, connM, mentor.OpTCInviteRequest, campU32(gidA))
	campExpectFrame(t, connA, mentor.OpInvitationProposal, "A's prompt")
	campSendFrame(t, connA, mentor.OpInvitationProposal, []byte{0x01, 0x01})
	campDrainFrames(t, connA, "A's join seed")
	campDrainFrames(t, connM, "M's join row for A")
	campDrainFrames(t, connV, "V's join row for A")
	if member := campMemberOf(t, server, master.ID, aide.ID); member.Kind != mentor.MemberKindSubMentor || member.JoinLevel != 45 {
		t.Fatalf("A's stored row = kind %d join level %d, want kind %d join level 45", member.Kind, member.JoinLevel, mentor.MemberKindSubMentor)
	}

	// Both assistant places taken: the 50 target refuses silently...
	campSendFrame(t, connM, mentor.OpTCInviteRequest, campU32(gidP))
	campElicitGuildRefusal(t, connM, "assistant-cap invite elicitation")
	if got := server.mentorInv.PendingInviteCount(); got != 0 {
		t.Fatalf("an invite past the assistant places parked %d proposal(s)", got)
	}
	campDrainFrames(t, connP, "P received nothing")

	// ...while 39-now/45-watermark classes as an APPRENTICE by its
	// current level and takes an apprentice place.
	campSendFrame(t, connM, mentor.OpTCInviteRequest, campU32(gidD))
	campExpectFrame(t, connD, mentor.OpInvitationProposal, "D's prompt")
	campSendFrame(t, connD, mentor.OpInvitationProposal, []byte{0x01, 0x01})
	campDrainFrames(t, connD, "D's join seed")
	campDrainFrames(t, connM, "M's join row for D")
	campDrainFrames(t, connV, "V's join row for D")
	campDrainFrames(t, connA, "A's join row for D")
	if member := campMemberOf(t, server, master.ID, drop.ID); member.Kind != mentor.MemberKindStudent || member.JoinLevel != 39 {
		t.Fatalf("D's stored row = kind %d join level %d, want kind %d join level 39 (current level classes, not the watermark)", member.Kind, member.JoinLevel, mentor.MemberKindStudent)
	}

	// Apprentice places are their own count: the 20 student joins too.
	campSendFrame(t, connM, mentor.OpTCInviteRequest, campU32(gidS))
	campExpectFrame(t, connS, mentor.OpInvitationProposal, "S's prompt")
	campSendFrame(t, connS, mentor.OpInvitationProposal, []byte{0x01, 0x01})
	campDrainFrames(t, connS, "S's join seed")
	if member := campMemberOf(t, server, master.ID, stud.ID); member.Kind != mentor.MemberKindStudent || member.JoinLevel != 20 {
		t.Fatalf("S's stored row = kind %d join level %d, want kind %d join level 20", member.Kind, member.JoinLevel, mentor.MemberKindStudent)
	}
}
