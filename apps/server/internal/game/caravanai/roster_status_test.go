/*
===========================================================================

roster_status_test.go - the !caravans lines show the whole road

===========================================================================
*/
package caravanai

import (
	"strings"
	"testing"
	"unicode/utf16"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/social/chat"
)

const (
	rosterTestDivision = "Shard_Silkroad"
	rosterTestPlayer   = "PrivateName"
	rosterTestNowMs    = int64(100_000)
)

var (
	rosterTestStates = []AgentState{
		StateIdleInTown, StateRecruiting, StateTraveling, StateInCombat,
		StateParleying, StateDelivering, StateReinforcing,
	}
	rosterTestRuns = []RunKind{RunNone, RunLight, RunEscorted, RunGrand, RunHired, RunVengeance}
)

/*
================
rosterTestLines

The !caravans answer for the shipped roster, one line per agent.
================
*/
func rosterTestLines(t *testing.T) []string {
	t.Helper()
	rt := NewRuntime(Config{Enabled: true, BrainMode: BrainHardcoded}, nil, nil, WorldHooks{})
	t.Cleanup(func() { _ = rt.Close() })
	reply, handled := rt.HandlePlayerCommand(rosterTestDivision, rosterTestPlayer, domain.JobThief, "!caravans", rosterTestNowMs)
	if !handled || reply == "" {
		t.Fatalf("!caravans is answered, got handled=%v reply=%q", handled, reply)
	}
	return strings.Split(reply, "\n")
}

/*
================
requireWholeLine

A line that reaches the player unshortened.
================
*/
func requireWholeLine(t *testing.T, line string) {
	t.Helper()
	if units := len(utf16.Encode([]rune(line))); units > chat.MaxChatNoticeUnits {
		t.Errorf("%q is %d units, a notice holds %d", line, units, chat.MaxChatNoticeUnits)
	}
}

/*
================
TestCaravanListShowsEveryTradersDestination

A trader's line names both towns and fits the notice whole.
================
*/
func TestCaravanListShowsEveryTradersDestination(t *testing.T) {
	traders := 0
	for _, line := range rosterTestLines(t) {
		requireWholeLine(t, line)
		if !strings.HasPrefix(line, "[AI]Trader_") {
			continue
		}
		traders++
		if !strings.Contains(line, " -> ") {
			t.Errorf("%q does not show where the trader is headed", line)
		}
	}
	if traders == 0 {
		t.Fatal("the shipped roster lists no trader")
	}
}

/*
================
TestCaravanListLinesFitWhateverTheAgentDoes

Every shipped agent in every state on every kind of run.
================
*/
func TestCaravanListLinesFitWhateverTheAgentDoes(t *testing.T) {
	roster := defaultDivisionRoster(rosterTestDivision, nil)
	if len(roster) == 0 {
		t.Fatal("the shipped roster is empty")
	}
	for _, unit := range roster {
		requireDutiesFit(t, unit)
	}
}

/*
================
requireDutiesFit
================
*/
func requireDutiesFit(t *testing.T, unit *AgentUnit) {
	t.Helper()
	for i := range len(rosterTestStates) * len(rosterTestRuns) {
		u := *unit
		u.State = rosterTestStates[i%len(rosterTestStates)]
		u.RunKind = rosterTestRuns[i/len(rosterTestStates)]
		u.ReinforcingTrader = "[AI]Trader_Qiao"
		requireWholeLine(t, formatAgentRosterStatus(&u))
		u.EscortingTrader = "[AI]Trader_Qiao"
		requireWholeLine(t, formatAgentRosterStatus(&u))
	}
}

/*
================
TestCaravanListKeepsPlayerNamesPrivate

A player who hires or is helped is never named, whatever they wear.
================
*/
func TestCaravanListKeepsPlayerNamesPrivate(t *testing.T) {
	for want, unit := range map[string]AgentUnit{
		"hired":                {HiredBy: rosterTestPlayer, EscortingTrader: rosterTestPlayer},
		"escorting a player":   {EscortingTrader: rosterTestPlayer},
		"reinforcing a player": {State: StateReinforcing, ReinforcingTrader: rosterTestPlayer},
	} {
		unit.Name, unit.Role = "[AI]Hunter_Kwan", RoleHunter
		line := formatAgentRosterStatus(&unit)
		if strings.Contains(line, rosterTestPlayer) || !strings.Contains(line, want) {
			t.Errorf("got %q, want %q and no player name", line, want)
		}
	}
}
