/*
===========================================================================

playermap_test.go - the beta world map roster leaves an invisible GM
and the Battle Arena out

A GM in /INVISIBLE (body status 4) is hidden from every other client's
world, so the port-only roster must not draw them on the world map (M)
either; turning invisibility off brings the marker back.

===========================================================================
*/
package simulation

import (
	"encoding/binary"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
)

/*
================
playerMapGids

The gids in each session's last roster frame, decoded from the wire body
(u16 count, then gid-first rows with a u8-length name).
================
*/
func playerMapGids(t *testing.T, push *fakePusher) map[string]map[uint32]bool {
	t.Helper()
	out := map[string]map[uint32]bool{}
	for _, sent := range push.toSession {
		for _, frame := range sent.frames {
			if frame.Opcode != wire.OpBetaPlayerMap {
				continue
			}
			body := frame.Payload
			count := int(binary.LittleEndian.Uint16(body))
			body = body[2:]
			gids := map[uint32]bool{}
			for range count {
				gids[binary.LittleEndian.Uint32(body)] = true
				nameLength := int(body[14])
				body = body[15+nameLength:]
			}
			out[sent.sessionID] = gids
		}
	}
	return out
}

/*
================
TestPlayerMapLeavesInvisibleGMOut
================
*/
func TestPlayerMapLeavesInvisibleGMOut(t *testing.T) {
	sessions := []SessionSnapshot{
		{SessionID: "gm", CharacterID: 1, Appearance: &PeerAppearance{Name: "GM"}},
		{SessionID: "player", CharacterID: 2, Appearance: &PeerAppearance{Name: "Ann"}},
	}
	gm, player := PlayerObjectID(1), PlayerObjectID(2)
	run := func(status uint8, nowMs int64) map[string]map[uint32]bool {
		sessions[0].NativeBodyStatus = status
		push := &fakePusher{}
		ticker := newTestTicker(nil, push)
		ticker.PlayerMap = true
		ticker.runPlayerMap(&divisionTickState{}, nowMs, sessions)
		return playerMapGids(t, push)
	}

	hidden := run(gmInvisibleBodyStatus, 0)
	if hidden["player"][gm] {
		t.Fatal("invisible GM is on another player's world map")
	}
	if !hidden["player"][player] || !hidden["gm"][player] {
		t.Fatalf("roster lost the visible player: %v", hidden)
	}

	shown := run(0, 0)
	if !shown["player"][gm] {
		t.Fatal("GM is still missing after invisibility was turned off")
	}

	// /INVINCIBLE (3) hides nothing.
	if !run(3, 0)["player"][gm] {
		t.Fatal("invincible GM dropped off the world map")
	}
}

/*
================
TestPlayerMapKeepsTheArenaRetail

Inside a Battle Arena world the map stays retail: a fighter's roster is
empty (sent, so it replaces the town roster the client still holds), and
no fighter is on the roster of a player outside.
================
*/
func TestPlayerMapKeepsTheArenaRetail(t *testing.T) {
	if err := instance.RegisterPortOnly(instance.BattleArenaDefinitions()); err != nil {
		t.Fatal(err)
	}
	const flagArena = 45
	sessions := []SessionSnapshot{
		{SessionID: "red", CharacterID: 1, WorldInstance: flagArena, Appearance: &PeerAppearance{Name: "Red"}},
		{SessionID: "blue", CharacterID: 2, WorldInstance: flagArena, Appearance: &PeerAppearance{Name: "Blue"}},
		{SessionID: "town", CharacterID: 3, WorldInstance: domain.DefaultWorldInstance, Appearance: &PeerAppearance{Name: "Ann"}},
	}
	push := &fakePusher{}
	ticker := newTestTicker(nil, push)
	ticker.PlayerMap = true
	ticker.runPlayerMap(&divisionTickState{}, 0, sessions)
	rosters := playerMapGids(t, push)

	for _, fighter := range []string{"red", "blue"} {
		roster, sent := rosters[fighter]
		if !sent || len(roster) != 0 {
			t.Fatalf("%s's roster in the arena = %v (sent %v), want an empty one sent", fighter, roster, sent)
		}
	}
	town := rosters["town"]
	if town[PlayerObjectID(1)] || town[PlayerObjectID(2)] || !town[PlayerObjectID(3)] {
		t.Fatalf("the town roster = %v, want only the town player", town)
	}
}
