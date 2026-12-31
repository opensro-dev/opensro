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
	"bytes"
	"encoding/binary"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
)

const (
	firstShipwreck  = 0x10020
	secondShipwreck = 0x20020
	mapTestEscort   = 0x70000001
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
TestMapRosterHidesJobsBothWays

Test the bytes both viewers receive, including the GM roster with agents.
================
*/
func TestMapRosterHidesJobsBothWays(t *testing.T) {
	for _, job := range []uint8{domain.JobHunter, domain.JobTrader, domain.JobThief} {
		look := &PeerAppearance{Name: "PrivateName", JobType: job, JobAlias: "SilentFox"}
		sessions := []SessionSnapshot{
			{SessionID: "peer", CharacterID: 1, Appearance: look},
			{SessionID: "gm", CharacterID: 2, Appearance: &PeerAppearance{Name: "Staff"}},
		}
		for _, alias := range []string{"SilentFox", "", "NewAlias"} {
			look.JobAlias = alias
			push := &fakePusher{}
			ticker := newTestTicker(nil, push)
			ticker.PlayerMap = true
			ticker.PlayerMapGM = func(_ string, id int64) bool { return id == 2 }
			ticker.PlayerMapAgents = func(string) []wire.BetaMapPlayer { return []wire.BetaMapPlayer{{Gid: 500, Name: "Escort"}} }
			ticker.runPlayerMap(&divisionTickState{}, 0, sessions)
			checkPrivateMap(t, push)
		}
	}
}

func checkPrivateMap(t *testing.T, push *fakePusher) {
	t.Helper()
	if len(push.toSession) != 2 {
		t.Fatal("missing roster")
	}
	seen := playerMapGids(t, push)
	if len(seen["peer"]) != 0 || !seen["gm"][PlayerObjectID(2)] || !seen["gm"][500] {
		t.Fatal("job overlay not cleared or GM roster lost", seen)
	}
	for _, sent := range push.toSession {
		body := sent.frames[0].Payload
		if bytes.Contains(body, []byte("PrivateName")) || bytes.Contains(body, []byte("SilentFox")) || seen[sent.sessionID][PlayerObjectID(1)] {
			t.Fatalf("job leaked to %s: %q", sent.sessionID, body)
		}
	}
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

/*
================
TestPlayerMapShowsPlayersToEveryoneAndAgentsToGMs

With the AI caravans on, every player still gets the players' roster
(from #4524 the caravan tick sent it to GM sessions alone, so no player
saw anyone), and a GM's roster adds the agents. A GM inside an arena
still gets the empty roster, and an invisible GM is on no roster.
================
*/
func TestPlayerMapShowsPlayersToEveryoneAndAgentsToGMs(t *testing.T) {
	if err := instance.RegisterPortOnly(instance.BattleArenaDefinitions()); err != nil {
		t.Fatal(err)
	}
	const flagArena = 45
	const agentGid uint32 = 0x7000_0001
	sessions := []SessionSnapshot{
		{SessionID: "gm", DivisionID: "d", CharacterID: 1, Appearance: &PeerAppearance{Name: "GM"}},
		{SessionID: "player", DivisionID: "d", CharacterID: 2, Appearance: &PeerAppearance{Name: "Ann"}},
		{SessionID: "arena-gm", DivisionID: "d", CharacterID: 3, WorldInstance: flagArena, Appearance: &PeerAppearance{Name: "Ref"}},
		{SessionID: "hidden-gm", DivisionID: "d", CharacterID: 4, NativeBodyStatus: gmInvisibleBodyStatus, Appearance: &PeerAppearance{Name: "Mod"}},
	}
	push := &fakePusher{}
	ticker := newTestTicker(nil, push)
	ticker.PlayerMap = true
	ticker.PlayerMapGM = func(_ string, characterID int64) bool { return characterID != 2 }
	ticker.PlayerMapAgents = func(divisionID string) []wire.BetaMapPlayer {
		if divisionID != "d" {
			return nil
		}
		return []wire.BetaMapPlayer{{Gid: agentGid, Name: "[AI]Trader_Jin"}}
	}
	ticker.runPlayerMap(&divisionTickState{}, 0, sessions)
	rosters := playerMapGids(t, push)

	gm, player := PlayerObjectID(1), PlayerObjectID(2)
	if mine := rosters["player"]; !mine[gm] || !mine[player] || mine[agentGid] {
		t.Fatalf("a player's roster = %v, want both players and no agent", mine)
	}
	for _, viewer := range []string{"gm", "hidden-gm"} {
		if theirs := rosters[viewer]; !theirs[gm] || !theirs[player] || !theirs[agentGid] {
			t.Fatalf("%s's roster = %v, want the players and the agent", viewer, theirs)
		}
	}
	for viewer, roster := range rosters {
		if roster[PlayerObjectID(4)] {
			t.Fatalf("the invisible GM is on %s's roster", viewer)
		}
	}
	if arena, sent := rosters["arena-gm"]; !sent || len(arena) != 0 {
		t.Fatalf("the arena GM's roster = %v (sent %v), want an empty one sent", arena, sent)
	}
}

/*
================
TestPlayerMapSeparatesDungeonCopies

Two parties can occupy identical coordinates in different Shipwreck runs.
A transition must replace the old roster, even for an invisible GM.
================
*/
func TestPlayerMapSeparatesDungeonCopies(t *testing.T) {
	sessions := []SessionSnapshot{
		{SessionID: "one", CharacterID: 1, WorldInstance: firstShipwreck, Appearance: &PeerAppearance{Name: "One"}},
		{SessionID: "two", CharacterID: 2, WorldInstance: secondShipwreck, Appearance: &PeerAppearance{Name: "Two"}},
		{SessionID: "peer", CharacterID: 3, WorldInstance: firstShipwreck, Appearance: &PeerAppearance{Name: "Peer"}},
		{SessionID: "town", CharacterID: 4, WorldInstance: domain.DefaultWorldInstance, Appearance: &PeerAppearance{Name: "Town"}},
		{SessionID: "mod", CharacterID: 5, WorldInstance: secondShipwreck, NativeBodyStatus: gmInvisibleBodyStatus, Appearance: &PeerAppearance{Name: "Mod"}},
	}
	push := &fakePusher{}
	ticker := newTestTicker(nil, push)
	ticker.PlayerMap = true
	ticker.PlayerMapGM = func(_ string, id int64) bool { return id == 5 }
	ticker.PlayerMapAgents = func(string) []wire.BetaMapPlayer { return []wire.BetaMapPlayer{{Gid: mapTestEscort, Name: "Escort"}} }
	state := &divisionTickState{}
	ticker.runPlayerMap(state, 0, sessions)
	got := playerMapGids(t, push)
	checkLayerGids(t, got, "one", 1, 3)
	checkLayerGids(t, got, "two", 2)
	checkLayerGids(t, got, "town", 4)
	checkLayerGids(t, got, "mod", 2)
	sessions[1].WorldInstance = domain.DefaultWorldInstance
	ticker.runPlayerMap(state, PlayerMapIntervalMs, sessions)
	got = playerMapGids(t, push)
	checkLayerGids(t, got, "two", 2, 4)
	checkLayerGids(t, got, "mod")
}

/*
================
checkLayerGids

A missing frame leaves old positions on screen and is never an empty roster.
================
*/
func checkLayerGids(t *testing.T, got map[string]map[uint32]bool, peer string, want ...int64) {
	t.Helper()
	rows, sent := got[peer]
	if !sent || len(rows) != len(want) {
		t.Fatalf("%s got %v (sent %v), want character IDs %v", peer, rows, sent, want)
	}
	for _, id := range want {
		if !rows[PlayerObjectID(id)] {
			t.Fatalf("%s missing %d", peer, id)
		}
	}
}
