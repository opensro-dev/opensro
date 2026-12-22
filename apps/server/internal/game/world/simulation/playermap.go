/*
===========================================================================

playermap.go - the beta world map roster leg (operator switch, not native)

With SRO_BETA_PLAYER_MAP=on (the Nomad job's beta_player_map variable),
every PlayerMapIntervalMs each session in a division receives the ground
position of unsuited players in that division (wire.OpBetaPlayerMap), so the
world map (M) can show them all. Off, nothing is sent and the map shows
what retail shows. With SRO_AI_CARAVANS on, a GM's roster also lists AI hunters and thieves (gmRoster), an operator's test view; players see players.
This leg is the roster's only sender: from #4524 the caravan tick sent
it in place of this leg, to GM sessions alone, so no player saw anyone.

A Battle Arena world keeps the retail map: a fighter's roster is empty
and no fighter is on anyone's roster. The arena's two sides would
otherwise read each other's every move off M, which the later client's
arena never shows (its map draws the party and the arena's fixed signs).

===========================================================================
*/
package simulation

import (
	"os"
	"slices"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
)

// EnvBetaPlayerMap enables the beta world map roster.
const EnvBetaPlayerMap = "SRO_BETA_PLAYER_MAP"

// PlayerMapIntervalMs paces the roster push: the world map is a slow view.
const PlayerMapIntervalMs = 2000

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
every PlayerMapIntervalMs from the live status, so the marker returns on
the first frame after /INVISIBLE is turned off. The GM's own position
stays on their map: the client draws the local player from its own pose
and skips its gid in this roster.
================
*/
func (t *Ticker) runPlayerMap(state *divisionTickState, nowMs int64, sessions []SessionSnapshot) {
	if !t.PlayerMap || nowMs < state.playerMapDueMs {
		return
	}
	state.playerMapDueMs = nowMs + PlayerMapIntervalMs
	players := make([]wire.BetaMapPlayer, 0, len(sessions))
	inArena := make([]bool, 0, len(sessions))
	for i := range sessions {
		session := &sessions[i]
		if privatePlayerMap(session) || session.NativeBodyStatus == gmInvisibleBodyStatus {
			continue
		}
		name := session.Appearance.Name
		if name == "" {
			continue
		}
		pose := session.World.LiveSpawnAt(nowMs)
		players = append(players, wire.BetaMapPlayer{
			Gid:      PlayerObjectID(session.CharacterID),
			RegionID: pose.RegionID,
			X:        float32(pose.X),
			Z:        float32(pose.Z),
			Name:     name,
		})
		inArena = append(inArena, BattleArenaInstance(session.WorldInstance))
	}
	open, arena := PlayerMapRosters(players, inArena)
	var gm []byte
	if len(sessions) > 0 {
		gm = t.gmRoster(sessions[0].DivisionID, players, inArena)
	}
	for i := range sessions {
		payload := t.rosterFor(&sessions[i], open, arena, gm)
		t.Push.PushToSession(sessions[i].SessionID, []Frame{{Opcode: wire.OpBetaPlayerMap, Payload: payload}})
	}
}

/*
================
gmRoster

The roster of a GM viewer outside an arena: the players and the AI
caravan agents (PlayerMapAgents). Nil, so GMs get the players' roster,
when no agents are wired or none walks.
================
*/
func (t *Ticker) gmRoster(divisionID string, players []wire.BetaMapPlayer, inArena []bool) []byte {
	if t.PlayerMapGM == nil || t.PlayerMapAgents == nil {
		return nil
	}
	agents := t.PlayerMapAgents(divisionID)
	if len(agents) == 0 {
		return nil
	}
	rows := append(slices.Clip(players), agents...)
	where := append(slices.Clip(inArena), make([]bool, len(agents))...)
	open, _ := PlayerMapRosters(rows, where)
	return open
}

/*
================
privatePlayerMap

Port-only, custom. Dressed jobs neither publish nor receive the beta
overlay. A missing appearance cannot prove that the viewer is unsuited.
Party signs and the event objectives use separate frames.
================
*/
func privatePlayerMap(session *SessionSnapshot) bool {
	return session.Appearance == nil || session.Appearance.JobType != 0
}

/*
================
rosterFor

The frame one session gets: the empty roster inside a Battle Arena,
the agents' roster for a GM (gm non-nil), else the players'.
================
*/
func (t *Ticker) rosterFor(session *SessionSnapshot, open, arena, gm []byte) []byte {
	if privatePlayerMap(session) || BattleArenaInstance(session.WorldInstance) {
		return arena
	}
	if gm != nil && t.PlayerMapGM(session.DivisionID, session.CharacterID) {
		return gm
	}
	return open
}
