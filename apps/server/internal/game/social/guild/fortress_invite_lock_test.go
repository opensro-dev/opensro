package guild_test

// Fortress-war invite lock (#5330) over the real transport: while the
// inviter's guild fights a running fortress war, its 0x73AD draws no
// 0x3393 prompt and parks nothing; once the war ends the same proposal
// prompts and parks as before. The reference server words this refusal
// (its 0x71 guild error) but the port's invite lane has no result
// frame to carry it, so the refusal stays silent like every other
// refusal on the lane - proven here by the elicited frames that follow
// it on both streams.

import (
	"bytes"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/guild"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/transport"
)

func TestGuildInviteRefusedWhileTheGuildFights(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "authority")
	race := func() *int64 { v := enterworld.RaceChina; return &v }
	gender := func() *int64 { v := enterworld.GenderMale; return &v }
	seeds := []*enterworld.Character{
		{Name: invE2ENameE, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender()},
		{Name: invE2ENameF, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender()},
	}
	first := startInviteServer(t, dir, seeds)
	echo := guildE2ECharacter(t, first.authority, invE2ENameE)
	fox := guildE2ECharacter(t, first.authority, invE2ENameF)
	gidE := enterworld.ObjectIDForCharacter(echo)
	gidF := enterworld.ObjectIDForCharacter(fox)

	connE := guildDialWS(t, first.srv)
	guildHelloWS(t, connE)
	guildEnterWorldSeeds(t, connE, invE2ENameE)
	guildSendFrame(t, connE, guild.OpGuildCreateRequest, mutE2ECreatePayload(0, "IronPact"))
	if got := guildExpectFrame(t, connE, guild.OpGuildCreateAck, "create ack"); len(got) == 0 || got[0] != 1 {
		t.Fatalf("create ack = % X", got)
	}
	connF := guildDialWS(t, first.srv)
	guildHelloWS(t, connF)
	guildEnterWorldSeeds(t, connF, invE2ENameF)

	// Echo's guild holds fortress 1 and the war runs: the proposal
	// parks nothing. The elicited notice ack on Echo's own stream
	// proves the server processed the silent refusal before it.
	wars := fortress.New([]fortress.Catalog{{ID: 1}})
	wars.Occupy(guildE2EDivision, 1, 1)
	wars.SetPeriod(guildE2EDivision, fortress.PeriodWar, true)
	first.invites.Wars = wars
	guildSendFrame(t, connE, guild.OpGuildInviteRequest, invE2EU32(gidF))
	guildSendFrame(t, connE, guild.OpGuildNoticeEditRequest, mutatorNoticePayload("war notice", "march friday"))
	if got := guildExpectFrame(t, connE, guild.OpGuildNoticeEditAck, "barrier ack"); !bytes.Equal(got, []byte{0x01}) {
		t.Fatalf("barrier 0xB77A = % X", got)
	}
	guildExpectFrame(t, connE, guild.OpGuildUpdatePush, "barrier subOp-5")
	if got := first.invites.PendingInviteCount(); got != 0 {
		t.Fatalf("pending invites during the war = %d, want 0", got)
	}
	// Fox's stream stayed silent: its next frame is the elicited
	// refusal answer to its own over-long create name - a 0x3393
	// prompt would have ridden first.
	guildSendFrame(t, connF, guild.OpGuildCreateRequest, mutE2ECreatePayload(0, "ThirteenChars"))
	if got := guildExpectFrame(t, connF, guild.OpGuildCreateAck, "fox elicitation"); !bytes.Equal(got, []byte{0x02, 0x18}) {
		t.Fatalf("elicited 0xB663 = % X, want [02 18]", got)
	}

	// The war ends: the same proposal prompts and parks.
	wars.SetPeriod(guildE2EDivision, fortress.PeriodWar, false)
	guildSendFrame(t, connE, guild.OpGuildInviteRequest, invE2EU32(gidF))
	if got, want := guildExpectFrame(t, connF, guild.OpInvitationProposal, "fox prompt"), invE2EPromptOracle(gidE); !bytes.Equal(got, want) {
		t.Fatalf("0x3393 prompt = % X, want % X", got, want)
	}
	if got := first.invites.PendingInviteCount(); got != 1 {
		t.Fatalf("pending invites after the war = %d, want 1", got)
	}
	guildSendFrame(t, connE, transport.OpBye, []byte{transport.ByeReasonNormal})
	guildSendFrame(t, connF, transport.OpBye, []byte{transport.ByeReasonNormal})
	connE.Close()
	connF.Close()
}
