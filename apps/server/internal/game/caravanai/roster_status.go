/*
===========================================================================

roster_status.go - the !caravans answer, one line per agent (port-only)

Every line is one server notice, and a notice ends at
chat.MaxChatNoticeUnits. The line opens with what a player asks for, the
name, the road and the cargo, and all of it stays inside that length
(roster_status_test.go). The answer goes to anyone who asks, so it names
agents only: a player is never named, as on the map label.

===========================================================================
*/
package caravanai

import (
	"fmt"
	"strings"

	worldgeom "opensro.online/server/internal/game/world"
)

// How the line words a duty that is not the agent's plain state.
const (
	statusHired       = "hired"
	statusFreeToHire  = "free to hire"
	statusReinforcing = "reinforcing"
	statusEscorting   = "escorting"
	statusOtherPlayer = "a player"
)

// "!caravans road" lists the traders on the road, or says there are none.
const (
	roadOnlyWord  = "road"
	noTraderOnWay = "No AI trader is on the road right now. !caravans lists everyone."
)

/*
================
rosterAnswer

The agents' lines, or only those of the traders on the road.
================
*/
func rosterAnswer(roster []*AgentUnit, roadOnly bool) string {
	var lines []string
	for _, u := range roster {
		if !roadOnly || traderOnRoad(u) {
			lines = append(lines, formatAgentRosterStatus(u))
		}
	}
	if len(lines) == 0 && roadOnly {
		return noTraderOnWay
	}
	return strings.Join(lines, "\n")
}

/*
================
traderOnRoad

A living trader on a run and outside every town. A run starts and ends at
the trade shop, so its state alone would also list traders still in town.
================
*/
func traderOnRoad(u *AgentUnit) bool {
	return u.Role == RoleTrader && !u.RespawnPending && u.HP > 0 &&
		u.State != StateIdleInTown && u.State != StateRecruiting && !isTownRegion(u.RegionID)
}

/*
================
formatAgentRosterStatus

"[AI]Trader_Jin Jangan -> Donwhang, 3-star, traveling (light), HP 100%,
(6432, 1056), cautious".
================
*/
func formatAgentRosterStatus(u *AgentUnit) string {
	parts := []string{u.Name + " " + rosterRoad(u)}
	if u.Role == RoleTrader {
		parts = append(parts, fmt.Sprintf("%d-star", u.CargoStars))
	}
	parts = append(parts,
		rosterDuty(u),
		fmt.Sprintf("HP %d%%", percentOf(u.HP, u.MaxHP)),
		mapPlace(u.RegionID),
		string(u.Personality),
	)
	return strings.Join(parts, ", ")
}

/*
================
mapPlace

Where a region lies, as the coordinates a player reads on the minimap: the
middle of the region, so the answer is no more exact than the region was.
================
*/
func mapPlace(regionID uint16) string {
	const middle = worldgeom.OutdoorRegionSize / 2
	x, y := worldgeom.MapCoordinates(worldgeom.RegionXZ{RegionID: regionID, X: middle, Z: middle})
	return fmt.Sprintf("(%d, %d)", x, y)
}

/*
================
rosterRoad

The towns the agent travels between, or the one it stays at.
================
*/
func rosterRoad(u *AgentUnit) string {
	if u.OriginTown == u.DestTown {
		return townTitle(u.OriginTown)
	}
	return townTitle(u.OriginTown) + " -> " + townTitle(u.DestTown)
}

/*
================
rosterDuty

What the agent does now. A hire outranks the rest, then whom it helps.
================
*/
func rosterDuty(u *AgentUnit) string {
	switch {
	case u.HiredBy != "":
		return statusHired
	case u.State == StateReinforcing && u.ReinforcingTrader != "":
		return statusReinforcing + " " + rosterPartner(u.ReinforcingTrader)
	case u.EscortingTrader != "":
		return statusEscorting + " " + rosterPartner(u.EscortingTrader)
	case u.Role == RoleHunter && u.AvailableForHire:
		return statusFreeToHire
	}
	state := strings.ToLower(strings.ReplaceAll(string(u.State), "_", " "))
	if u.RunKind == RunNone || u.State == StateIdleInTown {
		return state
	}
	return fmt.Sprintf("%s (%s)", state, u.RunKind)
}

/*
================
rosterPartner

Whom an agent helps: another agent by its short name, a player unnamed.
================
*/
func rosterPartner(name string) string {
	if !strings.HasPrefix(name, agentNamePrefix) {
		return statusOtherPlayer
	}
	return DisplayName(name)
}
