/*
===========================================================================

e2e_introduce_wire_test.go - the About edit and GP history read over
the wire (#3917)

The master writes the About text: the port-only ack answers {1} and
the update frame fans to the master, who holds the guild block from
the create ack. A member without the guild-text bit is refused with
{2, 0x1E}. The same member then reads the GP history at the manager:
0x7501 answers 0xB501 with the recorded spend in the native layout.

===========================================================================
*/

package guild_test

import (
	"bytes"
	"encoding/binary"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/guild"
)

func TestIntroduceEditAndGpHistoryOverTheWire(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "authority")
	race := func() *int64 { v := enterworld.RaceChina; return &v }
	gender := func() *int64 { v := enterworld.GenderMale; return &v }
	server := startGuildServer(t, dir, []*enterworld.Character{
		{Name: guildMutE2ENameC, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender()},
		{Name: guildMutE2ENameD, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender()},
	})
	charlie := guildE2ECharacter(t, server.authority, guildMutE2ENameC)
	delta := guildE2ECharacter(t, server.authority, guildMutE2ENameD)

	connCharlie := guildDialWS(t, server.srv)
	guildHelloWS(t, connCharlie)
	guildEnterWorldSeeds(t, connCharlie, guildMutE2ENameC)
	connDelta := guildDialWS(t, server.srv)
	guildHelloWS(t, connDelta)
	guildEnterWorldSeeds(t, connDelta, guildMutE2ENameD)

	guildSendFrame(t, connCharlie, guild.OpGuildCreateRequest, mutE2ECreatePayload(0, "SteelBanner"))
	if ack := guildExpectFrame(t, connCharlie, guild.OpGuildCreateAck, "create ack"); len(ack) == 0 || ack[0] != 1 {
		t.Fatalf("create refused % X", ack)
	}
	if !addGuildMemberForTest(server.authority.Guilds(), guildE2EDivision, 1, charlie.ID, enterworld.GuildMemberRecord{
		CharID: delta.ID, JID: guildMutE2EJIDD + uint32(delta.ID), Name: guildMutE2ENameD, Grade: 3, Level: 1, RefObjID: 1907,
	}) {
		t.Fatal("fixture member join refused")
	}
	spendAtMs := recentTestMs()
	if !server.authority.Guilds().RecordGuildGPSpend(guildE2EDivision, 1, domain.GuildGPHistoryEntry{
		CharacterID: charlie.ID, Name: guildMutE2ENameC, Amount: 300,
		Category: domain.GuildGPHistoryStructures, AtMs: spendAtMs,
	}) {
		t.Fatal("recording the fixture spend refused")
	}

	// The master's edit: the ack answers first, then the update frame
	// (other guild frames may interleave, as the baseline test allows).
	guildSendFrame(t, connCharlie, guild.OpGuildIntroduceEditRequest, introducePayload("Hold the west gate"))
	if ack := guildExpectFrame(t, connCharlie, guild.OpGuildIntroduceEditAck, "introduce ack"); !bytes.Equal(ack, []byte{1}) {
		t.Fatalf("introduce ack = % X, want {1}", ack)
	}
	for {
		if f := guildNextFrame(t, connCharlie, "the master's introduce update"); f.Opcode == guild.OpGuildIntroduceUpdate {
			if !bytes.Equal(f.Payload, introduceUpdateOracle("Hold the west gate")) {
				t.Fatalf("introduce update = % X, want the text frame", f.Payload)
			}
			break
		}
	}

	// Delta holds no guild-text bit (the join grants none): {2, 0x1E}.
	guildSendFrame(t, connDelta, guild.OpGuildIntroduceEditRequest, introducePayload("Delta was here"))
	if ack := guildExpectFrame(t, connDelta, guild.OpGuildIntroduceEditAck, "member introduce ack"); !bytes.Equal(ack, []byte{2, guild.GuildErrPermissionDenied}) {
		t.Fatalf("member introduce ack = % X, want {2, permission}", ack)
	}

	// Delta reads the history at the manager: the recorded spend in
	// the native entry layout.
	gid := &bytes.Buffer{}
	_ = binary.Write(gid, binary.LittleEndian, uint32(0))
	guildSendFrame(t, connDelta, guild.OpGuildGpHistoryRequest, gid.Bytes())
	ack := guildExpectFrame(t, connDelta, guild.OpGuildGpHistoryAck, "history ack")
	oracle := &bytes.Buffer{}
	oracle.WriteByte(1)
	oracle.WriteByte(1)
	_ = binary.Write(oracle, binary.LittleEndian, uint32(spendAtMs/1000))
	_ = binary.Write(oracle, binary.LittleEndian, uint16(len(guildMutE2ENameC)))
	oracle.WriteString(guildMutE2ENameC)
	_ = binary.Write(oracle, binary.LittleEndian, uint32(300))
	oracle.WriteByte(uint8(domain.GuildGPHistoryStructures))
	if !bytes.Equal(ack, oracle.Bytes()) {
		t.Fatalf("history ack = % X, want the native-layout oracle % X", ack, oracle.Bytes())
	}
}
