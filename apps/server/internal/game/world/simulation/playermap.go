/*
===========================================================================

playermap.go - the beta world map roster leg (operator switch, not native)

With SRO_BETA_PLAYER_MAP=on (the Nomad job's beta_player_map variable),
every playerMapIntervalMs each session in a division receives the ground
position of every player in that division (wire.OpBetaPlayerMap), so the
world map (M) can show them all. Off, nothing is sent and the map shows
what retail shows.

A Battle Arena world keeps the retail map: a fighter's roster is empty
and no fighter is on anyone's roster. The arena's two sides would
otherwise read each other's every move off M, which the later client's
arena never shows (its map draws the party and the arena's fixed signs).

===========================================================================
*/
package simulation

import (
	"os"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
)

// EnvBetaPlayerMap enables the beta world map roster.
const EnvBetaPlayerMap = "SRO_BETA_PLAYER_MAP"

// playerMapIntervalMs paces the roster push: the world map is a slow view.
const playerMapIntervalMs = 2000

/*
================
BetaPlayerMapEnabled
================
*/
func BetaPlayerMapEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvBetaPlayerMap))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
BattleArenaInstance

Whether a world instance is a layer of a Battle Arena world (45-50). No
world is one with SRO_BATTLE_ARENA off: the arena definitions register
only with it on.
================
*/
func BattleArenaInstance(world uint32) bool {
	if world == domain.DefaultWorldInstance {
		return false
	}
	definition := instance.ID(world).Definition()
	if _, registered := instance.Lookup(definition); !registered {
		return false
	}
	_, arena := battlearena.WorldByID(uint16(definition))
	return arena
}

/*
================
PlayerMapRosters

The roster frame each viewer gets: the players outside a Battle Arena
for everyone outside one, an empty roster for a viewer inside one (the
client keeps the last roster until the next replaces it, so the arena
viewer is sent the empty one rather than nothing).
================
*/
func PlayerMapRosters(players []wire.BetaMapPlayer, inArena []bool) (open, arena []byte) {
	shown := make([]wire.BetaMapPlayer, 0, len(players))
	for i := range players {
		if !inArena[i] {
			shown = append(shown, players[i])
		}
	}
	return wire.EncodeBetaPlayerMap(shown), wire.EncodeBetaPlayerMap(nil)
}

/*
================
runPlayerMap

One roster frame per session, from the same snapshots the peer visibility
leg reads. A session without appearance (never spawned) is left out, and
so is a GM in /INVISIBLE (body status 4).

The roster is port-only (wire.OpBetaPlayerMap): the v1.150 world map draws
only the local player and the party, so no native rule covers it. A
GM-invisible character spawns for its party only (peer_visibility.go,
gmInvisibleBodyStatus), so a roster that drew it for everyone would give
away what the spawn leg hides. Party members still see the GM through the
map's native party signs, so the roster leaves the GM out for every
recipient instead of building a frame per viewer. The frame is rebuilt
every playerMapIntervalMs from the live status, so the marker returns on
the first frame after /INVISIBLE is turned off. The GM's own position
stays on their map: the client draws the local player from its own pose
and skips its gid in this roster.
================
*/
func (t *Ticker) runPlayerMap(state *divisionTickState, nowMs int64, sessions []SessionSnapshot) {
	if !t.PlayerMap || nowMs < state.playerMapDueMs {
		return
	}
	state.playerMapDueMs = nowMs + playerMapIntervalMs
	players := make([]wire.BetaMapPlayer, 0, len(sessions))
	inArena := make([]bool, 0, len(sessions))
	for i := range sessions {
		session := &sessions[i]
		if session.Appearance == nil || session.NativeBodyStatus == gmInvisibleBodyStatus {
			continue
		}
		pose := session.World.LiveSpawnAt(nowMs)
		players = append(players, wire.BetaMapPlayer{
			Gid:      PlayerObjectID(session.CharacterID),
			RegionID: pose.RegionID,
			X:        float32(pose.X),
			Z:        float32(pose.Z),
			Name:     session.Appearance.Name,
		})
		inArena = append(inArena, BattleArenaInstance(session.WorldInstance))
	}
	open, arena := PlayerMapRosters(players, inArena)
	for i := range sessions {
		payload := open
		if BattleArenaInstance(sessions[i].WorldInstance) {
			payload = arena
		}
		t.Push.PushToSession(sessions[i].SessionID, []Frame{{Opcode: wire.OpBetaPlayerMap, Payload: payload}})
	}
}
