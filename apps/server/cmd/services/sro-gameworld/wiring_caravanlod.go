/*
===========================================================================

wiring_caravanlod.go - which AI caravans a player can see, and how often
the rest step

The caravan hook's level of detail (wiring_caravanai.go runs the pass):
where this pass's outdoor players stand, whether one observes an agent,
the once-a-second cadence of an agent nobody sees, the hook's quiet
passes while nobody is outdoors at all, and an agent's row on the GM
world map. Port-only, not native: the AI caravans are SRO_AI_CARAVANS.

===========================================================================
*/

package main

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// caravanFarStepIntervalMs is how often an agent steps that no player
	// could see and nothing engages (caravanAgentResting). Its movement
	// scales with the time since its last step (advanceAlongRouteLocked,
	// up to 2 s), so it keeps its pace along the road.
	caravanFarStepIntervalMs int64 = 1000
	// caravanObservedRange is how near a player brings an agent back to
	// every pass: two sectors, past any distance a client draws it at.
	caravanObservedRange = 3840
)

/*
================
caravanViewerPositions

Where the division's players in the default world stand this pass,
read once for every agent (caravanAgentResting).
================
*/
func (game *gameplayPlane) caravanViewerPositions(views []simulation.SessionView, nowMs int64) []caravanai.Waypoint {
	viewers := game.caravanViewers[:0]
	for _, view := range views {
		if view.DivisionID != game.divisionID || view.WorldInstance != domain.DefaultWorldInstance {
			continue
		}
		at := view.World.LiveSpawnAt(nowMs)
		// The plane owner says where caravans travel: a player in a cave
		// sees none.
		if !simulation.FeaturesAt(at.RegionID).CaravanAgents {
			continue
		}
		viewers = append(viewers, caravanai.Waypoint{RegionID: at.RegionID, X: float32(at.X), Y: float32(at.Y), Z: float32(at.Z)})
	}
	return viewers
}

/*
================
caravanAgentResting

Whether an agent sits this pass out. An agent no outdoor player stands
within caravanObservedRange of steps once per caravanFarStepIntervalMs,
whatever it is doing: a fight, a hire or a respawn nobody can see needs
no 100 ms cadence, and the movement of a step scales with the time since
the agent's last one (caravanai moveLocked), so its route comes out the
same. Port-only, not native: the AI caravans are SRO_AI_CARAVANS.
================
*/
func (game *gameplayPlane) caravanAgentResting(name string, observed bool, nowMs int64) bool {
	if observed {
		delete(game.caravanFarDueMs, name)
		return false
	}
	if nowMs < game.caravanFarDueMs[name] {
		return true
	}
	if game.caravanFarDueMs == nil {
		game.caravanFarDueMs = make(map[string]int64)
	}
	game.caravanFarDueMs[name] = nowMs + caravanFarStepIntervalMs
	return false
}

/*
================
caravanQuiet

True on the passes the whole hook skips: while no player stands
outdoors in this world (caravanViewers is empty), every agent is unseen
and steps at caravanFarStepIntervalMs, so the hook runs once per that
interval and returns at once in between. The roster, prey and map work
of a pass then happens once a second, not ten times.
================
*/
func (game *gameplayPlane) caravanQuiet(nowMs int64) bool {
	if len(game.caravanViewers) > 0 {
		game.caravanQuietDueMs = 0
		return false
	}
	if nowMs < game.caravanQuietDueMs {
		return true
	}
	game.caravanQuietDueMs = nowMs + caravanFarStepIntervalMs
	return false
}

/*
================
appendCaravanMarker

Keep moving, idle and hired traders off the GM overlay alike.
================
*/
func appendCaravanMarker(rows []wire.BetaMapPlayer, index int, unit *caravanai.AgentUnit) []wire.BetaMapPlayer {
	if unit.Role == caravanai.RoleTrader {
		return rows
	}
	return append(rows, caravanMapRow(index, unit))
}

/*
================
caravanMapRow

An agent's row on the GM world map.
================
*/
func caravanMapRow(index int, unit *caravanai.AgentUnit) wire.BetaMapPlayer {
	return wire.BetaMapPlayer{Gid: uint32(caravanActorIDBase+int64(index)) + domain.PlayerGIDBase, RegionID: unit.RegionID, X: unit.X, Z: unit.Z, Name: formatCaravanMapLabel(unit)}
}

/*
================
caravanAgentObserved

Whether a player of this pass stands within caravanObservedRange.
================
*/
func (game *gameplayPlane) caravanAgentObserved(unit *caravanai.AgentUnit) bool {
	at := caravanai.Waypoint{RegionID: unit.RegionID, X: unit.X, Z: unit.Z}
	for _, viewer := range game.caravanViewers {
		if caravanai.WaypointDistance(at, viewer) <= caravanObservedRange {
			return true
		}
	}
	return false
}
