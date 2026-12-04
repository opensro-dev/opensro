/*
===========================================================================

peer_fortress_role_wire_test.go - a fortress-role grant reaches the
players around the member

Pins #5439: the reference server sends 0x37D4 {u32 guildId, ascii name,
u8 role} around the member a role was granted to, the member included,
so the overhead fortress title of a player already in view changes at
once. Golf founds a guild with Hotel in it, Echo (no guild) watches
Hotel, and Golf grants Hotel the mercenary role.

===========================================================================
*/
package guild_test

import (
	"bytes"
	"encoding/binary"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/guild"
)

const (
	peerRoleNameEcho = "e2eRoleEcho"
	peerRoleRole     = uint8(0x20) // the mercenary: grantable without a held fortress
)

/*
================
TestFortressRoleGrantReachesWatchingPlayers
================
*/
func TestFortressRoleGrantReachesWatchingPlayers(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "authority")
	race := func() *int64 { v := enterworld.RaceChina; return &v }
	gender := func() *int64 { v := enterworld.GenderMale; return &v }
	server := startGuildServer(t, dir, []*enterworld.Character{
		{Name: grantE2ENameG, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender()},
		{Name: grantE2ENameH, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender()},
		{Name: peerRoleNameEcho, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: race(), Gender: gender()},
	})
	hub := server.srv.Hub
	golf := guildE2ECharacter(t, server.authority, grantE2ENameG)
	hotel := guildE2ECharacter(t, server.authority, grantE2ENameH)

	connGolf := guildDialWS(t, server.srv)
	guildHelloWS(t, connGolf)
	guildEnterWorldSeeds(t, connGolf, grantE2ENameG)
	guildSendFrame(t, connGolf, guild.OpGuildCreateRequest, mutE2ECreatePayload(0, "RoleBanner"))
	guildExpectFrame(t, connGolf, guild.OpGuildCreateAck, "create ack")
	const guildID = int64(1)
	hotelJID := grantE2EJIDH + uint32(hotel.ID)
	if !addGuildMemberForTest(server.authority.Guilds(), guildE2EDivision, guildID, golf.ID, enterworld.GuildMemberRecord{
		CharID: hotel.ID, JID: hotelJID, Name: grantE2ENameH, Grade: 3, Level: 1, RefObjID: 1907,
	}) {
		t.Fatal("fixture member join refused")
	}

	connHotel := guildDialWS(t, server.srv)
	guildHelloWS(t, connHotel)
	guildEnterWorld(t, connHotel, grantE2ENameH)
	connEcho := guildDialWS(t, server.srv)
	guildHelloWS(t, connEcho)
	guildEnterWorldSeeds(t, connEcho, peerRoleNameEcho)
	peerFaceWatch(t, hub, peerRoleNameEcho, peerFaceGID(t, hub, grantE2ENameH))
	guildExpectFrame(t, connEcho, peerFaceIntroOpcode, "Hotel's stand-in spawn")

	guildSendFrame(t, connGolf, guild.OpGuildPositionGrantRequest, grantE2EPositionGrantPayload(hotelJID, peerRoleRole))
	guildExpectFrame(t, connGolf, guild.OpGuildPositionGrantAck, "granter's 0xB65F")
	guildExpectFrame(t, connHotel, guild.OpGuildUpdatePush, "member's subOp-6 &0x40")

	// u32 guild id, ascii name, u8 role (client 0x37D4 handler 768EA0).
	want := binary.LittleEndian.AppendUint32(nil, uint32(guildID))
	want = binary.LittleEndian.AppendUint16(want, uint16(len(grantE2ENameH)))
	want = append(want, grantE2ENameH...)
	want = append(want, peerRoleRole)
	if got := guildExpectFrame(t, connEcho, guild.OpPeerFortressRole, "watcher's 0x37D4"); !bytes.Equal(got, want) {
		t.Fatalf("watcher's 0x37D4 = % X, want % X", got, want)
	}
	if got := guildExpectFrame(t, connHotel, guild.OpPeerFortressRole, "member's own 0x37D4"); !bytes.Equal(got, want) {
		t.Fatalf("member's 0x37D4 = % X, want % X", got, want)
	}
}
