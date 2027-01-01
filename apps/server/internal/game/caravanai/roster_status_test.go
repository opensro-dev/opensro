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
TestCaravanListNamesPlacesAsTheMinimapDoes

A player finds a caravan by the coordinates the minimap shows, never by a
region number.
================
*/
func TestCaravanListNamesPlacesAsTheMinimapDoes(t *testing.T) {
	// Sector 168, 97: the middle of Jangan's own square.
	const janganSquare, janganPlace = 25000, "(6432, 1056)"
	if got := mapPlace(janganSquare); got != janganPlace {
		t.Fatalf("region %d reads %q, want %q", janganSquare, got, janganPlace)
	}
	for _, line := range rosterTestLines(t) {
		if strings.Contains(line, "region") || !strings.Contains(line, ", (") {
			t.Errorf("%q does not show map coordinates", line)
		}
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
TestCaravanRoadListShowsOnlyTradersUnderWay

Traders in town, also those setting off or arriving, dead traders and other
roles are left out; with nobody under way the answer says so.
================
*/
func TestCaravanRoadListShowsOnlyTradersUnderWay(t *testing.T) {
	trader := AgentUnit{Name: "[AI]Trader_Jin", Role: RoleTrader, HP: 10, MaxHP: 10, OriginTown: "jangan", DestTown: "hotan", RegionID: RegionKarakoramPass}
	inTown, recruiting, dead, hunter := trader, trader, trader, trader
	settingOff, arriving := trader, trader
	settingOff.State, settingOff.RegionID = StateTraveling, TownWaypoint(TownJangan).RegionID
	arriving.State, arriving.RegionID = StateTraveling, TownWaypoint(TownHotan).RegionID
	inTown.State, recruiting.State = StateIdleInTown, StateRecruiting
	dead.State, dead.HP, dead.RespawnPending = StateTraveling, 0, true
	hunter.Role, hunter.State = RoleHunter, StateTraveling
	waiting := []*AgentUnit{&inTown, &recruiting, &dead, &hunter, &settingOff, &arriving}
	if got := rosterAnswer(waiting, true); got != noTraderOnWay {
		t.Errorf("with nobody under way: %q", got)
	}
	if got := strings.Count(rosterAnswer(waiting, false), "\n") + 1; got != len(waiting) {
		t.Errorf("the whole list has %d lines, want %d", got, len(waiting))
	}
	for _, state := range []AgentState{StateTraveling, StateInCombat, StateParleying} {
		onRoad := trader
		onRoad.State = state
		if got := rosterAnswer(append(waiting, &onRoad), true); got != formatAgentRosterStatus(&onRoad) {
			t.Errorf("%s: %q", state, got)
		}
	}
	requireWholeLine(t, noTraderOnWay)
}

/*
================
TestCaravanRoadCommand

The typed command, in any case. It starts the waiting runs itself, so the
first answer finds every trader in town; a trader outside is then listed.
================
*/
func TestCaravanRoadCommand(t *testing.T) {
	rt := NewRuntime(Config{Enabled: true, BrainMode: BrainHardcoded}, nil, nil, WorldHooks{})
	t.Cleanup(func() { _ = rt.Close() })
	ask := func(nowMs int64) string {
		reply, _ := rt.HandlePlayerCommand(rosterTestDivision, rosterTestPlayer, domain.JobNone, "!caravans ROAD", nowMs)
		return reply
	}
	if got := ask(rosterTestNowMs); got != noTraderOnWay {
		t.Errorf("with every trader still in town: %q", got)
	}
	for _, unit := range rt.agents[rosterTestDivision] {
		if unit.Name == "[AI]Trader_Jin" {
			unit.State, unit.RegionID = StateTraveling, RegionKarakoramPass
		}
	}
	if got := ask(2 * rosterTestNowMs); !strings.HasPrefix(got, "[AI]Trader_Jin ") || strings.Contains(got, "\n") {
		t.Errorf("with one trader outside: %q", got)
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
