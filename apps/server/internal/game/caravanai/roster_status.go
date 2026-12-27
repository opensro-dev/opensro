/*
===========================================================================

roster_status.go - one agent's line in the !caravans answer (port-only)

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
)

// How the line words a duty that is not the agent's plain state.
const (
	statusHired       = "hired"
	statusFreeToHire  = "free to hire"
	statusReinforcing = "reinforcing"
	statusEscorting   = "escorting"
	statusOtherPlayer = "a player"
)

/*
================
formatAgentRosterStatus

"[AI]Trader_Jin Jangan -> Donwhang, 3-star, traveling (light), HP 100%,
region 24998, cautious".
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
		fmt.Sprintf("region %d", u.RegionID),
		string(u.Personality),
	)
	return strings.Join(parts, ", ")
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
